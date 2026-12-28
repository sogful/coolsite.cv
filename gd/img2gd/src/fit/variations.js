const variantcontrols = document.querySelector(".variantcontrols");
const variantchoice = document.querySelector(".variantchoice");
const variantselect = document.querySelector(".variantselect");
const variantmore = document.querySelector(".variantmore");
const variants = [];
const contenders = new Map();
let scoringview;
let variantbuilding = null;
let variantindex = 0;
let variantseed = 0;
let contourbatch = 0;
let variantpublish;

function clearvariants() {
  clearTimeout(variantpublish);
  variants.length = 0;
  contenders.clear();
  scoringview = null;
  variantindex = variantseed = contourbatch = 0;
  variantbuilding = null;
  variantcontrols.hidden = true;
}

function variantstate(objects = plan) {
  return {objects:objects.map(object => ({...object})), target:{...target}, imageopaque,
    regionfitactive, targetpixels, underlaycount, underlaymessage, fitpoolname};
}

function usevariant(item) {
  ({target, imageopaque, regionfitactive, targetpixels, underlaycount, underlaymessage, fitpoolname} = item);
  plan = item.objects;
}

function variantview(side) {
  const canvas = document.createElement("canvas");
  const scale = Math.min(1, side / Math.max(sourceimage.naturalWidth, sourceimage.naturalHeight));
  canvas.width = Math.max(1, Math.round(sourceimage.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(sourceimage.naturalHeight * scale));
  const context = canvas.getContext("2d", {willReadFrequently: true});
  context.imageSmoothingQuality = "high";
  context.drawImage(sourceimage, 0, 0, canvas.width, canvas.height);
  const source = transparentpremultiply(context.getImageData(0, 0, canvas.width, canvas.height).data);
  return {canvas, context, source, features: contourfeatures(source, canvas.width)};
}

function measurevariant(objects, {canvas, context, source, features}) {
  drawresult(objects, canvas, true);
  const actual = transparentpremultiply(context.getImageData(0, 0, canvas.width, canvas.height).data);
  return contourplanerror(source, actual, canvas.width, features);
}

function scorevariant(objects) {
  scoringview ||= variantview(320);
  return measurevariant(objects, scoringview).score;
}

function keepcontender(family, objects = plan) {
  if (!objects?.length || (!detailfit() && !variantbuilding) || legacyactive || pixelartactive) return;
  if (objects.length + opacitycost(objects) + Number(visibilityrequired(objects)) * visibilitycost > objectlimit()) return;
  if (croptoggle.checked && !croptoggle.disabled && objects.some(object => !cropvalid(object))) return;
  const score = scorevariant(objects);
  if (score < (contenders.get(family)?.score ?? Infinity)) {
    contenders.set(family, {...variantstate(objects), score});
  }
}

function rankedcontenders() {
  return [...contenders.values()].sort((a,b) => a.score - b.score);
}

function comparablefit(score, baseline) {
  return score <= baseline * 1.12 + 0.15;
}

function finishedcontender() {
  const winner = rankedcontenders()[0];
  const texture = contenders.get("texture search");
  if (!winner || !texture || texture === winner || (!contenders.has("paint") && !contenders.has("photo details"))) return winner;
  const saved = variantstate();
  const view = variantview(640);
  try {
    usevariant(winner);
    const smooth = measurevariant(plan, view);
    usevariant(texture);
    const detailed = measurevariant(plan, view);
    const contrastloss = Math.abs(1 - smooth.contrast) - Math.abs(1 - detailed.contrast);
    if (detailed.contrast > smooth.contrast && contrastloss >= 0.08 && comparablefit(detailed.score, smooth.score)) {
      contenders.set("smooth fit", winner);
      return texture;
    }
    return winner;
  } finally {
    usevariant(saved);
  }
}

function storevariant(label = "") {
  if (!plan.length) return;
  const raw = buildsource();
  if (variants.length && raw.objects > objectlimit()) return;
  if (variants.some(item => item.raw === raw.raw)) return;
  const score = scorevariant(plan);
  if (!label && variants.length && !comparablefit(score, variants[0].score)) return;
  variants.push({...variantstate(), raw:raw.raw, score, label});
}

function showvariants() {
  variantselect.replaceChildren(...variants.map((item,index) => new Option(
    index ? item.label || String(index) : "original", String(index))));
  variantselect.value = String(variantindex);
  variantchoice.hidden = variants.length < 2;
  variantselect.disabled = !!variantbuilding;
  variantmore.disabled = variantbuilding ? variantbuilding.stopped || variantbuilding.saving : variants.length >= 16;
  const label = variantmore.querySelector(".gdgold");
  const text = variantbuilding ? "stop" : "generate variations";
  if (label.dataset.text !== text) setgoldtext(label, text);
  updateoptions();
}

function openvariants() {
  if (legacyactive || pixelartactive || !plan.length) return;
  storevariant();
  const original = variants[0];
  for (const label of ["texture search", "smooth fit"]) {
    const alternate = contenders.get(label);
    if (!alternate) continue;
    usevariant(alternate);
    storevariant(label);
  }
  for (const item of rankedcontenders()) {
    if (variants.length >= 6) break;
    usevariant(item);
    storevariant();
  }
  usevariant(original);
  contenders.clear();
  variantcontrols.hidden = false;
  showvariants();
}

/*//////////////////////////////////////////////////////////////////////*/

function selectvariant(index) {
  if (variantbuilding || !variants[index] || index === variantindex) return;
  const revision = ++fitrevision;
  fitreadyrevision = revision;
  variantindex = index;
  variantselect.value = String(index);
  updateoptions();
  usevariant(variants[index]);
  invalidateexports();
  drawresult();
  statuscopy.textContent = "preparing files...";
  clearTimeout(variantpublish);
  variantpublish = setTimeout(async () => {
    try {
      await updatepreview();
      if (revision === fitrevision) statuscopy.textContent = "";
    } catch (error) {
      if (revision === fitrevision) statuscopy.textContent = "could not export this variation";
      console.error(error);
    }
  }, 100);
}

variantselect.addEventListener("change", () => selectvariant(Number(variantselect.value)));
let wheeldistance = 0;
let wheeltime = 0;
variantchoice.addEventListener("wheel", event => {
  if (variantbuilding || event.ctrlKey || !event.deltaY) return;
  const direction = Math.sign(event.deltaY);
  const next = Math.max(0, Math.min(variants.length - 1, variantindex + direction));
  event.preventDefault();
  if (next === variantindex) return;
  if (performance.now() - wheeltime > 180 || Math.sign(wheeldistance) !== direction) wheeldistance = 0;
  wheeltime = performance.now();
  wheeldistance += event.deltaY * (event.deltaMode ? 16 : 1);
  if (Math.abs(wheeldistance) < 24) return;
  wheeldistance = 0;
  selectvariant(next);
}, {passive:false});

/*//////////////////////////////////////////////////////////////////////*/

function completevariant(name) {
  keepcontender(name);
  const item = contenders.get(name);
  if (item) item.complete = true;
}

function addcontenders(selected, targetcount, stopped = false) {
  for (const item of rankedcontenders()) {
    if (variants.length >= targetcount) break;
    if (stopped && !item.complete) continue;
    usevariant(item);
    storevariant();
  }
  usevariant(selected);
}

async function generatevariants(revision, selected, targetcount, limit) {
  contenders.clear();
  const budget = Math.max(0,limit - visibilitycost);
  const layers = [];
  if (!sourceisopaque() || detailfit()) {
    const palettes = contourbatch ? [38, 54, 72] : [32, 48, 60];
    for (const separation of palettes) {
      let count = 0;
      await fitlayeredcontours(budget, revision, objects => {
        layers.push(objects);
        return ++count < 3;
      }, separation, 1 + contourbatch * 0.09);
      if (revision !== fitrevision) return;
      if (!layers.length && separation === 32) break;
    }
    contourbatch++;
    for (const [index,objects] of layers.entries()) {
      const detailed = await finishlayers(objects, budget, revision);
      if (revision !== fitrevision) return;
      if (!detailed?.length) continue;
      plan = detailed;
      underlaycount = 0;
      if (!await finishcrop(revision,limit)) return;
      completevariant("layers " + index);
    }
    addcontenders(selected, targetcount);
  }
  const passes = Math.min(4,targetcount - variants.length);
  for (let trial = 0; trial < passes; trial++) {
    if (revision !== fitrevision) return;
    const seed = 97 + ++variantseed * 17;
    regionfitactive = false;
    batchfitteractive = detailfit() && trial % 2 === 1;
    fitpixels = batchfitteractive ? 5200 : 0;
    fitretries = detailfit() ? 4 : 0;
    fitpoolname = trial % 4 === 3 && texturepools.white.length ? "white" : "full";
    if (batchfitteractive && !batchfitter) batchfitter = createbatchfitter();
    preparetarget();
    const broad = trial === 0 && detailfit() ? await photobase(limit, revision, seed) : null;
    if (revision !== fitrevision || !await fitadaptive(limit, fittrials(), revision, seed)) return;
    keepcontender("textures " + seed);
    if (!await polishtextures(revision)) return;
    comparephotobase(broad, revision);
    if (!await finishcrop(revision,limit) || !await spendfitbudget(limit,revision)) return;
    completevariant("finished " + seed);
  }
  if (revision !== fitrevision) return;
  await fitinkbands(limit, revision);
}

/*//////////////////////////////////////////////////////////////////////*/

variantmore.addEventListener("click", async () => {
  if (variantbuilding) {
    if (variantmore.disabled) return;
    variantbuilding.stopped = true;
    variantmore.disabled = true;
    fitreadyrevision = ++fitrevision;
    return;
  }
  if (!variants.length || fitting || fitpublishing) return;
  clearTimeout(variantpublish);
  const revision = ++fitrevision;
  fitreadyrevision = revision;
  const selected = variants[variantindex];
  const starting = variants.length;
  const targetcount = Math.min(starting + 4, 16);
  const limit = objectlimit();
  const batch = {stopped: false, saving: false};
  variantbuilding = batch;
  fitpublishing = true;
  lockfitcontrols(true);
  updatestart();
  showvariants();
  statuscopy.textContent = "fitting variations...";
  try {
    await generatevariants(revision, selected, targetcount, limit);
    if (variantbuilding !== batch) return;
    batch.saving = true;
    variantmore.disabled = true;
    addcontenders(selected, targetcount, batch.stopped);
    await updatepreview();
    if (variantbuilding === batch) {
      statuscopy.textContent = batch.stopped || variants.length > starting ? "" : "no additional variations found";
    }
  } catch (error) {
    if (variantbuilding !== batch) return;
    usevariant(selected);
    statuscopy.textContent = "could not fit more variations";
    console.error(error);
  } finally {
    if (variantbuilding === batch) {
      batchfitteractive = false;
      fitpixels = fitretries = 0;
      fitcoverage = 1;
      batchfitter?.clear();
      contenders.clear();
      variantbuilding = null;
      fitpublishing = false;
      lockfitcontrols(false);
      updatefields();
      showvariants();
    }
  }
});
