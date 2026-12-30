import {meter, readbytes} from "./progress.js";

const tools = new URL("../../../../assets/static/js/geode/", import.meta.url);
const checksums = {
  "clang.js": "HPzve5/Ux0HuayHTxmKcyTRbW0WCZ+u5o7Luej50EGM=",
  "clang.wasm": "ooIqSPLPHfXnxjouWaovbRpym36S39TqUhqwjsAZ0Ps=",
  "lld.js": "TsP9F6fcC/Dh7KJyVnO4hFxukwEWfJYwbJp/T9Ijpm0=",
  "lld.wasm": "1kN9a4A2y+t6HLVLvUBHtRyEq6NQm07ilI9oJoveZkk="
};

const sizes = {"clang.js": 73841, "clang.wasm": 63461223, "lld.js": 71310, "lld.wasm": 41135647};
const packed = {"clang.js": 19922, "clang.wasm": 20722225, "lld.js": 19425, "lld.wasm": 13710707};
export const toolsize = Object.values(packed).reduce((sum, value) => sum + value, 0);

async function download(name, signal, update) {
  const response = await fetch(new URL(name + ".gz", tools), {
    signal,
    cache: "force-cache",
    credentials: "omit",
    referrerPolicy: "no-referrer"
  });
  if (!response.ok) throw new Error(`could not load ${name} (HTTP ${response.status}).`);
  const [probe, body] = response.body.tee();
  const reader = probe.getReader();
  const {value} = await reader.read();
  void reader.cancel();
  const compressed = value?.[0] === 0x1f;
  let received = 0;
  const measured = body.pipeThrough(new TransformStream({
    transform(chunk, controller) {
      received += chunk.length;
      const total = compressed ? packed[name] : sizes[name];
      if (received > total) throw new Error("unexpected converter download size..");
      update(name, compressed ? received : Math.floor(received * packed[name] / total));
      controller.enqueue(chunk);
    }
  }));
  const stream = compressed ? measured.pipeThrough(new DecompressionStream("gzip")) : measured;
  const bytes = await readbytes(new Response(stream), name, sizes[name], () => {});
  if (compressed && received !== packed[name]) throw new Error("incomplete converter download..");
  signal.throwIfAborted();
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  if (btoa(String.fromCharCode(...new Uint8Array(digest))) !== checksums[name]) {
    throw new Error("converter download failed verification..");
  }
  return bytes;
}

export function downloadtools(signal, update) {
  const controller = new AbortController();
  const scoped = AbortSignal.any([signal, controller.signal, AbortSignal.timeout(180000)]);
  return Promise.all(["clang", "lld"].map(tool =>
    Promise.all([".js", ".wasm"].map(suffix => download(tool + suffix, scoped, update)))
  )).catch(error => {
    controller.abort();
    throw error;
  });
}

/*//////////////////////////////////////////////////////////////////////*/

async function run(tool, [script, binary], input, signal, progress) {
  const compiling = tool === "clang";
  const timeout = AbortSignal.timeout(180000);
  const scoped = AbortSignal.any([signal, timeout]);
  scoped.throwIfAborted();
  progress("converting mod", compiling ? 0 : 1, 2, "steps");
  const worker = new Worker(new URL("./compilerworker.js", import.meta.url));
  try {
    return await new Promise((resolve, reject) => {
      scoped.onabort = () => reject(scoped.reason);
      worker.onerror = event => reject(new Error(event.message || `${tool} stopped unexpectedly.`));
      worker.onmessage = ({data}) => {
        if (data.error) reject(new Error(data.error));
        else resolve(data.output);
      };
      const transfers = [script, binary];
      if (!compiling) transfers.push(input.buffer);
      worker.postMessage({compiling, script, binary, input}, transfers);
    });
  } finally {
    scoped.onabort = null;
    worker.terminate();
  }
}

export async function compile(source, signal, progress) {
  const [clang, lld] = await downloadtools(signal, meter(progress, toolsize));
  const object = await run("clang", clang, source, signal, progress);
  const output = await run("lld", lld, object, signal, progress);
  progress("converting mod", 2, 2, "steps");
  return output;
}
