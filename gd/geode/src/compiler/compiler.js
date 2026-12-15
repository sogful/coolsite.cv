const tools = "https://raw.githubusercontent.com/nwdxlgzs/clang-18.wasm/46506aeb4c6d2afe206fc54738938a754c542055/";
const checksums = {
  "clang.js": "HPzve5/Ux0HuayHTxmKcyTRbW0WCZ+u5o7Luej50EGM=",
  "clang.wasm": "ooIqSPLPHfXnxjouWaovbRpym36S39TqUhqwjsAZ0Ps=",
  "lld.js": "TsP9F6fcC/Dh7KJyVnO4hFxukwEWfJYwbJp/T9Ijpm0=",
  "lld.wasm": "1kN9a4A2y+t6HLVLvUBHtRyEq6NQm07ilI9oJoveZkk="
};

export async function download(name, signal) {
  const response = await fetch(tools + name, {
    signal,
    integrity: "sha256-" + checksums[name],
    cache: "force-cache",
    credentials: "omit",
    referrerPolicy: "no-referrer"
  });
  if (!response.ok) throw new Error(`could not load ${name} (HTTP ${response.status}).`);
  return response.arrayBuffer();
}

/*//////////////////////////////////////////////////////////////////////*/

async function run(tool, input, signal, progress) {
  const compiling = tool === "clang";
  progress(compiling ? "loading the C++ compiler (99.9mb with linker on first use)" : "loading the linker");
  const timeout = AbortSignal.timeout(180000);
  const scoped = AbortSignal.any([signal, timeout]);
  const [script, binary] = await Promise.all([
    download(tool + ".js", scoped),
    download(tool + ".wasm", scoped)
  ]);
  scoped.throwIfAborted();
  progress(compiling ? "compiling C++" : "linking the mod");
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
  const object = await run("clang", source, signal, progress);
  return run("lld", object, signal, progress);
}
