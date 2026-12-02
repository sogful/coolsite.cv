import {selectframes} from "./palettebudget.js";
import {GIFEncoder as gifencoder, applyPalette as applypalette, quantize} from "./vendor/gifenc.js";

const formats = [
    [1, 1, 4, false], [1, 1, 8, false], [1, 1, 16, false], [1, 1, 32, false],
    [2, 2, 8, false], [2, 2, 16, false], [3, 2, 24, false], [3, 3, 12, false], [4, 4, 10, false],
    [1, 1, 4, true], [1, 1, 8, true], [1, 1, 16, true],
    [2, 1, 5, true], [2, 1, 10, true], [2, 1, 16, true], [3, 1, 10, true],
    [2, 2, 8, true], [2, 2, 16, true], [2, 2, 24, true], [3, 3, 12, true],
    [2, 2, 4, false, true], [2, 2, 7, false, true], [3, 3, 5, false, true],
    [4, 4, 12, true], [6, 6, 6, true], [8, 8, 3, true],
];
const brightness = Array.from({length: 256}, (_, index)=>Math.sqrt(index + 6));
const lowlight = brightness[0];
const lightrange = brightness[255] - lowlight;
const curve = Uint8Array.from(brightness, value=>Math.round((value - lowlight) * 255 / lightrange));
const uncurve = Uint8Array.from(brightness, (_, index)=>Math.round((lowlight + index * lightrange / 255) ** 2 - 6));

/*//////////////////////////////////////////////////////////////////////*/

export function encodeadaptive(frames, input) {
    const {width, height, count, fps, start} = input;
    const framearea = width * height;
    const framebytes = framearea * 4;
    const budget = Math.floor(input.budget) - 32;
    if (budget < count * 24) return null;

    const probe = gifencoder({auto: false});
    const expanded = new Uint8Array(framearea);
    const choices = [];
    const candidates = budget / count / framearea > 0.22
        ? [...formats, [1, 1, 64, true], [1, 1, 128, true], [1, 1, 256, false]]
        : formats;
    for (let index = 0; index < count; index += 1) {
        const offset = index * framebytes;
        const pixels = frames.slice(offset, offset + framebytes);
        const frame = start + index;
        const delay = (Math.round((frame + 1) * 100 / fps) - Math.round(frame * 100 / fps)) * 10;
        const samples = new Map();
        const options = [];
        const reference = scorereference(pixels, width);
        let accents = null;
        for (const [stepx, stepy, colors, curved, protect] of candidates) {
            const key = stepx * 16 + stepy;
            if (!samples.has(key)) samples.set(key, sampleblocks(pixels, width, height, stepx, stepy));
            const curvedkey = key | 256;
            if (curved && !samples.has(curvedkey)) samples.set(curvedkey, applycurve(samples.get(key)));
            const sample = samples.get(curved ? curvedkey : key);
            const palette = quantize(sample, colors, {format: "rgb444"});
            if (protect) {
                accents ??= accentcolors(sample);
                for (const color of accents) {
                    if (palette.every(entry=>(entry[0] - color[0]) ** 2 + (entry[1] - color[1]) ** 2 + (entry[2] - color[2]) ** 2 > 500)) palette.push(color);
                }
            }
            const mapping = applypalette(sample, palette, "rgb444");
            const indices = stepx === 1 && stepy === 1 ? mapping : expandblocks(mapping, expanded, width, height, stepx, stepy);
            const colorsrgb = curved ? palette.map(color=>color.map(channel=>uncurve[channel])) : palette;
            const error = paletteerror(pixels, indices, colorsrgb, reference, width);
            probe.reset();
            probe.writeFrame(indices, width, height, {palette: colorsrgb, delay, dispose: 1, colorDepth: Math.max(2, Math.ceil(Math.log2(colorsrgb.length)))});
            const size = probe.bytesView().length;
            if (size > budget || options.some(option=>option.size <= size && option.error <= error)) continue;
            options.push({frame: probe.bytes(), size, error, colors: colorsrgb.length});
        }

        options.sort((first, second)=>first.size - second.size || first.error - second.error);
        const useful = [];
        for (const option of options) {
            if (!useful.length || option.error < useful.at(-1).error) useful.push(option);
        }
        if (!useful.length) return null;
        choices.push(useful);
    }
    const selected = selectframes(choices, budget);
    if (!selected) return null;

    const result = packframes(selected, width, height);
    if (input.sharebudget) {
        result.variants = [];
        const sizes = new Set([result.gif.byteLength]);
        for (const scale of [0.55, 0.8, 1.35, 1.9]) {
            const selection = selectframes(choices, Math.floor(input.sharebudget * scale));
            if (!selection) continue;
            const size = selection.reduce((sum, option)=>sum + option.size, 14);
            if (sizes.has(size)) continue;
            sizes.add(size);
            const variant = packframes(selection, width, height);
            result.variants.push({gif: variant.gif, size, error: variant.error});
        }
    }
    return result;
}

function packframes(selected, width, height) {
    const output = gifencoder({auto: false});
    output.writeHeader();
    output.stream.writeBytes([width & 255, width >> 8, height & 255, height >> 8, 112, 0, 0]);
    for (const option of selected) output.stream.writeBytesView(option.frame);
    output.finish();
    const averagecolors = selected.reduce((sum, option)=>sum + option.colors, 0) / selected.length;
    const error = selected.reduce((sum, option)=>sum + option.error, 0);
    return {gif: output.bytes(), colors: selected.at(-1).colors, averagecolors, error};
}

