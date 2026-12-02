import {GIFEncoder as gifencoder, applyPalette as applypalette, quantize} from "./vendor/gifenc.js";

const formats = [
    [1, 1, 4, false], [1, 1, 8, false], [1, 1, 16, false], [1, 1, 32, false],
    [2, 2, 8, false], [2, 2, 16, false], [3, 3, 12, false], [4, 4, 10, false],
    [1, 1, 4, true], [1, 1, 8, true], [1, 1, 16, true],
    [2, 1, 5, true], [2, 1, 10, true], [2, 1, 16, true],
    [2, 2, 8, true], [2, 2, 16, true], [2, 2, 24, true], [3, 3, 12, true],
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
        for (const [stepx, stepy, colors, curved] of candidates) {
            const key = stepx * 16 + stepy;
            if (!samples.has(key)) samples.set(key, sampleblocks(pixels, width, height, stepx, stepy));
            const curvedkey = key | 256;
            if (curved && !samples.has(curvedkey)) samples.set(curvedkey, applycurve(samples.get(key)));
            const sample = samples.get(curved ? curvedkey : key);
            const palette = quantize(sample, colors, {format: "rgb444"});
            const mapping = applypalette(sample, palette, "rgb444");
            const indices = stepx === 1 && stepy === 1 ? mapping : expandblocks(mapping, expanded, width, height, stepx, stepy);
            const colorsrgb = curved ? palette.map(color=>color.map(channel=>uncurve[channel])) : palette;
            const error = paletteerror(pixels, indices, colorsrgb);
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

    const output = gifencoder({auto: false});
    output.writeHeader();
    output.stream.writeBytes([width & 255, width >> 8, height & 255, height >> 8, 112, 0, 0]);
    for (const option of selected) output.stream.writeBytesView(option.frame);
    output.finish();
    const averagecolors = selected.reduce((sum, option)=>sum + option.colors, 0) / count;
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

function paletteerror(pixels, indices, palette) {
    const lightpalette = palette.map(color=>color.map(channel=>brightness[channel]));
    let error = 0;
    for (let index = 0; index < indices.length; index += 11) {
        const color = lightpalette[indices[index]];
        const pixel = index * 4;
        const red = brightness[pixels[pixel]] - color[0];
        const green = brightness[pixels[pixel + 1]] - color[1];
        const blue = brightness[pixels[pixel + 2]] - color[2];
        error += 1.05 * red ** 2 + 1.15 * green ** 2 + 0.8 * blue ** 2;
    }
    return error;
}

/*//////////////////////////////////////////////////////////////////////*/

function selectframes(choices, budget) {
    const smallest = choices.map(options=>options[0]);
    const largest = choices.map(options=>options.at(-1));
    const bytes = frames=>frames.reduce((sum, option)=>sum + option.size, 0);
    if (bytes(smallest) > budget) return null;
    if (bytes(largest) <= budget) return largest;

    let selected = smallest;
    let low = 0;
    let high = Math.max(...smallest.map(option=>option.error));
    for (let iteration = 0; iteration < 24; iteration += 1) {
        const rate = (low + high) / 2;
        const selection = choices.map(options=>options.reduce((first, second)=>
            second.error + rate * second.size < first.error + rate * first.size ? second : first
        ));
        if (bytes(selection) > budget) low = rate;
        else {
            selected = selection;
            high = rate;
        }
    }

    let available = budget - bytes(selected);
    while (available > 0) {
        let best = null;
        let bestindex = 0;
        let bestrate = 0;
        choices.forEach((options, index)=>{
            const current = selected[index];
            for (const option of options) {
                const extra = option.size - current.size;
                if (extra <= 0 || extra > available) continue;
                const rate = (current.error - option.error) / extra;
                if (rate <= bestrate) continue;
                best = option;
                bestindex = index;
                bestrate = rate;
            }
        });
        if (!best) break;
        available -= best.size - selected[bestindex].size;
        selected[bestindex] = best;
    }
    return selected;
}
