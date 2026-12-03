function flatbands(pixels, width, height) {
  const bands = [];
  let current;
  for (let y = 0; y < height; y++) {
    const row = y * width * 4;
    const base = pixels.subarray(row, row + 3);
    let near = 0;
    for (let x = 0; x < width; x++) {
      const p = row + x * 4;
      if (Math.abs(pixels[p] - base[0]) + Math.abs(pixels[p + 1] - base[1])
        + Math.abs(pixels[p + 2] - base[2]) < 32) near++;
    }
    if (near < width * 0.42 || !base.every((c,k) => Math.abs(c - pixels[row + (width - 1) * 4 + k]) < 18)) {
      current = null;
      continue;
    }
    if (!current || !base.every((c,k) => Math.abs(c - current.base[k]) < 12)) {
      current = {base:[...base], top:y, bottom:y};
      bands.push(current);
    }
    current.bottom = y + 1;
  }
  return bands.filter(band => band.bottom - band.top >= 8);
}

function bandink(pixels, width, band) {
  const {base, top, bottom} = band, height = bottom - top;
  const counts = new Map();
  let contrasting = 0;
  for (let i = top * width * 4; i < bottom * width * 4; i += 4) {
    if (Math.abs(pixels[i] - base[0]) + Math.abs(pixels[i + 1] - base[1]) + Math.abs(pixels[i + 2] - base[2]) < 96) continue;
    contrasting++;
    const key = ((pixels[i] >> 4) << 8) | ((pixels[i + 1] >> 4) << 4) | (pixels[i + 2] >> 4);
    const count = counts.get(key) || [0,0,0,0];
    for (let k = 0; k < 3; k++) count[k] += pixels[i + k];
    count[3]++;
    counts.set(key, count);
  }
  if (contrasting < Math.max(20, width * height * 0.005)) return;
  const most = [...counts.values()].sort((a,b) => b[3] - a[3])[0];
  if (most[3] < contrasting * 0.4) return;
  const color = most.slice(0,3).map(c => Math.round(c / most[3]));
  const span = color.map((c,k) => c - base[k]);
  const length = span.reduce((sum,c) => sum + c * c, 0);
  const mask = new Uint8Array(width * height);
  let offcolor = 0;
  for (let p = 0; p < mask.length; p++) {
    const at = (p + top * width) * 4;
    const mix = Math.max(0, Math.min(1, span.reduce((sum,c,k) => sum + c * (pixels[at + k] - base[k]), 0) / length));
    if (span.some((c,k) => Math.abs(base[k] + c * mix - pixels[at + k]) > 24)) offcolor++;
    mask[p] = Number(mix > 0.5);
  }
  if (offcolor > mask.length * 0.012) return;
  const {labels, regions} = labelregions(mask, 2, width, height);
  const foreground = regions.filter(region => region.color);
  if (foreground.length < 2 || foreground.reduce((sum,r) => sum + r.count, 0) < mask.reduce((a,b) => a + b, 0) * 0.98) return;
  const layers = foreground.map(region => ({color, loops:regioncontour(region, labels, true, width, height)
    .map(loop => loop.map(([x,y]) => [x,y + top]))}));
  return {...band, layers};
}

/*//////////////////////////////////////////////////////////////////////*/

function renderinkbands(bands, width, height, tolerance) {
  const sx = target.width / width, sy = target.height / height;
  const asset = library.find(item => item.id === 495);
  const ink = [];
  for (const {base, top, bottom, layers} of bands) {
    const region = [{asset, x:target.width / 2, y:(top + bottom) * sy / 2,
      width:target.width, height:(bottom - top) * sy, angle:0, red:base[0], green:base[1], blue:base[2]}];
    for (const layer of layers) {
      const objects = contourlayerobjects(layer, tolerance, sx, sy);
      if (!objects?.length) return;
      region.push(...objects);
    }
    ink.push(...region);
  }
  for (const object of ink) {
    object.macro = true;
    object.zlayer = 11;
    preparecandidate(object);
  }
  return ink;
}

function fitinkbands(limit) {
  if (!sourceisopaque() || !detailfit() || limit < 80 || !library.some(item => item.id === 495)) return;
  const scale = Math.min(1, 480 / Math.max(sourceimage.naturalWidth, sourceimage.naturalHeight));
  const width = Math.max(1, Math.round(sourceimage.naturalWidth * scale));
  const height = Math.max(1, Math.round(sourceimage.naturalHeight * scale));
  const {pixels} = transparentsource({width, height});
  const bands = flatbands(pixels, width, height).map(band => bandink(pixels, width, band)).filter(Boolean);
  if (!bands.length) return;
  const original = variantstate();
  try {
    const bases = rankedcontenders().slice(0, 3);
    for (const [index,base] of bases.entries()) {
      usevariant(base);
      const sy = target.height / height;
      const retained = plan.map((object,i) => {
        const bounds = cropbounds(object);
        const span = Math.max(0.001, bounds.bottom - bounds.top);
        const covered = bands.reduce((sum,b) => sum + Math.max(0,
          Math.min(bounds.bottom, b.bottom * sy) - Math.max(bounds.top, b.top * sy)), 0);
        const priority = object.role === "underlay" || i === 0 ? Infinity
          : object.width * object.height * (object.opacity ?? 1) * Math.max(0, 1 - covered / span);
        return {object, i, priority};
      }).filter(entry => entry.priority > 0).sort((a,b) => b.priority - a.priority);
      for (const tolerance of [0.8,1.4,2.1]) {
        const ink = renderinkbands(bands, width, height, tolerance);
        if (!ink || ink.length > limit * 0.48) continue;
        const budget = limit - ink.length - opacitycost(plan) - visibilitycost;
        const backdrop = retained.slice(0,budget).sort((a,b) => a.i - b.i).map(entry => entry.object);
        keepcontender("traced ink " + index, [...backdrop, ...ink]);
      }
    }
  } finally {
    usevariant(original);
  }
}