/*//////////////////////////////////////////////////////////////////////*/

function sampleblocks(pixels, width, height, stepx, stepy) {
    if (stepx === 1 && stepy === 1) return pixels;
    const sample = new Uint8Array(Math.ceil(width / stepx) * Math.ceil(height / stepy) * 4);
    let offset = 0;
    for (let top = 0; top < height; top += stepy) {
        const bottom = Math.min(top + stepy, height);
        for (let left = 0; left < width; left += stepx) {
            const right = Math.min(left + stepx, width);
            const area = (right - left) * (bottom - top);
            let red = 0, green = 0, blue = 0;
            for (let row = top; row < bottom; row += 1) {
                let index = (row * width + left) * 4;
                for (let column = left; column < right; column += 1, index += 4) {
                    red += pixels[index];
                    green += pixels[index + 1];
                    blue += pixels[index + 2];
                }
            }
            sample[offset++] = Math.round(red / area);
            sample[offset++] = Math.round(green / area);
            sample[offset++] = Math.round(blue / area);
            sample[offset++] = 255;
        }
    }
    return sample;
}

function applycurve(pixels) {
    const converted = pixels.slice();
    for (let index = 0; index < converted.length; index += 4) {
        converted[index] = curve[converted[index]];
        converted[index + 1] = curve[converted[index + 1]];
        converted[index + 2] = curve[converted[index + 2]];
    }
    return converted;
}

function expandblocks(mapping, expanded, width, height, stepx, stepy) {
    let index = 0;
    for (let top = 0; top < height; top += stepy) {
        const row = top * width;
        for (let left = 0; left < width; left += stepx) {
            expanded.fill(mapping[index++], row + left, row + Math.min(left + stepx, width));
        }
        for (let offset = 1; offset < stepy && top + offset < height; offset += 1) {
            expanded.copyWithin(row + offset * width, row, row + width);
        }
    }
    return expanded;
}

function accentcolors(pixels) {
    const bins = Array.from({length: 7}, ()=>[0, 0, 0, 0]);
    for (let offset = 0; offset < pixels.length; offset += 4) {
        const red = pixels[offset], green = pixels[offset + 1], blue = pixels[offset + 2];
        const high = Math.max(red, green, blue), low = Math.min(red, green, blue);
        const spread = high - low;
        let group = 6;
        if (spread >= 32 && high >= 104) {
            const hue = high === red ? (green - blue) / spread
                : high === green ? 2 + (blue - red) / spread : 4 + (red - green) / spread;
            group = (Math.round(hue) + 6) % 6;
        } else if (low < 207) continue;
        const bin = bins[group];
        bin[0] += red;
        bin[1] += green;
        bin[2] += blue;
        bin[3] += 1;
    }
    const minimum = Math.max(3, Math.round(pixels.length * 0.00011));
    return bins.filter(bin=>bin[3] >= minimum).map(bin=>bin.slice(0, 3).map(sum=>Math.round(sum / bin[3])));
}

function scorereference(pixels, width) {
    const count = Math.ceil(pixels.length / 44);
    const reference = new Float32Array(count * 3);
    const light = index=>0.299 * brightness[pixels[index]] + 0.587 * brightness[pixels[index + 1]] + 0.114 * brightness[pixels[index + 2]];
    for (let i = 0, offset = 0; i < count; i += 1, offset += 44) {
        const red = pixels[offset], green = pixels[offset + 1], blue = pixels[offset + 2];
        const high = Math.max(red, green, blue), low = Math.min(red, green, blue);
        reference[i * 3] = low >= 207 || (high >= 104 && high - low >= 32) ? 1.75 : 1;
        const value = light(offset);
        reference[i * 3 + 1] = offset / 4 % width ? value - light(offset - 4) : 0;
        reference[i * 3 + 2] = offset >= width * 4 ? value - light(offset - width * 4) : 0;
    }
    return reference;
}

function paletteerror(pixels, indices, palette, reference, width) {
    const lightpalette = palette.map(color=>color.map(channel=>brightness[channel]));
    const luma = lightpalette.map(([red, green, blue])=>0.299 * red + 0.587 * green + 0.114 * blue);
    let error = 0;
    for (let index = 0, sample = 0; index < indices.length; index += 11, sample += 3) {
        const color = lightpalette[indices[index]];
        const pixel = index * 4;
        const red = brightness[pixels[pixel]] - color[0];
        const green = brightness[pixels[pixel + 1]] - color[1];
        const blue = brightness[pixels[pixel + 2]] - color[2];
        const value = luma[indices[index]];
        const horizontal = index % width ? value - luma[indices[index - 1]] - reference[sample + 1] : 0;
        const vertical = index >= width ? value - luma[indices[index - width]] - reference[sample + 2] : 0;
        error += reference[sample] * (1.05 * red ** 2 + 1.15 * green ** 2 + 0.8 * blue ** 2)
            + 0.45 * (horizontal ** 2 + vertical ** 2);
    }
    return error;
}
