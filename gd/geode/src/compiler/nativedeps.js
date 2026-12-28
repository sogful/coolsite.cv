import {modid, version} from "../packages/archive.js";
import {releases} from "../packages/builds.js";

const decoder = new TextDecoder();
const apipath = new URL("../../runtime/deps/apis.zip", import.meta.url);
const documents = /^(?:about\.md|support\.md|changelog\.md|logo\.png|license(?:\.txt|\.md)?)$/i;
const header = /\.(?:h|hh|hpp|hxx|inc|inl|ipp|tpp)$/i;
const executable = /\.(?:dll|exe|lib|dylib|so|bat|cmd|com|ps1|scr|msi|sys|vbs|lnk)$/i;
const standard = new Set(["files", "sprites", "spritesheets", "fonts"]);
const maxpixels = 16384 * 1024;

function safe(path) {
  return !/[\\:*?"<>|\x00-\x1f]/.test(path) && path.split("/").every(part =>
    part && !part.startsWith(".") && !/[. ]$/.test(part) && !/^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(part));
}

async function loadapis(signal, url = apipath) {
  const response = await fetch(url, {signal, credentials: "omit"});
  if (!response.ok) throw new Error("could not load the native API headers.");
  const zip = await JSZip.loadAsync(await response.arrayBuffer(), {checkCRC32: true});
  const index = JSON.parse(await zip.file("apis.json").async("string"));
  return {zip, index};
}

function rules(dependencies) {
  if (!dependencies) return {};
  if (!Array.isArray(dependencies)) return {...dependencies};
  return Object.fromEntries(dependencies.map(({id, ...options}) => [id, options]));
}

function windows(row) {
  return row.status === "accepted" && ["2.2091", "*"].includes(row.gd?.win) &&
    /^v?6\.[01]\./.test(row.geode) && version.test(row.version);
}

async function dependencies(manifest, signal, progress, cue, jasmine) {
  const headers = new Map();
  const libraries = new Map();
  const local = [];
  const deps = rules(manifest.dependencies);
  const ids = Object.keys(deps);
  if (!ids.length && !cue && !jasmine) return {headers, libraries, local};
  if (ids.length > 64) throw new Error("this project has more than 64 dependencies.");
  const {zip, index} = await loadapis(signal);
  const packages = new Set();
  if (ids.some(id => ["cvolton.level-id-api", "km7dev.server_api", "hiimjustin000.more_icons"].includes(id))) packages.add("services");
  if (ids.includes("raydeeux.pages_api")) packages.add("pages");
  if (ids.includes("sabe.persistenceapi")) packages.add("persistence");
  for (const name of packages) {
    const services = await loadapis(signal, new URL(name + ".zip", apipath));
    Object.assign(index, services.index);
    for (const [path, entry] of Object.entries(services.zip.files)) {
      if (!entry.dir && path !== "apis.json") zip.files[path] = entry;
    }
  }
  if (cue) {
    headers.set("cue/PlayerIcon.hpp", await zip.file("cue/PlayerIcon.hpp").async("uint8array"));
    headers.set("cue/LICENSE.txt", await zip.file("cue/LICENSE.txt").async("uint8array"));
  }
  if (jasmine) {
    for (const path of ["jasmine/setting.hpp", "jasmine/hook.hpp", "jasmine/web.hpp"]) {
      headers.set(path, await zip.file(path).async("uint8array"));
    }
  }
  for (const id of ids) {
    signal.throwIfAborted();
    if (!modid.test(id) || !safe(id) || id.length > 128) throw new Error("invalid Geode dependency id.");
    const rule = deps[id];
    if (rule?.platforms && !rule.platforms.includes("win")) {
      delete deps[id];
      continue;
    }
    if (rule?.importance !== undefined) {
      const {importance, ...options} = rule;
      options.required ??= !["suggested", "recommended"].includes(importance);
      deps[id] = options;
    }
    progress("checking " + id);
    const api = index[id] ?? (id === "alk.better-touch-prio" ? {local: true, version: "1.0.21"} : null);
    if (api?.local) local.push(id);
    const build = api ?? (await releases(id, signal)).find(windows);
    if (!build) {
      if (deps[id]?.required === false) continue;
      throw new Error("no compatible Windows dependency for " + id + ".");
    }
    const constraint = ">=v" + build.version.replace(/^v/i, "");
    deps[id] = typeof rule === "string" ? constraint : {...deps[id], version: constraint};
    if (!api) continue;
    for (const [path, entry] of Object.entries(zip.files)) {
      if (!path.startsWith(id + "/") || entry.dir || !safe(path)) continue;
      if (path === id + "/" + id + ".lib") libraries.set(id + ".lib", await entry.async("uint8array"));
      else if (header.test(path)) headers.set(path, await entry.async("uint8array"));
    }
  }
  manifest.dependencies = deps;
  return {headers, libraries, local};
}

