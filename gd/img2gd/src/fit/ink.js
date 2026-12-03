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

function bandink(pixels, width, band, mixed = false) {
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
  if (!mixed && most[3] < contrasting * 0.4) return;
  const peak = mixed ? [...counts.values()].filter(bin => bin[3] >= contrasting * 0.025)
    .sort((a,b) => Math.hypot(...base.map((v,k) => b[k] / b[3] - v))
      - Math.hypot(...base.map((v,k) => a[k] / a[3] - v)))[0] : most;
  if (!peak) return;
  const color = peak.slice(0,3).map(c => Math.round(c / peak[3]));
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

function inkpatches(pixels, width, band) {
  const patches = [];
  for (let left = 0; left < width; left += 48) {
    const span = Math.min(48,width - left);
    let first = -1;
    for (let y = band.top; y <= band.bottom; y++) {
      let contrast = 0;
      if (y < band.bottom) {
        for (let x = left; x < left + span; x++) {
          const at = (y * width + x) * 4;
          if (band.base.some((v,k) => Math.abs(v - pixels[at+k]) > 38)) contrast++;
        }
      }
      if (contrast && first < 0) first = y;
      if (contrast || first < 0) continue;
      const height = y - first;
      if (height >= 5 && height <= 32) {
        const data = new Uint8ClampedArray(span * height * 4);
        for (let row = 0; row < height; row++) {
          const offset = ((first + row) * width + left) * 4;
          data.set(pixels.subarray(offset,offset + span * 4), row * span * 4);
        }
        const patch = bandink(data, span, {top:0, bottom:height, base:band.base}, true);
        if (patch) {
          patch.left = left;
          patch.right = left + span;
          patch.top = first;
          patch.bottom = y;
          for (const layer of patch.layers) {
            for (const loop of layer.loops) for (const point of loop) {
              point[0] += left;
              point[1] += first;
            }
          }
          patches.push(patch);
        }
      }
      first = -1;
    }
  }
  return patches;
}

/*//////////////////////////////////////////////////////////////////////*/

function renderinkbands(bands, width, height, tolerance) {
  const sx = target.width / width, sy = target.height / height;
  const asset = library.find(item => item.id === 495);
  const ink = [];
  for (const {base, top, bottom, layers, left = 0, right = width} of bands) {
    const region = [{asset, x:(left + right) * sx / 2, y:(top + bottom) * sy / 2,
      width:(right - left) * sx, height:(bottom - top) * sy, angle:0, red:base[0], green:base[1], blue:base[2]}];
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

async function fitinkpatches(bands, base, width, height, limit, revision) {
  usevariant(base);
  const sx = target.width / width, sy = target.height / height;
  const patches = bands.slice().sort((a,b) => b.layers.length - a.layers.length).slice(0,24).map(band => {
    for (const tolerance of [1.35,0.85,0.55]) {
      const ink = renderinkbands([band], width, height, tolerance);
      if (ink?.length && ink.length < limit * 0.14) return {band, ink};
    }
  }).filter(Boolean);
  patches.sort((a,b) => a.ink.length - b.ink.length);
  if (!patches.length) return;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", {willReadFrequently:true});
  context.drawImage(sourceimage, 0, 0, width, height);
  const source = context.getImageData(0, 0, width, height).data;
  const render = objects => {
    context.clearRect(0, 0, width, height);
    previewrenderer.renderpreview(context, objects, width / target.width, height / target.height,
      spriteatlasimages, spriteatlasdimensions);
    return context.getImageData(0, 0, width, height).data;
  };
  const costs = new Map();
  await photobackground(base.objects, base.objects.length - 1, source, width, height, render, revision, costs);
  if (revision !== fitrevision) return;
  let winner = base;
  for (const [index,{band, ink}] of patches.entries()) {
    if (revision !== fitrevision) return;
    if (index % 3 === 0) await yieldfittask();
    if (revision !== fitrevision) return;
    const {left,right,top,bottom} = band;
    const ranked = winner.objects.map((object,i) => {
      const box = cropbounds(object);
      const area = Math.max(0.001, (box.bottom - box.top) * (box.right - box.left));
      const overlap = Math.max(0,Math.min(box.right,right*sx) - Math.max(box.left,left*sx)) *
        Math.max(0,Math.min(box.bottom,bottom*sy) - Math.max(box.top,top*sy));
      const priority = object.role === "underlay" || i === 0 || object.zlayer === 11 || !costs.has(object) ? Infinity
        : costs.get(object) * Math.max(0,1-overlap/area);
      return {object,i,priority};
    }).sort((a,b) => b.priority - a.priority);
    const free = limit - visibilitycost - opacitycost(winner.objects) - ink.length;
    const candidate = [...ranked.slice(0, Math.max(0,free)).sort((a,b) => a.i-b.i).map(row => row.object), ...ink];
    const name = "ink patch " + index;
    keepcontender(name,candidate);
    const item = contenders.get(name);
    if (item && item.score < winner.score) winner = {objects:candidate, score:item.score};
  }
}

/*//////////////////////////////////////////////////////////////////////*/

async function fitinkbands(limit, revision) {
  if (!sourceisopaque() || !detailfit() || limit < 80 || !library.some(item => item.id === 495)) return;
  const scale = Math.min(1, 480 / Math.max(sourceimage.naturalWidth, sourceimage.naturalHeight));
  const width = Math.max(1, Math.round(sourceimage.naturalWidth * scale));
  const height = Math.max(1, Math.round(sourceimage.naturalHeight * scale));
  const {pixels} = transparentsource({width, height});
  const bands = flatbands(pixels, width, height).flatMap(band => bandink(pixels, width, band) ||
    (maximumfit() ? inkpatches(pixels,width,band) : []));
  if (!bands.length) return;
  const original = variantstate();
  try {
    const bases = rankedcontenders().slice(0, 3);
    const mixed = bands.filter(band => band.left !== undefined);
    if (mixed.length && bases[0]) await fitinkpatches(mixed, bases[0], width, height, limit, revision);
    if (revision !== fitrevision || mixed.length === bands.length) return;
    for (const [index,base] of bases.entries()) {
      usevariant(base);
      const sx = target.width / width, sy = target.height / height;
      const retained = plan.map((object,i) => {
        const bounds = cropbounds(object);
        const span = Math.max(0.001, bounds.bottom - bounds.top);
        const covered = bands.reduce((sum,b) => {
          const vertical = Math.max(0, Math.min(bounds.bottom, b.bottom * sy) - Math.max(bounds.top, b.top * sy));
          const horizontal = Math.max(0, Math.min(bounds.right, (b.right ?? width) * sx) - Math.max(bounds.left, (b.left ?? 0) * sx));
          return sum + vertical * horizontal / Math.max(0.001,bounds.right - bounds.left);
        }, 0);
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
    if (revision === fitrevision) usevariant(original);
  }
}
