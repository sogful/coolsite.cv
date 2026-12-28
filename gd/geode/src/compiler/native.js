import {preparerotation} from "./rotation.js";
import {preparegauntlets} from "./gauntlets.js";
import {preparevendor} from "./thirdparty.js";
import {groupunits, preparelarge} from "./large.js";
import {xdsettings} from "./xd.js";
import {preparethumb} from "./thumb.js";
import {prepare} from "./nativedeps.js";
import {definitions, migrate} from "./migrate.js";
import {nativebuild} from "./toolchain.js";

const decoder = new TextDecoder();
const encoder = new TextEncoder();

function units(script, sources, files) {
  const target = script.match(/add_library\s*\(\s*\$\{PROJECT_NAME\}\s+SHARED\s+([^()]+)\)/i);
  if (!target) return sources;
  const paths = target[1].replace(/#[^\n]*/g, "").trim().split(/\s+/).map(path => path.replace(/^"([^"]+)"$/, "$1"));
  if (!paths.every(path => sources.includes(path))) return sources;
  if (script.includes("project(FreeGames ") && paths.includes("src/World/ownWorldSelectLayer.cpp")) return paths;
  const included = new Set();
  const pending = new Set(paths);
  for (const path of pending) {
    const folder = path.slice(0, path.lastIndexOf("/") + 1);
    for (const match of decoder.decode(files.get(path)).matchAll(/^\s*#include\s*"([^"]+\.(?:cpp|cc|cxx))"/gm)) {
      const source = folder + match[1];
      if (sources.includes(source)) {
        pending.add(source);
        included.add(source);
      }
    }
  }
  return sources.filter(path => paths.includes(path) || !included.has(path));
}

/*//////////////////////////////////////////////////////////////////////*/

export async function buildnative(project, signal, progress) {
  const files = new Map(project.files);
  const original = JSON.parse(decoder.decode(files.get("mod.json")));
  const script = decoder.decode(files.get("CMakeLists.txt"));
  if (original.id === "prevter.openhack" && original.gd?.win === "2.204" && script.includes("/Win32/glew32.lib")) {
    throw new Error("this OpenHack release needs a manual port from 32-bit GD 2.204..");
  }
  const xd = original.id === "zilko.xdbot" && original.version === "2.4.0" &&
    original.gd?.win === "2.2081" && files.has("src/main.cpp") && script.includes("src/main.cpp");
  if (xd) xdsettings(files, original);
  const vendor = await preparerotation(files, signal, original.id) ?? await preparevendor(files, signal, original.id);
  const notices = await preparelarge(files, signal, original.id);
  await preparegauntlets(files, signal, original.id);
  const license = await preparethumb(files, signal);
  const sources = [];
  const inputs = new Map();
  for (const [path, data] of files) {
    if (xd && !path.includes("/")) continue;
    if (!/\.(?:cpp|cc|cxx|h|hpp|hh|hxx|ipp|inl|inc|def|tpp)$/i.test(path)) continue;
    if (/^(?:src\/.*|[^/]+)\.(?:cpp|cc|cxx)$/i.test(path)) sources.push(path);
    const bytes = encoder.encode(migrate(path, decoder.decode(data), xd, original.id));
    inputs.set(path, bytes);
    files.set(path, bytes);
  }
  if (!sources.length) throw new Error("no C++ source in the project root or src folder.");
  const api = await prepare(files, signal, progress);
  const {manifest, resources} = api;
  if (vendor) {
    for (const group of ["headers", "libraries", "resources"]) {
      for (const [path, data] of vendor[group]) {
        if (api[group].has(path)) throw new Error("duplicate project file " + path);
        api[group].set(path, data);
      }
    }
  }
  for (const [path, data] of notices ?? []) resources.set(path, data);
  if (license) resources.set("licenses/argon.txt", license);
  inputs.set("build.hpp", encoder.encode(definitions(script, manifest.id, inputs)));
  const selected = groupunits(inputs, units(script, sources, files).sort(), original.id, original.version);
  const {output, library} = await nativebuild(inputs, api, selected, signal, progress);
  if (output[0] !== 77 || output[1] !== 90) throw new Error("the Windows linker returned an invalid DLL.");
  progress("packing mod");
  const zip = new JSZip();
  zip.file("mod.json", JSON.stringify(manifest, null, 2) + "\n");
  zip.file(manifest.id + ".dll", output);
  if (manifest.api && library) zip.file(manifest.id + ".lib", library);
  for (const [name, data] of resources) zip.file(name, data);
  zip.file("source/project.txt", project.url + "/tree/" + project.ref + "\n");
  const blob = await zip.generateAsync({type: "blob", compression: "DEFLATE"});
  signal.throwIfAborted();
  return {blob, version: manifest.version, native: true, dependencies: api.local};
}
