function photoproject(shapes, width, height) {
  const sx = target.width / width, sy = target.height / height;
  return shapes.map(object => {
    const projected = {...object, x: object.x * sx, y: object.y * sy, width: object.width * sx, height: object.height * sy};
    if (projected.asset.id === 3958 && projected.macro) projected.macro = visibilityrequired([projected]);
    return projected;
  });
}

async function photobase(limit, revision, seed = 0) {
  if (limit < 50 || limit > (maximumfit() ? 1000 : 500) || fitselect.value !== "auto" || !imageopaque) return null;
  if (!await opacitycheck || revision !== fitrevision) return null;
  const scale = Math.min(144, Math.max(96, Math.sqrt(limit) * 6.5)) / Math.max(target.width, target.height);
  const width = Math.max(1, Math.round(target.width * scale));
  const height = Math.max(1, Math.round(target.height * scale));
  if (Math.min(width, height) < 10) return null;
  const canvas = document.createElement("canvas");
  canvas.width = width; canvas.height = height;
  const context = canvas.getContext("2d", {willReadFrequently: true});
  context.imageSmoothingEnabled = samplerselect.value === "average";
  context.imageSmoothingQuality = "high";
  context.drawImage(sourceimage, 0, 0, width, height);
  const source = context.getImageData(0, 0, width, height).data;
  const current = () => revision === fitrevision;
  const preview = objects => showfitprogress(revision, () => photoproject(objects, width, height));
  const count = limit - visibilitycost;
  const paint = await photopaint(source, width, height, count, current, preview, false, seed);
  if (!paint || !current()) return null;
  const wide = maximumfit() ? await photopaint(source, width, height, count, current, preview, true, seed) : null;
  return current() ? {width, height, paint, wide, limit} : null;
}

/*//////////////////////////////////////////////////////////////////////*/

async function photobackground(objects, count, pixels, width, height, render, revision, costs = null) {
  if (objects.length <= count) return objects.slice();
  const original = render(objects);
  const sx = width / target.width, sy = height / target.height;
  const groups = [];
  const protectedcount = Math.max(1, Math.floor(objects.length * 0.12));
  const choices = objects.slice(protectedcount).map((object, position) => {
    const box = cropbounds(object);
    const left = Math.max(0, Math.floor(box.left * sx) - 1), top = Math.max(0, Math.floor(box.top * sy) - 1);
    const right = Math.min(width, Math.ceil(box.right * sx) + 1), bottom = Math.min(height, Math.ceil(box.bottom * sy) + 1);
    return {index: position + protectedcount, left, top, right, bottom, area: (right - left) * (bottom - top), gain: 0};
  });
  choices.sort((a, b) => b.area - a.area);
  for (const box of choices) {
    let group = groups.find(items => items.every(other => box.right <= other.left || box.left >= other.right
      || box.bottom <= other.top || box.top >= other.bottom));
    if (!group) groups.push(group = []);
    group.push(box);
  }
  for (const items of groups) {
    if (revision !== fitrevision) return null;
    const dropped = new Set(items.map(box => box.index));
    const reduced = render(objects.filter((_, i) => !dropped.has(i)));
    for (const box of items) {
      for (let y = box.top; y < box.bottom; y++) {
        for (let x = box.left; x < box.right; x++) {
          const i = 4 * (y * width + x);
          for (let c = 0; c < 3; c++) box.gain += Math.abs(reduced[i + c] - pixels[i + c]) - Math.abs(original[i + c] - pixels[i + c]);
        }
      }
    }
    await yieldfittask();
  }
  if (costs) for (const box of choices) costs.set(objects[box.index], box.gain);
  choices.sort((a, b) => a.gain - b.gain);
  const drop = new Set(choices.slice(0, objects.length - count).map(box => box.index));
  return objects.filter((_, index) => !drop.has(index));
}

/*//////////////////////////////////////////////////////////////////////*/

