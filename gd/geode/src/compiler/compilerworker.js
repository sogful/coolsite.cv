const compileargs = [
  "-cc1", "-triple", "wasm32-unknown-unknown", "-emit-obj", "-nostdsysteminc", "-nostdinc++",
  "-std=c++20", "-fno-rtti", "-fno-threadsafe-statics", "-ffreestanding", "-fno-builtin", "-O2",
  "-target-feature", "-bulk-memory", "-target-feature", "-multivalue", "-target-feature", "-simd128",
  "-target-feature", "-sign-ext", "-target-feature", "-nontrapping-fptoint",
  "-x", "c++", "/mod.cpp", "-o", "/mod.o"
];
const linkargs = ["--threads=1", "--no-entry", "--allow-undefined", "--strip-all", "/mod.o", "-o", "/mod.wasm"];

/*//////////////////////////////////////////////////////////////////////*/

self.onmessage = ({data}) => {
  const {compiling, script, binary, input} = data;
  const program = compiling ? "clang" : "wasm-ld";
  const inputpath = compiling ? "/mod.cpp" : "/mod.o";
  const outputpath = compiling ? "/mod.o" : "/mod.wasm";
  let diagnostics = "";
  function log(line) {
    if (diagnostics.length < 8192) diagnostics += line.slice(0, 1024) + "\n";
  }
  function fail(error) {
    self.postMessage({error: diagnostics.trim() || error?.message || `${program} failed.`});
  }

  self.onunhandledrejection = event => fail(event.reason);
  self.Module = {
    thisProgram: program,
    wasmBinary: new Uint8Array(binary),
    noInitialRun: true,
    print: log,
    printErr: log,
    onAbort: fail,
    onRuntimeInitialized() {
      try {
        FS.writeFile(inputpath, input);
        const result = callMain(compiling ? compileargs : linkargs);
        if (result) return fail();
        const output = FS.readFile(outputpath);
        self.postMessage({output}, [output.buffer]);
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
