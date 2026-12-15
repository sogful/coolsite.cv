import {downloadtools, toolsize} from "./compiler.js";
import {meter} from "./progress.js";

const decoder = new TextDecoder();
const flags = [
  "-cc1", "-triple", "x86_64-pc-windows-msvc19.44.35207", "-std=c++23", "-fms-extensions",
  "-fms-compatibility", "-fms-compatibility-version=19.44", "-fdelayed-template-parsing",
  "-fexceptions", "-fcxx-exceptions", "-fms-volatile", "-fno-use-cxa-atexit",
  "-fno-autolink", "-fno-validate-pch", "-ferror-limit", "8", "-w", "-O1",
  "-D_MT", "-D_DLL", "-DWIN32", "-D_WINDOWS", "-DNOMINMAX", "-DNDEBUG",
  "-D_HAS_ITERATOR_DEBUGGING=0", "-D_ALLOW_COMPILER_AND_STL_VERSION_MISMATCH",
  "-DARC_FEATURE_TIME=1", "-DMAT_JSON_DYNAMIC=1", "-DGEODE_COMP_GD_VERSION=22091",
  "-DGEODE_GD_VERSION=2.2091", '-DGEODE_GD_VERSION_STRING="2.2091"',
  ...["i0", "i0/Geode/cocos/include", "i0/Geode/cocos/extensions", "i0/Geode/fmod",
    "i4", "i5", "i6", "i7", "i8", "i9", "i10", "i11", "i12", "clang", "vc", "ucrt", "shared", "um", "winrt"
  ].map(name => "-I/" + name)
];

export async function unpack(url, signal, update, size) {
  const response = await fetch(url, {signal});
  if (!response.ok) throw new Error("could not download " + url);
  let received = 0;
  const stream = response.body.pipeThrough(new TransformStream({
    transform(chunk, controller) {
      received += chunk.length;
      update?.(url.href, Math.min(received, size));
      controller.enqueue(chunk);
    }
  }));
  const data = await new Response(stream).arrayBuffer();
  update?.(url.href, size);
  const magic = new DataView(data).getUint16(0);
  const bytes = magic === 0x1f8b
    ? await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer()
    : data;
  const view = new DataView(bytes);
  const files = new Map();
  let offset = 0;
  while (offset < bytes.byteLength) {
    const size = view.getUint32(offset, true);
    const length = view.getUint32(offset + 4, true);
    offset += 8;
    const name = decoder.decode(new Uint8Array(bytes, offset, size));
    offset += size;
    files.set(name, new Uint8Array(bytes, offset, length));
    offset += length;
  }
  return files;
}

/*//////////////////////////////////////////////////////////////////////*/

const tools = new Map();

async function invoke(program, args, files, output, signal) {
  const tool = program === "clang" ? "clang" : "lld";
  const [script, binary] = tools.get(tool);
  const worker = new Worker(new URL("./nativeworker.js", import.meta.url));
  const scoped = AbortSignal.any([signal, AbortSignal.timeout(300000)]);
  try {
    scoped.throwIfAborted();
    return await new Promise((resolve, reject) => {
      scoped.onabort = () => reject(scoped.reason);
      worker.onerror = event => reject(new Error(event.message || program + " stopped."));
      worker.onmessage = ({data}) => {
        if (data.error) reject(new Error(data.error));
        else resolve(data);
      };
      worker.postMessage({script, binary, program, args, files, output});
    });
  } finally {
    scoped.onabort = null;
    worker.terminate();
  }
}

export async function precompile(headers, signal) {
  const output = "common.pch";
  const args = [...flags, "-emit-pch", "-x", "c++-header", "/common.hpp", "-o", "/" + output];
  return (await invoke("clang", args, headers, output, signal)).output;
}

/*//////////////////////////////////////////////////////////////////////*/

let cached;

async function setup(signal, progress) {
  const {msvc, runtimesize} = await import("./msvc.js");
  const {windows, windowssize} = await import("./windows.js");
  const sdksize = 3324433;
  const libsize = 6765330;
  const update = meter(progress, runtimesize + windowssize + sdksize + libsize + toolsize);
  const runtime = await msvc(signal, progress, update);
  const controller = new AbortController();
  const scoped = AbortSignal.any([signal, controller.signal]);
  const [system, headers, libraries, programs] = await Promise.all([
    windows(scoped, progress, update),
    unpack(new URL("../../runtime/sdk.gz", import.meta.url), scoped, update, sdksize),
    unpack(new URL("../../runtime/libs.gz", import.meta.url), scoped, update, libsize),
    downloadtools(scoped, update)
  ]).catch(error => {
    controller.abort();
    throw error;
  });

  const step = current => progress("preparing converter", current, 5, "steps");
  step(0);
  for (const [index, program] of ["clang", "lld"].entries()) {
    signal.throwIfAborted();
    const [script, bytes] = programs[index];
    tools.set(program, [script, await WebAssembly.compile(bytes)]);
    programs[index] = null;
    step(index + 1);
  }
  for (const sdk of [system, runtime]) {
    for (const [path, bytes] of sdk.headers) headers.set(path, bytes);
    for (const [path, bytes] of sdk.libraries) libraries.set(path, bytes);
  }
  step(3);
  const {cache} = await import("./packagecache.js");
  const key = "pch-18.1.8-geode6-22091-1";
  let pch = await cache(key).catch(() => null);
  step(4);
  if (!(pch instanceof Uint8Array) || decoder.decode(pch.subarray(0, 4)) !== "CPCH") {
    pch = await precompile(headers, signal);
    await cache(key, pch).catch(() => {});
  }
  headers.set("common.pch", pch);
  step(5);
  return {headers, libraries};
}

export async function nativebuild(project, api, sources, signal, progress) {
  if (!cached) cached = await setup(signal, progress);
  const headers = new Map(cached.headers);
  const libraries = new Map(cached.libraries);
  for (const [name, value] of project) headers.set("project/" + name, value);
  for (const [name, value] of api.headers) headers.set("deps/" + name, value);
  for (const [name, value] of api.libraries) libraries.set("lib/" + name, value);

  const extra = new Set(["-I/project", "-I/project/src", "-I/project/include", "-I/project/src/include", "-I/deps"]);
  for (const name of api.headers.keys()) extra.add("-I/deps/" + name.split("/")[0] + "/include");
  for (const [index, source] of sources.entries()) {
    const output = "out/" + index + ".obj";
    progress("converting mod", index, sources.length + 1, "steps");
    const args = [...flags, ...extra, "-include-pch", "/common.pch", "-include", "/project/build.hpp",
      "-emit-obj", "-x", "c++", "/project/" + source, "-o", "/" + output];
    const object = await invoke("clang", args, headers, output, signal);
    libraries.set(output, object.output);
  }

  progress("converting mod", sources.length, sources.length + 1, "steps");
  const output = "out/" + api.manifest.id + ".dll";
  const args = ["/dll", "/machine:x64", "/incremental:no", "/opt:ref", "/opt:icf", "/libpath:lib",
    "/out:" + output, "/implib:out/mod.lib", ...libraries.keys()];
  const result = await invoke("lld-link", args, libraries, output, signal);
  progress("converting mod", sources.length + 1, sources.length + 1, "steps");
  return result;
}