async function paintphotodetails(limit, revision) {
  if (fitselect.value !== "auto" || !maximumfit() || limit < 180 || plan.length > 1350 || !plan.length) return true;
  const side = Math.min(256, Math.max(156, Math.sqrt(limit) * 8.5));
  const scale = Math.min(1, side / Math.max(sourceimage.naturalWidth, sourceimage.naturalHeight));
  const width = Math.round(sourceimage.naturalWidth * scale), height = Math.round(sourceimage.naturalHeight * scale);
  if (Math.min(width, height) < 24) return true;
  const {context, pixels} = transparentsource({width, height});
  const bins = new Uint32Array(32768);
  let repeated = 0, visible = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 3] < 238) continue;
    const bin = ((pixels[i] >> 3) << 10) | ((pixels[i + 1] >> 3) << 5) | (pixels[i + 2] >> 3);
    if (++bins[bin] === 4) repeated++;
    visible++;
  }
  if (repeated < 110 || visible < width * height * 0.12) return true;
  const original = plan;
  const capacity = Math.min(limit, 1350);
  const render = objects => {
    context.clearRect(0, 0, width, height);
    previewrenderer.renderpreview(context, objects, width / target.width, height / target.height, spriteatlasimages, spriteatlasdimensions);
    return context.getImageData(0, 0, width, height).data;
  };
  const opaque = sourceisopaque();
  const count = Math.max(1, Math.min(original.length, Math.floor(capacity * (opaque ? 0.70 : 0.47))));
  const prefix = opaque ? await photobackground(original, count, pixels, width, height, render, revision) : original.slice(0, count);
  if (!prefix) return false;
  const free = capacity - prefix.length - opacitycost(prefix) - visibilitycost - 4;
  if (free < 24) return true;
  const seed = render(prefix);
  let cover = null;
  if (!opaque) {
    cover = new Uint8Array(width * height);
    for (let y = 1; y < height - 1; y++) {
      for (let x = 1; x < width - 1; x++) {
        const i = y * width + x;
        cover[i] = [i, i - 1, i + 1, i - width, i + width].every(j => pixels[4 * j + 3] >= 247 && seed[4 * j + 3] >= 245);
      }
    }
    if (!cover.some(Boolean)) return true;
  }
  const project = objects => [...prefix, ...photoproject(objects, width, height)];
  const current = () => fitrevision === revision;
  const preview = objects => showfitprogress(revision, () => project(objects));
  statuscopy.textContent = "Fitting photo details...";
  const strokes = opaque ? await photographstamps(pixels, width, height, free, current, preview, parts => render(project(parts)))
    : await photopaint(pixels, width, height, free, current, preview, false, 73, {pixels: seed, cover});
  if (!current()) return false;
  if (!strokes?.length) return true;
  let candidate = project(strokes);
  if (croptoggle.checked && !croptoggle.disabled) candidate = [...prefix, ...candidate.slice(prefix.length).filter(cropvalid)];
  if (candidate.length + opacitycost(candidate) + visibilitycost * Number(visibilityrequired(candidate)) > limit) return true;
  const judging = transparentsource({
    width: Math.min(540, Math.max(width, Math.round(width * 1.65))),
    height: Math.min(540, Math.max(height, Math.round(height * 1.65))),
  });
  const {canvas} = judging.context;
  const ref = transparentpremultiply(judging.pixels);
  function score(objects) {
    judging.context.clearRect(0, 0, canvas.width, canvas.height);
    previewrenderer.renderpreview(judging.context, objects, canvas.width / target.width, canvas.height / target.height, spriteatlasimages, spriteatlasdimensions);
    const rendered = transparentpremultiply(judging.context.getImageData(0, 0, canvas.width, canvas.height).data);
    let color = 0, alpha = 0, leakage = 0;
    for (let at = 0; at < ref.length; at += 4) {
      color += Math.abs(ref[at] - rendered[at]) + Math.abs(ref[at + 1] - rendered[at + 1]) + Math.abs(ref[at + 2] - rendered[at + 2]);
      alpha += Math.abs(rendered[at + 3] - ref[at + 3]);
      if (ref[at + 3] < 8) leakage += rendered[at + 3];
    }
    const error = 100 * (color + 2 * alpha) / (canvas.width * canvas.height * 765);
    return {quality: photopaintmetrics(ref, rendered, canvas.width, canvas.height, error).score, alpha, leakage};
  }
  const prior = score(original), result = score(candidate);
  if (result.quality < prior.quality && result.alpha <= prior.alpha + 0.02 * canvas.width * canvas.height && result.leakage <= prior.leakage + 8) {
    plan = candidate;
    rememberfit(plan);
    keepcontender("photo details");
  }
  return true;
}

