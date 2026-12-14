import {dither} from "./dither.js";
import {selectframes} from "./palettebudget.js";
import {GIFEncoder as gifencoder, applyPalette as applypalette, quantize} from "./vendor/gifenc.js";

const formats = [4, 6, 8, 12, 16, 24, 32, 48, 64, 96, 128, 192, 256];
const brightness = Array.from({length: 256}, (_, index)=>Math.sqrt(index + 6));
/*//////////////////////////////////////////////////////////////////////*/

export function encodeadaptive(frames, input) {
    const {width, height, count, fps, start} = input;
    const framearea = width * height;
    const framebytes = framearea * 4;
    const budget = Math.floor(input.budget) - 32;
    if (budget < count * 24) return null;

    const probe = gifencoder({auto: false});
    const choices = [];
    for (let index = 0; index < count; index += 1) {
        const offset = index * framebytes;
        const pixels = frames.slice(offset, offset + framebytes);
        const frame = start + index;
        const delay = (Math.round((frame + 1) * 100 / fps) - Math.round(frame * 100 / fps)) * 10;
        const options = [];
        const reference = scorereference(pixels, width);
        const lightdither = dither(pixels, width, 8);
        const strongdither = dither(pixels, width, 16);
        for (const colors of formats) {
            const palette = quantize(pixels, colors, {format: "rgb565"});
            const indices = applypalette(colors <= 16 ? strongdither : lightdither, palette, "rgb565");
            const error = paletteerror(pixels, indices, palette, reference, width);
            probe.reset();
            probe.writeFrame(indices, width, height, {palette, delay, dispose: 1, colorDepth: Math.max(2, Math.ceil(Math.log2(palette.length)))});
            const size = probe.bytesView().length;
            if (size > budget || options.some(option=>option.size <= size && option.error <= error)) continue;
            options.push({frame: probe.bytes(), size, error, colors: palette.length});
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
