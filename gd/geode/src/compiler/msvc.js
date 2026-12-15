import {meter, readbytes} from "./progress.js";
import {cache} from "./packagecache.js";

const packages = [
  {
    title: "file 1 (2.0mb)",
    file: "Headers",
    size: 2115703,
    group: "45d3b8dd-bced-4b37-9974-142f748d710c",
    hash: "bf77970fe0291576546b5089c5be421d82f43f418cfd389459c663661fa519ce"
  },
  {
    title: "file 2 (26.3mb)",
    file: "x64.Store",
    size: 27596384,
    group: "c7871b7c-d9a2-422b-b9e4-1e305dabac56",
    hash: "df3f82e823146735ebd89b37a41910a77d6b0051fc71c316ea1cff8ff699afc6"
  }
];
export const runtimesize = packages.reduce((sum, item) => sum + item.size, 0);
const prefix = "Contents/VC/Tools/MSVC/14.44.35207/";
const required = ["msvcrt", "msvcprt", "vcruntime", "oldnames", "delayimp", "legacy_stdio_definitions", "concrt"];
const local = new Map();

async function digest(bytes) {
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, "0")).join("");
}

/*//////////////////////////////////////////////////////////////////////*/

function downloadurl({group, hash, file}) {
  return `https://download.visualstudio.microsoft.com/download/pr/${group}/${hash}/Microsoft.VC.14.44.17.14.CRT.${file}.base.vsix`;
}

async function prepare(item, signal, update) {
  const {hash} = item;
  if (local.has(hash)) return;
  const saved = await cache(hash).catch(() => null);
  signal.throwIfAborted();
  if (saved instanceof ArrayBuffer && await digest(saved) === hash) {
    local.set(hash, saved);
    return;
  }

  const url = "https://cors.coolsite.cv/?url=" + encodeURIComponent(downloadurl(item));
  const response = await fetch(url, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(90000)]),
    credentials: "omit", referrerPolicy: "no-referrer"
  });
  if (!response.ok) return;
  const bytes = await readbytes(response, hash, item.size, update);
  if (await digest(bytes) !== hash) return;
  signal.throwIfAborted();
  local.set(hash, bytes);
  await cache(hash, bytes).catch(() => {});
}

/*//////////////////////////////////////////////////////////////////////*/

function promptfiles(signal, progress) {
  const panel = document.querySelector(".msvc");
  panel.innerHTML = `
    <p>one-time setup</p>
    <div class="actions downloads"></div>
    <p class="instruction">download both files, then drop them here.</p>
    <div class="actions">
      <input class="packages" type="file" accept=".vsix" multiple hidden>
      <button type="button" class="gdbutton importpackages"><gold class="gdgold">choose files</gold></button>
      <button type="button" class="gdbutton cancelpackages"><gold class="gdgold">cancel</gold></button>
    </div>
    <p class="packageinfo" role="status"></p>`;
  const downloads = panel.querySelector(".downloads");
  const picker = panel.querySelector(".packages");
  const status = panel.querySelector(".packageinfo");
  const select = panel.querySelector(".importpackages");
  const cancel = panel.querySelector(".cancelpackages");
  const links = new Map();
  for (const item of packages) {
    const {title, hash} = item;
    if (local.has(hash)) continue;
    const link = document.createElement("a");
    link.textContent = title;
    link.href = downloadurl(item);
    link.rel = "noreferrer";
    link.target = "_blank";
    links.set(hash, link);
    downloads.append(link);
  }

  const instruction = panel.querySelector(".instruction");
  if (downloads.childElementCount === 1) instruction.textContent = "download this file, then drop it here.";
  panel.hidden = false;
  progress("waiting for setup");
  const events = new AbortController();
  const options = {signal: events.signal};
  return new Promise((resolve, reject) => {
    const queue = [];
    async function read(files) {
      queue.push(...files);
      if (select.disabled) return;
      select.disabled = true;
      try {
        while (queue.length) {
          const file = queue.shift();
          if (events.signal.aborted) return;
          status.textContent = "checking files";
          if (file.size > 32 * 1024 * 1024) throw new Error("choose the files linked above.");
          const bytes = await file.arrayBuffer();
          const hash = await digest(bytes);
          if (!packages.some(item => item.hash === hash)) throw new Error("choose the files linked above.");
          if (events.signal.aborted) return;
          local.set(hash, bytes);
          links.get(hash)?.remove();
          await cache(hash, bytes).catch(() => {});
          const next = packages.find(item => !local.has(item.hash));
          if (!next) return resolve();
          instruction.textContent = "drop the remaining file here.";
          status.textContent = "";
        }
      } catch (error) {
        status.textContent = error.message;
      } finally {
        picker.value = "";
        select.disabled = false;
        if (queue.length && !events.signal.aborted && local.size < packages.length) void read([]);
      }
    }
    document.addEventListener("drop", event => {
      const files = Array.from(event.dataTransfer.files);
      if (!files.length || !files.every(file => /\.vsix$/i.test(file.name))) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      void read(files);
    }, {...options, capture: true});
    select.onclick = () => picker.click();
    picker.onchange = () => read(Array.from(picker.files));
    cancel.onclick = () => reject(new Error("setup cancelled."));
    signal.addEventListener("abort", () => reject(signal.reason), options);
  }).finally(() => {
    events.abort();
    panel.hidden = true;
    panel.replaceChildren();
  });
}

/*//////////////////////////////////////////////////////////////////////*/

let pending;

async function load(signal, progress, update) {
  await Promise.allSettled(packages.map(async item => {
    await prepare(item, signal, update);
    if (local.has(item.hash)) update(item.hash, item.size);
  }));
  signal.throwIfAborted();
  if (local.size !== packages.length) {
    await promptfiles(signal, progress);
    for (const item of packages) update(item.hash, item.size);
  }
  signal.throwIfAborted();
  const [includes, libs] = await Promise.all(packages.map(item => JSZip.loadAsync(local.get(item.hash))));
  const headers = new Map();
  const libraries = new Map();
  const directory = prefix + "include/";
  for (const [path, entry] of Object.entries(includes.files)) {
    if (entry.dir || !path.startsWith(directory)) continue;
    signal.throwIfAborted();
    headers.set("vc/" + path.slice(directory.length), await entry.async("uint8array"));
  }
  for (const name of required) {
    signal.throwIfAborted();
    const entry = libs.file(prefix + "lib/x64/" + name + ".lib");
    libraries.set("lib/" + name + ".lib", await entry.async("uint8array"));
  }
  return {headers, libraries};
}

export function msvc(signal, progress, update = meter(progress, runtimesize)) {
  signal.throwIfAborted();
  if (pending && !pending.signal.aborted) {
    return pending.promise.then(result => {
      for (const item of packages) update(item.hash, item.size);
      return result;
    });
  }
  const promise = load(signal, progress, update);
  pending = {signal, promise};
  promise.catch(() => {
    if (pending?.promise === promise) pending = null;
  });
  return promise;
}