/*//////////////////////////////////////////////////////////////////////*/

function photogradienterror(source, rendered, width, height) {
  const residual = new Int16Array(width * height);
  for (let i = 0; i < residual.length; i += 1) {
    const at = i * 4;
    residual[i] = source[at] - rendered[at] + 2 * (source[at + 1] - rendered[at + 1]) + source[at + 2] - rendered[at + 2];
  }
  let error = 0;
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const i = y * width + x;
      error += Math.abs(residual[i + 1] - residual[i - 1]) + Math.abs(residual[i + width] - residual[i - width]);
    }
  }
  return error;
}

function photocoarseerror(source, rendered, width, height, size) {
  let error = 0;
  for (let y = 0; y < height; y += size) {
    for (let x = 0; x < width; x += size) {
      const bottom = Math.min(height, y + size), right = Math.min(width, x + size);
      let red = 0, green = 0, blue = 0;
      for (let row = y; row < bottom; row += 1) {
        for (let col = x; col < right; col += 1) {
          const p = 4 * (row * width + col);
          red += source[p] - rendered[p];
          green += source[p + 1] - rendered[p + 1];
          blue += source[p + 2] - rendered[p + 2];
        }
      }
      error += Math.abs(red) + Math.abs(green) + Math.abs(blue);
    }
  }
  return 100 * error / (width * height * 765);
}

function photopaintmetrics(source, pixels, width, height, color) {
  const coarse = Math.max(2, Math.ceil(Math.max(width, height) / 26));
  const tone = photocoarseerror(source, pixels, width, height, coarse);
  const gradient = photogradienterror(source, pixels, width, height);
  const texture = 100 * gradient / (width * height * 2040);
  let severe = 0;
  for (let i = 0; i < source.length; i += 4) {
    const difference = Math.abs(source[i] - pixels[i]) + Math.abs(source[i + 1] - pixels[i + 1])
      + Math.abs(source[i + 2] - pixels[i + 2]);
    if (difference > 120) severe++;
  }
  return {tone, gradient, severe, color, score: color + 1.3 * tone + 0.5 * texture};
}

function comparephotobase(proposal, revision) {
  if (!proposal || revision !== fitrevision) return false;
  const {width, height} = previewsize();
  if (width * height > 400000) return false;
  const original = plan;
  const score = measurefittedpreview();
  const source = contourpixels(sourcecomparecanvas, width, height);
  const originalpx = contourpixels(resultcanvas, width, height);
  const baseline = photopaintmetrics(source, originalpx, width, height, score);
  function render(objects) {
    if (!objects) return null;
    const projected = photoproject(objects, proposal.width, proposal.height);
    const helpers = opacitycost(projected) + (visibilityrequired(projected) ? visibilitycost : 0);
    if (projected.length + helpers > proposal.limit) return null;
    plan = projected;
    keepcontender(objects === proposal.wide ? "wide paint" : "paint");
    drawresult();
    const color = measurepreviewerror();
    const pixels = contourpixels(resultcanvas, width, height);
    return {plan: projected, ...photopaintmetrics(source, pixels, width, height, color)};
  }
  function beatsbaseline(result) {
    return result.color <= baseline.color * 1.08 && result.score < baseline.score;
  }
  let winner = original;
  try {
    const narrow = render(proposal.paint);
    if (!narrow) return false;
    if (beatsbaseline(narrow)) winner = narrow.plan;
    const wide = render(proposal.wide);
    if (wide && beatsbaseline(wide) && wide.score < narrow.score && wide.tone <= narrow.tone
      && wide.gradient <= narrow.gradient && wide.severe <= narrow.severe * 1.05) winner = wide.plan;
    return winner !== original;
  } finally {
    if (plan !== winner) {plan = winner; drawresult();}
  }
}
