function filepath(path) {
  const parts = path.replaceAll("\\", "/").replace(/^\//, "").split("/");
  if (["dev", "proc"].includes(parts[0]) ||
      parts.some(part => !part || part === "." || part === ".." || part === "__proto__" || /[:\x00-\x1f]/.test(part))) {
    throw new Error("invalid compiler path.");
  }
  return "/" + parts.join("/");
}

function mount(files, output) {
  const stacksize = 16 * 1024 * 1024;
  const stack = _emscripten_builtin_memalign(16, stacksize);
  if (!stack) throw new Error("insufficient memory for the compiler stack.");
  stackRestore(stack + stacksize);
  const folders = new Set();
  function prepare(path) {
    const folder = path.slice(0, path.lastIndexOf("/"));
    if (folder && !folders.has(folder)) {
      FS.mkdirTree(folder);
      folders.add(folder);
    }
  }
  prepare(output);
  for (const [name, data] of files) {
    const path = filepath(name);
    if (path === output) throw new Error("the compiler output would overwrite an input.");
    prepare(path);
    FS.writeFile(path, data, {canOwn: true});
    FS.utime(path, 1000, 1000);
  }

  const names = new WeakMap();
  const lookup = FS.lookupNode;
  FS.lookupNode = (parent, name) => {
    if (parent.contents && !Object.hasOwn(parent.contents, name) && FS.isDir(parent.mode)) {
      if (!names.has(parent)) {
        names.set(parent, new Map(Object.keys(parent.contents).map(key => [key.toLowerCase(), key])));
      }
      name = names.get(parent).get(name.toLowerCase()) ?? name;
    }
    return lookup(parent, name);
  };
}

/*//////////////////////////////////////////////////////////////////////*/

self.onmessage = ({data}) => {
  const {script, binary, program, args, files, output} = data;
  let diagnostics = "";
  let done = false;
  function log(line) {
    if (diagnostics.length < 16384) diagnostics += String(line).slice(0, 2048) + "\n";
  }
  function fail(error) {
    if (done) return;
    done = true;
    self.postMessage({error: diagnostics.trim() || error?.message || `${program} failed.`});
  }

  self.onunhandledrejection = event => fail(event.reason);
  self.Module = {
    thisProgram: program,
    wasmBinary: binary instanceof ArrayBuffer ? new Uint8Array(binary) : undefined,
    instantiateWasm: binary instanceof WebAssembly.Module ? (imports, receive) => {
      WebAssembly.instantiate(binary, imports).then(instance => receive(instance, binary)).catch(fail);
      return {};
    } : undefined,
    noInitialRun: true,
    print: log,
    printErr: log,
    onAbort: fail,
    onRuntimeInitialized() {
      try {
        const path = filepath(output);
        mount(files, path);
        const linking = program === "lld-link";
        const implib = linking && args.find(arg => /^\/implib:/i.test(arg));
        const target = implib && filepath(implib.slice(8));
        if (target) FS.mkdirTree(target.slice(0, target.lastIndexOf("/")));
        if (linking) args.push("/threads:1");
        if (callMain(args)) return fail();
        const bytes = FS.readFile(path);
        const library = target && FS.analyzePath(target).exists ? FS.readFile(target) : undefined;
        const transfers = [bytes.buffer];
        if (library) transfers.push(library.buffer);
        self.postMessage({output: bytes, library}, transfers);
        done = true;
      } catch (error) {
        fail(error);
      }
    }
  };

  const url = URL.createObjectURL(new Blob([script], {type: "text/javascript"}));
  try {
    importScripts(url);
  } catch (error) {
    fail(error);
  } finally {
    URL.revokeObjectURL(url);
  }
};
