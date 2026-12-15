import {xdsettings} from "./xd.js";
import {preparethumb} from "./thumb.js";
import {prepare} from "./nativedeps.js";
import {definitions, migrate} from "./migrate.js";
import {nativebuild} from "./toolchain.js";

const decoder = new TextDecoder();
const encoder = new TextEncoder();

export async function buildnative(project, signal, progress) {
  const files = new Map(project.files);
  const original = JSON.parse(decoder.decode(files.get("mod.json")));
  const script = decoder.decode(files.get("CMakeLists.txt"));
  const xd = original.id === "zilko.xdbot" && original.version === "2.4.0" &&
    original.gd?.win === "2.2081" && files.has("src/main.cpp") && script.includes("src/main.cpp");
  if (xd) xdsettings(files, original);
  const license = await preparethumb(files, signal);
  const sources = [];
  const inputs = new Map();
  for (const [path, data] of files) {
    if (xd && !path.includes("/")) continue;
    if (!/\.(?:cpp|cc|cxx|h|hpp|hh|hxx|ipp|inl|inc|def|tpp)$/i.test(path)) continue;
    if (/^(?:src\/.*|[^/]+)\.(?:cpp|cc|cxx)$/i.test(path)) sources.push(path);
    const bytes = encoder.encode(migrate(path, decoder.decode(data), xd));
    inputs.set(path, bytes);
    files.set(path, bytes);
  }
  if (!sources.length) throw new Error("no C++ source in the project root or src folder.");
  const api = await prepare(files, signal, progress);
  const {manifest, resources} = api;
  if (license) resources.set("licenses/argon.txt", license);
  inputs.set("build.hpp", encoder.encode(definitions(script, manifest.id)));
  const {output, library} = await nativebuild(inputs, api, sources.sort(), signal, progress);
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
