function layerpalette(data, width, large) {
  const bins = new Map();
  let opaque = 0, clear = 0, translucent = 0;
  for (let offset = 0; offset < data.length; offset += 4) {
    const alpha = data[offset + 3];
    if (alpha < 8) clear += 1;
    if (alpha < 245) {
      if (alpha > 24 && alpha < 225 && offset / 4 % width < width - 1
        && Math.abs(alpha - data[offset + 7]) < 6 && Math.abs(alpha - data[offset + width * 4 + 3]) < 6) translucent += 1;
      continue;
    }
    opaque += 1;
    const key = (data[offset] >> 3) * 1024 + (data[offset + 1] >> 3) * 32 + (data[offset + 2] >> 3);
    if (!bins.has(key)) bins.set(key, {count: 0, flat: 0, sum: [0, 0, 0]});
    const bin = bins.get(key);
    bin.count += 1;
    let flat = offset / 4 % width + 1 < width && offset + width * 4 < data.length;
    for (let c = 0; c < 3; c += 1) {
      bin.sum[c] += data[offset + c];
      if (Math.abs(data[offset + c] - data[offset + 4 + c]) > 12
        || Math.abs(data[offset + c] - data[offset + width * 4 + c]) > 12) flat = false;
    }
    if (flat) bin.flat += 1;
  }
  if (opaque < 16 || !large && translucent > opaque * 0.035) return null;
  const colors = [];
  const ranked = [...bins.values()].sort((a, b) => b.flat * 6 + b.count - a.flat * 6 - a.count);
  if (!clear && (opaque < data.length / 4 * 0.96
    || ranked.slice(0,4).reduce((sum, bin) => sum + bin.flat, 0) < opaque * 0.38)) return null;
  for (const bin of ranked) {
    if (bin.count < Math.max(3, opaque * (large ? 0.0008 : 0.0025))
      || bin.flat < opaque * 0.0005 && bin.count < opaque * 0.012) continue;
    const color = bin.sum.map(channel => Math.round(channel / bin.count));
    if (colors.some(prior => prior.reduce((sum, value, c) => sum + (value - color[c]) ** 2, 0) < 32 ** 2)) continue;
    if (bin.flat < bin.count * 0.25 && colors.some((a, index) => colors.slice(index + 1).some(b => {
      const span = b.map((v, c) => v - a[c]);
      const t = span.reduce((sum, v, c) => sum + v * (color[c] - a[c]), 0) / span.reduce((sum, v) => sum + v * v, 0);
      return t > 0 && t < 1 && span.reduce((sum, v, c) => sum + (color[c] - a[c] - t * v) ** 2, 0) < 22 ** 2;
    }))) continue;
    colors.push(color);
    if (large && colors.length === 24) break;
    if (!large && colors.length > 12) return null;
  }
  return colors.length ? colors : null;
}

/*//////////////////////////////////////////////////////////////////////*/

