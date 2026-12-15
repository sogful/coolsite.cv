import {prepare} from "./nativedeps.js";
import {definitions, migrate} from "./migrate.js";
import {nativebuild} from "./toolchain.js";

const decoder = new TextDecoder();
const encoder = new TextEncoder();

export async function buildnative(project, signal, progress) {
  const files = new Map(project.files);
  const sources = [];
  const inputs = new Map();
  for (const [path, data] of files) {
    if (!/\.(?:cpp|cc|cxx|h|hpp|hh|hxx|ipp|inl|inc|def|tpp)$/i.test(path)) continue;
    if (/^(?:src\/.*|[^/]+)\.(?:cpp|cc|cxx)$/i.test(path)) sources.push(path);
    const bytes = encoder.encode(migrate(path, decoder.decode(data)));
    inputs.set(path, bytes);
    files.set(path, bytes);
  }
  if (!sources.length) throw new Error("no C++ source in the project root or src folder.");
  const api = await prepare(files, signal, progress);
  const {manifest, resources} = api;
  const script = decoder.decode(files.get("CMakeLists.txt"));
  inputs.set("build.hpp", encoder.encode(definitions(script, manifest.id)));
  const {output, library} = await nativebuild(inputs, api, sources.sort(), signal, progress);
  if (output[0] !== 77 || output[1] !== 90) throw new Error("the Windows linker returned an invalid DLL.");
  progress("packaging the native mod");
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