/*//////////////////////////////////////////////////////////////////////*/

function wildcard(pattern, value) {
  let at = 0;
  let input = 0;
  let star = -1;
  let start = 0;
  while (input < value.length) {
    if (pattern[at] === "*") {
      star = at++;
      start = input;
    } else if (pattern[at] === "?" || pattern[at] === value[input]) {
      at++;
      input++;
    } else if (star >= 0) {
      at = star + 1;
      input = ++start;
    } else return false;
  }
  while (pattern[at] === "*") at++;
  return at === pattern.length;
}

function matches(pattern, path) {
  if (typeof pattern !== "string" || pattern.length > 512) throw new Error("invalid Geode resource pattern.");
  const parts = pattern.replace(/^\.\//, "").split("/");
  const names = path.split("/");
  let positions = new Set([0]);
  for (const part of parts) {
    if (part === "**") {
      for (let i = Math.min(...positions); i <= names.length; i++) positions.add(i);
      continue;
    }
    const next = new Set();
    for (const i of positions) {
      if (i < names.length && wildcard(part.toLowerCase(), names[i].toLowerCase())) next.add(i + 1);
    }
    if (!next.size) return false;
    positions = next;
  }
  return positions.has(names.length);
}

async function sprites(output, prefix, name, bytes) {
  if (!/\.png$/i.test(name)) throw new Error("only PNG sprites are supported.");
  if (bytes.length < 24) throw new Error("invalid sprite " + name + ".");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = view.getUint32(16);
  const height = view.getUint32(20);
  if (width * height > maxpixels && width <= 8192 && height <= 8192 && view.getUint32(0) === 0x89504e47) {
    return (await import("./large.js")).largesprite(output, prefix, name, bytes, width, height);
  }
  if (view.getUint32(0) !== 0x89504e47 || !width || !height || width * height > maxpixels) {
    throw new Error("invalid or oversized sprite " + name + ".");
  }
  const image = await createImageBitmap(new Blob([bytes], {type: "image/png"}));
  try {
    for (const [suffix, divisor] of [["-uhd", 1], ["-hd", 2], ["", 4]]) {
      const key = prefix + name.slice(0, -4) + suffix + ".png";
      if (output.has(key)) throw new Error("duplicate sprite " + key + ".");
      if (divisor === 1) {
        output.set(key, bytes);
        continue;
      }
      const canvas = new OffscreenCanvas(Math.max(1, Math.floor(width / divisor)), Math.max(1, Math.floor(height / divisor)));
      const context = canvas.getContext("2d");
      context.imageSmoothingQuality = "high";
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      const blob = await canvas.convertToBlob({type: "image/png"});
      output.set(key, new Uint8Array(await blob.arrayBuffer()));
    }
  } finally {
    image.close();
  }
}

async function collect(files, manifest, signal) {
  const output = new Map();
  const assets = manifest.resources ?? {};
  const prefix = "resources/" + manifest.id + "/";
  if (Object.keys(assets).some(key => !standard.has(key)) ||
      Object.keys(assets.fonts ?? {}).length) {
    throw new Error("this project needs a native resource packer for fonts or custom assets.");
  }
  for (const [path, bytes] of files) {
    signal.throwIfAborted();
    if (!safe(path)) continue;
    if (documents.test(path)) output.set(path.toLowerCase(), bytes);
    if (header.test(path) && manifest.api?.include?.some(pattern => matches(pattern, path))) output.set(path, bytes);
    const name = path.split("/").at(-1);
    if (assets.files?.some(pattern => matches(pattern, path))) {
      if (executable.test(name)) throw new Error("cannot bundle executable resource " + name + ".");
      if (output.has(prefix + name)) throw new Error("duplicate resource " + name + ".");
      output.set(prefix + name, bytes);
    }
    if (assets.sprites?.some(pattern => matches(pattern, path))) await sprites(output, prefix, name, bytes);
  }
  if ((assets.files?.length || assets.sprites?.length) && ![...output.keys()].some(key => key.startsWith(prefix))) {
    throw new Error("no files match the resource paths in mod.json.");
  }
  if (Object.keys(assets.spritesheets ?? {}).length) {
    const {sheets} = await import("./sheets.js");
    await sheets(output, files, manifest, signal, safe, matches);
  }
  return output;
}

/*//////////////////////////////////////////////////////////////////////*/

export async function prepare(files, signal, progress = () => {}) {
  const manifest = JSON.parse(decoder.decode(files.get("mod.json")));
  if (!modid.test(manifest.id) || !safe(manifest.id) || !version.test(manifest.version)) {
    throw new Error("invalid mod id or version.");
  }
  manifest.gd = {win: "2.2091"};
  manifest.geode = "6.1.0";
  if (manifest.incompatibilities) {
    const conflicts = rules(manifest.incompatibilities);
    for (const [id, rule] of Object.entries(conflicts)) {
      if (rule?.importance === undefined) continue;
      const {importance, ...options} = rule;
      options.breaking ??= importance !== "conflicting";
      conflicts[id] = options;
    }
    manifest.incompatibilities = conflicts;
  }
  if (manifest.id === "sabe.platformersaves" && manifest.dependencies?.["geode.custom-keybinds"]) {
    delete manifest.dependencies["geode.custom-keybinds"];
    manifest.settings ??= {};
    manifest.settings["save-game"] = {name: "Save game", type: "keybind", category: "universal", default: ["K"]};
  }
  const script = decoder.decode(files.get("CMakeLists.txt"));
  const cue = script.includes("dankmeme01/cue");
  const jasmine = script.includes("hiimjasmine00/jasmine-tools");
  const {headers, libraries, local} = await dependencies(manifest, signal, progress, cue, jasmine);
  progress("packing resources");
  const resources = await collect(files, manifest, signal);
  if (/\bnlohmann\/json\b/.test(script)) {
    const {include} = await import("./thirdparty.js");
    await include("nlohmann", headers, resources, signal);
  }
  if (script.includes("prevter/AdvancedLabel#0c702d6")) {
    const {pinned} = await import("./thirdparty.js");
    const base = "https://raw.githubusercontent.com/prevter/AdvancedLabel/0c702d62d1da361638f5d1042c8289749b214c3c/";
    const label = "211d9d7ef81ed4c31e867794ec8642b6bb7ba9163c77a5558ca132e40337ff10";
    const source = "38b8c16ca654c9a0aed6d1e32819c6fa8479a88fd264797826312f4af1ddec51";
    headers.set("AdvancedLabel.hpp", await pinned(base + "include/AdvancedLabel.hpp", label, "AdvancedLabel", signal));
    const code = await pinned(base + "src/AdvancedLabel.cpp", source, "AdvancedLabel", signal);
    const updated = decoder.decode(code).replaceAll("geode::utils::StringBuffer ", "geode::utils::StringBuffer<> ");
    headers.set("AdvancedLabel.cpp", new TextEncoder().encode(updated));
  }
  if (cue) {
    resources.set("licenses/cue.txt", headers.get("cue/LICENSE.txt"));
    headers.delete("cue/LICENSE.txt");
  }
  return {manifest, headers, libraries, resources, local};
}