function layercomponents(data, colors, width, height, large) {
  const length = width * height;
  const classes = new Uint8Array(length);
  const labels = new Int32Array(length);
  const pairs = [];
  const ink = colors.map(color => Math.max(...color) < 52);
  for (const [i, a] of colors.entries()) {
    for (let j = 0; j < i; j += 1) {
      const b = colors[j], span = a.map((value, c) => value - b[c]);
      const norm = span.reduce((sum, value) => sum + value * value, 0);
      pairs.push({i, j, b, span, norm, threshold: 0.5 + (Number(ink[j]) - Number(ink[i])) * 0.1});
    }
  }
  const cache = new Map();
  for (let i = 0; i < length; i += 1) {
    const at = i * 4;
    if (data[at + 3] < (large ? 192 : 128)) continue;
    const red = data[at], green = data[at + 1], blue = data[at + 2];
    const key = red * 65536 + green * 256 + blue;
    let label = cache.get(key);
    if (!label) {
      let distance = Infinity;
      for (const [k, color] of colors.entries()) {
        const error = (color[0] - red) ** 2 + (color[1] - green) ** 2 + (color[2] - blue) ** 2;
        if (error < distance) {distance = error; label = k + 1;}
      }
      if (distance > 20) {
        for (const pair of pairs) {
          const r = red - pair.b[0], g = green - pair.b[1], b = blue - pair.b[2];
          const mix = (r * pair.span[0] + g * pair.span[1] + b * pair.span[2]) / pair.norm;
          if (mix <= 0 || mix >= 1) continue;
          const error = (r - mix * pair.span[0]) ** 2 + (g - mix * pair.span[1]) ** 2 + (b - mix * pair.span[2]) ** 2 + 20;
          if (error < distance) {distance = error; label = (mix > pair.threshold ? pair.i : pair.j) + 1;}
        }
      }
      cache.set(key, label);
    }
    classes[i] = label;
  }
  const groups = new Map();
  for (let i = 0; i < length; i += 1) {
    if (!classes[i] || labels[i]) continue;
    const id = groups.size + 1;
    if (id > (large ? 1600 : 320)) return null;
    const cells = [i];
    labels[i] = id;
    let left = width, top = height, right = 0, bottom = 0;
    for (let head = 0; head < cells.length; head += 1) {
      const cell = cells[head], x = cell % width, y = Math.floor(cell / width);
      left = Math.min(x, left); top = Math.min(y, top);
      right = Math.max(x + 1, right); bottom = Math.max(y + 1, bottom);
      for (const next of [x ? cell - 1 : -1, x + 1 < width ? cell + 1 : -1, cell - width, cell + width]) {
        if (classes[next] !== classes[i] || labels[next]) continue;
        cells.push(next);
        labels[next] = id;
      }
    }
    groups.set(id, {id, cells, color: classes[i], left, top, right, bottom, edges: new Map()});
  }
  for (const group of groups.values()) {
    for (const cell of group.cells) {
      const x = cell % width;
      for (const next of [x ? cell - 1 : -1, x + 1 < width ? cell + 1 : -1, cell - width, cell + width]) {
        const other = labels[next] || 0;
        if (other !== group.id) group.edges.set(other, (group.edges.get(other) || 0) + 1);
      }
    }
  }
  return {groups, labels};
}

function joinlayergroup(front, back, groups, labels) {
  for (const cell of front.cells) {labels[cell] = back.id; back.cells.push(cell);}
  back.left = Math.min(back.left, front.left); back.top = Math.min(back.top, front.top);
  back.right = Math.max(back.right, front.right); back.bottom = Math.max(back.bottom, front.bottom);
  back.edges.delete(front.id);
  for (const [id, count] of front.edges) {
    if (id === back.id) continue;
    back.edges.set(id, (back.edges.get(id) || 0) + count);
    const neighbor = groups.get(id);
    if (neighbor) {
      neighbor.edges.delete(front.id);
      neighbor.edges.set(back.id, back.edges.get(id));
    }
  }
  groups.delete(front.id);
}

async function ordercolorlayers(segmentation, colors, width, height, large, revision) {
  const {groups, labels} = segmentation;
  const layers = [];
  let deadline = performance.now() + 16;
  while (groups.size) {
    if (performance.now() >= deadline) {
      await yieldfittask();
      if (revision !== fitrevision) return null;
      deadline = performance.now() + 16;
    }
    let best = -Infinity, front = null, back = null;
    for (const group of groups.values()) {
      const boundary = [...group.edges.values()].reduce((a, b) => a + b, 0);
      for (const [id, count] of group.edges) {
        const neighbor = groups.get(id);
        if (!neighbor) continue;
        const affinity = neighbor.color === group.color ? 3 : count / boundary;
        const size = Math.min(1, Math.sqrt(neighbor.cells.length / group.cells.length));
        const score = affinity * (0.8 + 0.2 * size) + 0.03 / Math.sqrt(group.cells.length);
        if (score > best) {best = score; front = group; back = neighbor;}
      }
    }
    if (!front) front = groups.values().next().value;
    if (front.color !== back?.color && front.cells.length >= (large ? 6 : 4)) {
      const loops = regioncontour(front, labels, true, width, height);
      const smooth = loops.filter(loop => Math.abs(polygonarea(loop)) >= 3).map(loop =>
        loop.map((point, i) => {
          const radius = Math.min(large ? 2 : 5, (loop.length - 1) >> 1);
          let x = point[0] * (radius + 1), y = point[1] * (radius + 1);
          for (let k = 1; k <= radius; k += 1) {
            const before = loop[(i + loop.length - k) % loop.length], after = loop[(i + k) % loop.length];
            const weight = radius + 1 - k;
            x += (before[0] + after[0]) * weight;
            y += (before[1] + after[1]) * weight;
          }
          const total = (radius + 1) ** 2;
          return [x / total, y / total];
        }));
      if (smooth.length) layers.push({loops: smooth, color: colors[front.color - 1]});
    }
    if (back) joinlayergroup(front, back, groups, labels);
    else groups.delete(front.id);
  }
  return layers.reverse();
}

