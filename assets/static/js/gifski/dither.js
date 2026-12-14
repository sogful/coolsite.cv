const bayer = [
    0, 8, 2, 10,
    12, 4, 14, 6,
    3, 11, 1, 9,
    15, 7, 13, 5,
];

export function dither(pixels, width, strength = 12) {
    const output = new Uint8ClampedArray(pixels);
    for (let offset = 0, y = 0; offset < output.length; y += 1) {
        for (let x = 0; x < width; x += 1, offset += 4) {
            const shift = (bayer[(y & 3) * 4 + (x & 3)] - 7.5) * strength / 8;
            for (let channel = 0; channel < 3; channel += 1) output[offset + channel] += shift;
        }
    }
    return output;
}

/*//////////////////////////////////////////////////////////////////////*/

export function softenmotion(pixels, width, height) {
    const output = pixels.slice();
    for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
            const center = (y * width + x) * 4;
            const left = x ? center - 4 : center;
            const right = x + 1 < width ? center + 4 : center;
            const top = y ? center - width * 4 : center;
            const bottom = y + 1 < height ? center + width * 4 : center;
            for (let channel = 0; channel < 3; channel += 1) {
                output[center + channel] = (4 * pixels[center + channel] + pixels[left + channel]
                    + pixels[right + channel] + pixels[top + channel] + pixels[bottom + channel] + 4) >> 3;
            }
        }
    }
    return output;
}
