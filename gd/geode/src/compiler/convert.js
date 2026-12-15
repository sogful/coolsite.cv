import {checkhooks} from "./hooks.js";

const decoder = new TextDecoder();
const targets = new Map([
  ["PlayLayer", ["init", "showNewBest"]],
  ["EndLevelLayer", ["customSetup"]]
]);

function sources(files) {
  const seen = new Set();
  function expand(path) {
    if (seen.has(path)) return "";
    seen.add(path);
    const code = decoder.decode(files.get(path));
    return code.replace(/^\s*#\s*include\s*[<"]([^">]+)[">].*$/gm, (_, name) => {
      if (/^(Geode\/(?:Geode|modify\/(?:PlayLayer|EndLevelLayer|MoreOptionsLayer))\.hpp|algorithm|string_view)$/.test(name)) return "";
      const relative = new URL(name, "https://local/" + path).pathname.slice(1);
      const header = [relative, name, "include/" + name, "src/" + name].find(key => files.has(key));
      if (!header) throw new Error("the browser bindings lack " + name);
      return expand(header);
    });
  }

  const paths = [...files.keys()].filter(path => /^(?:src\/.*|[^/]+)\.(?:cc|cpp|cxx)$/i.test(path)).sort();
  if (!paths.length) throw new Error("no C++ files found in the project root or src folder.");
  return paths.map(expand).join("\n");
}

/*//////////////////////////////////////////////////////////////////////*/

export function translate(files, bindings) {
  let code = sources(files);
  checkhooks(code);
  const classes = new Map();
  const methods = new Set();
  if (/\$(?:execute|on_mod|hook|register)\b/.test(code)) {
    throw new Error("this mod needs a native startup or registration hook.");
  }
  code = code.replace(/\b(?:struct|class)\s+\$modify\s*\(\s*(?:(\w+)\s*,\s*)?(\w+)\s*\)\s*\{/g, (_, name, base) => {
    if (!targets.has(base)) throw new Error("the browser bindings lack hooks for " + base);
    if (classes.has(base)) throw new Error("multiple hooks for the same class need a native build.");
    const type = name || "converted" + base;
    classes.set(base, type);
    return "struct " + type + " : " + base + " {";
  });

  if (!classes.size) throw new Error("no supported Geode hooks found in this project.");
  for (const [base, hooks] of targets) {
    if (!classes.has(base)) continue;
    for (const hook of hooks) {
      if (new RegExp("\\b(?:bool|void)\\s+" + hook + "\\s*\\(").test(code)) methods.add(hook);
    }
  }
  if (!methods.size) throw new Error("this project needs game hooks outside the browser bindings.");
  code = code.replace(/struct\s+Fields\s*\{([^{}]*)\}\s*;/g, "$& Fields storage{}; Fields* m_fields = &storage;");
  code = code.replace(/(bool\s+init\s*\(\s*GJGameLevel\s*\*\s*\w+\s*,\s*bool\s+\w+)\s*,\s*bool\s+(\w+)\s*\)/g, "$1)");
  code = code.replace(/(PlayLayer::init\s*\(\s*\w+\s*,\s*\w+)\s*,\s*\w+\s*\)/g, "$1)");
  const play = classes.get("PlayLayer") || "PlayLayer";
  const end = classes.get("EndLevelLayer") || "EndLevelLayer";
  const dispatch = [
    'extern "C" __attribute__((export_name("dispatch")))',
    "void dispatch(int event, int a, int b, int c, int d, int e, int f) {",
    "    static " + play + " player;",
    "    if (event == 1) {",
    "        player = " + play + "{};",
    "        onkey = nullptr;",
    "    }",
    "    player.refresh();"
  ];
  if (/Fields\s+storage/.test(code)) dispatch.push("    player.m_fields = &player.storage;");
  if (methods.has("init")) dispatch.push("    if (event == 1) player.init(player.m_level, a);");
  if (methods.has("showNewBest")) dispatch.push("    if (event == 2) player.showNewBest(a, b, c, d, e, f);");
  if (methods.has("customSetup")) {
    dispatch.push("    if (event == 3) {", "        " + end + " result{};",
      "        result.m_playLayer = &player;", "        result.customSetup();", "    }");
  }
  dispatch.push("    if (event == 4 && onkey) onkey(a, b);", "}");
  return [bindings, code, dispatch.join("\n")].join("\n");
}

/*//////////////////////////////////////////////////////////////////////*/

async function asset(name, signal) {
  const response = await fetch(new URL("../../runtime/" + name, import.meta.url), {signal});
  if (!response.ok) throw new Error("could not download " + name);
  return response;
}

export async function rebuild(project, mod, signal, progress) {
  const {files} = project;
  const manifest = JSON.parse(decoder.decode(files.get("mod.json")));
  if (manifest.id !== mod.id) throw new Error("the source has a different mod id.");
  const native = async () => {
    const {buildnative} = await import("./native.js");
    return buildnative(project, signal, progress);
  };
  if (manifest.api || manifest["early-load"] || Object.keys(manifest.resources ?? {}).length) return native();
  const bindings = await (await asset("bindings.hpp", signal)).text();
  let source;
  try {
    source = translate(files, bindings);
  } catch {
    return native();
  }
  const {compile} = await import("./compiler.js");
  const wasm = await compile(source, signal, progress);
  const module = await WebAssembly.compile(wasm);
  const imports = WebAssembly.Module.imports(module);
  const missing = imports.filter(entry => entry.module !== "env" || entry.name !== "game");
  if (missing.length) throw new Error("missing runtime functions including " + missing[0].name);
  if (!imports.length || !WebAssembly.Module.exports(module).some(entry => entry.name === "dispatch" && entry.kind === "function")) {
    throw new Error("the compiled module has no usable game hooks.");
  }

  progress("packaging the Windows mod");
  const bridge = await (await asset("bridge.dll", signal)).arrayBuffer();
  const zip = new window.JSZip();
  const output = {...manifest, gd: {win: "2.2091"}, geode: "6.0.0"};
  zip.file("mod.json", JSON.stringify(output, null, 2) + "\n");
  zip.file(output.id + ".dll", bridge);
  zip.file("logic.wasm", wasm);
  for (const [path, data] of files) {
    if (/^(?:logo\.png|about\.md|changelog\.md|license(?:\.\w+)?|copying(?:\.\w+)?)$/i.test(path)) zip.file(path, data);
  }
  zip.file("wasm3-license.txt", await (await asset("wasm3-license.txt", signal)).text());
  zip.file("source/project.txt", project.url + "/tree/" + project.ref + "\n");
  zip.file("source/compiled.cpp", source);
  const blob = await zip.generateAsync({type: "blob", compression: "DEFLATE"});
  signal.throwIfAborted();
  return {blob, version: manifest.version};
}