/*//////////////////////////////////////////////////////////////////////*/

function contourlayerobjects(layer, tolerance, scalex, scaley) {
  const outlines = layer.loops.map(loop => simplifypolygon(loop, tolerance))
    .filter(loop => loop.length >= 3).map(loop => loop.map(([x, y]) => [x * scalex, y * scaley]));
  if (!outlines.length) return [];
  const [outer, ...holes] = outlines;
  if (holes.some(hole => polygonarea(hole) > 0)) return null;
  const color = layer.color.map(channel => quantize(channel, Number(colourslider.value)));
  const vertices = outlines.reduce((count, loop) => count + loop.length, 0);
  if (vertices > 160 || holes.length > 8) return null;
  const polygon = holes.length ? joinregionholes(outer, holes) : outer;
  if (polygon.length >= 3 && polygon.length <= 170) {
    if (polygon.length === 4 && !holes.length) {
      const quad = regionquad(polygon, polygon, color);
      if (quad) return [quad];
    }
    try {
      const triangles = triangulatepolygon(polygon);
      return regiontriangles(polygon, triangles, color);
    } catch (error) {
      if (error.message !== "Region polygon could not be triangulated without losing geometry.") throw error;
    }
  }
  return vertices <= 64 && holes.length <= 3 ? transparentstrips(outlines, [...color, 255]) : null;
}

