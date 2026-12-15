import {cache} from "./packagecache.js";

const packages = [
  {
    title: "headers (2.0mb)",
    file: "Headers",
    group: "45d3b8dd-bced-4b37-9974-142f748d710c",
    hash: "bf77970fe0291576546b5089c5be421d82f43f418cfd389459c663661fa519ce"
  },
  {
    title: "libraries (26.3mb)",
    file: "x64.Store",
    group: "c7871b7c-d9a2-422b-b9e4-1e305dabac56",
    hash: "df3f82e823146735ebd89b37a41910a77d6b0051fc71c316ea1cff8ff699afc6"
  }
];
const prefix = "Contents/VC/Tools/MSVC/14.44.35207/";
const required = ["msvcrt", "msvcprt", "vcruntime", "oldnames", "delayimp", "legacy_stdio_definitions", "concrt"];
const local = new Map();

async function digest(bytes) {
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, "0")).join("");
}

/*//////////////////////////////////////////////////////////////////////*/

function promptfiles(signal, progress) {
  const panel = document.querySelector(".msvc");
  panel.innerHTML = `
    <p>download both Microsoft C++ packages and drop the .vsix files here. no installation needed.</p>
    <div class="actions downloads"></div>
    <div class="actions">
      <input class="packages" type="file" accept=".vsix" multiple hidden>
      <button type="button" class="gdbutton importpackages">select packages</button>
      <button type="button" class="gdbutton cancelpackages">cancel</button>
    </div>
    <p class="packageinfo" role="status"></p>`;
  const downloads = panel.querySelector(".downloads");
  const picker = panel.querySelector(".packages");
  const status = panel.querySelector(".packageinfo");
  const select = panel.querySelector(".importpackages");
  const cancel = panel.querySelector(".cancelpackages");
  for (const {title, file, group, hash} of packages) {
    if (local.has(hash)) continue;
    const link = document.createElement("a");
    link.textContent = title;
    link.href = `https://download.visualstudio.microsoft.com/download/pr/${group}/${hash}/Microsoft.VC.14.44.17.14.CRT.${file}.base.vsix`;
    link.rel = "noreferrer";
    link.target = "_blank";
    downloads.append(link);
  }

  panel.hidden = false;
  progress("waiting for Microsoft C++ packages");
  const events = new AbortController();
  const options = {signal: events.signal};
  return new Promise((resolve, reject) => {
    async function read(files) {
      if (select.disabled) return;
      select.disabled = true;
      try {
        for (const file of files) {
          if (events.signal.aborted) return;
          status.textContent = "checking " + file.name;
          if (file.size > 32 * 1024 * 1024) throw new Error("choose the .vsix files linked above.");
          const bytes = await file.arrayBuffer();
          const hash = await digest(bytes);
          if (!packages.some(item => item.hash === hash)) throw new Error("choose the .vsix files linked above.");
          if (events.signal.aborted) return;
          local.set(hash, bytes);
          await cache(hash, bytes).catch(() => {});
          const next = packages.find(item => !local.has(item.hash));
          if (!next) return resolve();
          status.textContent = "please add the " + next.title;
        }
      } catch (error) {
        status.textContent = error.message;
      } finally {
        picker.value = "";
        select.disabled = false;
      }
    }
    panel.addEventListener("dragover", event => {
      event.preventDefault();
      event.stopPropagation();
    }, options);
    panel.addEventListener("drop", event => {
      event.preventDefault();
      event.stopPropagation();
      void read(Array.from(event.dataTransfer.files));
    }, options);
    select.onclick = () => picker.click();
    picker.onchange = () => read(Array.from(picker.files));
    cancel.onclick = () => reject(new Error("Microsoft C++ setup cancelled."));
    signal.addEventListener("abort", () => reject(signal.reason), options);
  }).finally(() => {
    events.abort();
    panel.hidden = true;
    panel.replaceChildren();
  });
}

/*//////////////////////////////////////////////////////////////////////*/

let pending;

async function load(signal, progress) {
  await Promise.all(packages.map(async ({hash}) => {
    if (local.has(hash)) return;
    const bytes = await cache(hash).catch(() => null);
    if (bytes instanceof ArrayBuffer && await digest(bytes) === hash) local.set(hash, bytes);
  }));
  signal.throwIfAborted();
  if (local.size !== packages.length) await promptfiles(signal, progress);
  signal.throwIfAborted();
  progress("unpacking Microsoft C++ headers and libraries");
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

export function msvc(signal, progress) {
  signal.throwIfAborted();
  if (pending && !pending.signal.aborted) return pending.promise;
  const promise = load(signal, progress);
  pending = {signal, promise};
  promise.catch(() => {
    if (pending?.promise === promise) pending = null;
  });
  return promise;
}