async function fitlayeredcontours(limit, revision, collect, separation = 32, simplification = 1) {
  const originalwidth = sourceimage.naturalWidth, originalheight = sourceimage.naturalHeight;
  if (!originalwidth || !originalheight) return null;
  const large = Math.max(originalwidth, originalheight) > 200 || originalwidth * originalheight > 30000;
  if (large && limit < 350) return null;
  const scale = Math.min(1, 480 / Math.max(originalwidth, originalheight));
  const width = Math.max(1, Math.round(originalwidth * scale));
  const height = Math.max(1, Math.round(originalheight * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width; canvas.height = height;
  const context = canvas.getContext("2d", {willReadFrequently: true});
  context.drawImage(sourceimage, 0, 0, width, height);
  let colors = layerpalette(context.getImageData(0, 0, width, height).data, width, large);
  if (!colors) return null;
  if (separation > 32) {
    const distinct = [];
    for (const color of colors) {
      if (distinct.every(other => Math.hypot(...other.map((v, i) => v - color[i])) >= separation)) distinct.push(color);
    }
    if (colors.length === distinct.length) return null;
    colors = distinct;
  }
  const sampling = large ? 1 : width * height <= 16000 ? 3 : 2;
  canvas.width = width * sampling; canvas.height = height * sampling;
  context.imageSmoothingEnabled = true;
  context.drawImage(sourceimage, 0, 0, canvas.width, canvas.height);
  const segmentation = layercomponents(context.getImageData(0, 0, canvas.width, canvas.height).data,
    colors, canvas.width, canvas.height, large);
  if (!segmentation) return null;
  const layers = await ordercolorlayers(segmentation, colors, canvas.width, canvas.height, large, revision);
  if (revision !== fitrevision || !layers?.length || layers.length > limit) return null;
  for (const layer of layers) {
    if (layer.loops.length !== 1) continue;
    const points = layer.loops[0].map(([x, y]) => [x * target.width / canvas.width, y * target.height / canvas.height]);
    const color = layer.color.map(channel => quantize(channel, Number(colourslider.value)));
    layer.ellipse = contourellipse(points, color);
  }
  const tolerances = large ? [0.52, 0.68, 0.85, 1, 1.25, 1.5, 1.8, 2.2, 2.8, 3.6]
    : [0.22, 0.29, 0.36, 0.44, 0.53, 0.64, 0.77, 0.92, 1.12, 1.42, 1.8, 2.4];
  let deadline = performance.now() + 16;
  for (const tolerance of tolerances) {
    const result = [];
    let complete = true;
    for (const layer of layers) {
      if (performance.now() >= deadline) {
        await yieldfittask();
        if (revision !== fitrevision) return null;
        deadline = performance.now() + 16;
      }
      const objects = layer.ellipse ? [layer.ellipse] : contourlayerobjects(layer, tolerance * sampling * simplification, target.width / canvas.width, target.height / canvas.height);
      if (!objects) {complete = false; break;}
      result.push(...objects);
      if (result.length > limit) break;
    }
    if (complete && result.length && result.length <= limit) {
      for (const object of result) {
        object.macro = true;
        preparecandidate(object);
      }
      if (collect && collect(result)) continue;
      return result;
    }
  }
  return null;
}

function shadecontours(objects) {
  const canvas = document.createElement("canvas");
  const scale = Math.min(1, 480 / Math.max(sourceimage.naturalWidth, sourceimage.naturalHeight));
  canvas.width = Math.max(1, Math.round(sourceimage.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(sourceimage.naturalHeight * scale));
  const context = canvas.getContext("2d", {willReadFrequently:true});
  context.drawImage(sourceimage, 0, 0, canvas.width, canvas.height);
  const source = context.getImageData(0, 0, canvas.width, canvas.height).data;
  context.clearRect(0, 0, canvas.width, canvas.height);
  const indices = new Map();
  const masks = objects.map((object, index) => {
    const tag = Math.imul(index + 1, 0x9e3779) & 0xffffff;
    indices.set(tag, index);
    return {...object, red:tag >> 16, green:tag >> 8 & 255, blue:tag & 255};
  });
  previewrenderer.renderpreview(context, masks, canvas.width / target.width, canvas.height / target.height,
    spriteatlasimages, spriteatlasdimensions);
  const labels = context.getImageData(0, 0, canvas.width, canvas.height).data;
  const sums = objects.map(() => [0, 0, 0, 0]);
  for (let i = 0; i < source.length; i += 4) {
    if (labels[i + 3] !== 255 || source[i + 3] < 245) continue;
    const index = indices.get(labels[i] << 16 | labels[i + 1] << 8 | labels[i + 2]);
    if (index === undefined) continue;
    const object = objects[index];
    if (Math.max(Math.abs(source[i] - object.red), Math.abs(source[i + 1] - object.green),
      Math.abs(source[i + 2] - object.blue)) > 55) continue;
    const sum = sums[index];
    for (let c = 0; c < 3; c++) sum[c] += source[i + c];
    sum[3]++;
  }
  const steps = Number(colourslider.value);
  return objects.map((object, index) => {
    const sum = sums[index];
    if (sum[3] < 4) return object;
    const [red, green, blue] = sum.slice(0, 3).map(value => quantize(Math.round(value / sum[3]), steps));
    return {...object, red, green, blue};
  });
}

/*//////////////////////////////////////////////////////////////////////*/

async function finishlayers(objects, budget, revision) {
  if (objects && detailfit()) {
    const shaded = shadecontours(objects);
    if (scorevariant(shaded) < scorevariant(objects)) objects = shaded;
  }
  if (!objects || budget + visibilitycost < 350 || objects.length >= budget) return objects;
  const analysis = transparentsource();
  const detailed = await fitglowunderlay(objects, analysis, budget, revision);
  if (!detailed || revision !== fitrevision) return null;
  return filltransparentdetails(detailed, analysis, budget, revision, true);
}
