const decoder = new TextDecoder();
const encoder = new TextEncoder();

export async function pinned(url, expected, name, signal) {
  const response = await fetch(url, {signal, credentials: "omit"});
  if (!response.ok) throw new Error("couldn't download " + name + "..");
  const data = new Uint8Array(await response.arrayBuffer());
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", data));
  const hash = Array.from(digest, byte => byte.toString(16).padStart(2, "0")).join("");
  if (hash !== expected) throw new Error(name + " didn't match the expected version..");
  return data;
}

export async function include(name, headers, resources, signal) {
  const url = new URL("../../runtime/deps/" + name + ".zip", import.meta.url);
  const response = await fetch(url, {signal});
  if (!response.ok) throw new Error("couldn't load " + name + "..");
  const zip = await JSZip.loadAsync(await response.arrayBuffer(), {checkCRC32: true});
  for (const [path, entry] of Object.entries(zip.files)) {
    signal.throwIfAborted();
    if (entry.dir) continue;
    const bytes = await entry.async("uint8array");
    if (path === "LICENSE") resources.set("licenses/" + name + ".txt", bytes);
    else headers.set(path, bytes);
  }
}

/*//////////////////////////////////////////////////////////////////////*/

const replayheaders = {
  "gdr.hpp": "be3c64141d2840ef79e5cbce094f84aa4cec06f368752f89993637b88c50fe36",
  "binarystream.hpp": "f33d2d6a5868384801e92def75e8e968b9baaa1152c551644a5823f030baffdb",
  "physics_extension.hpp": "85b7dccb600d03ae1cbcf6f21a07fbc0941f09cee600432b8c0bdfdc8ddd5141"
};

async function replay(headers, signal) {
  const base = "https://raw.githubusercontent.com/maxnut/GDReplayFormat/a55d2bf7db6302499d5c26e7e228eefd6a8636dd/include/gdr/";
  await Promise.all(Object.entries(replayheaders).map(async ([file, expected]) => {
    headers.set("gdr/" + file, await pinned(base + file, expected, "GDReplayFormat", signal));
  }));
}

/*//////////////////////////////////////////////////////////////////////*/

async function ffmpeg(libraries, resources, signal) {
  const name = "libffmpeg-lite.lgpl2.native";
  const url = "https://api.nuget.org/v3-flatcontainer/" + name + "/7.1.5/" + name + ".7.1.5.nupkg";
  const expected = "00085fdf8de7ed71706a7973e17e1cf6b1db1be63da44c83dbcf72e3db0da410";
  const data = await pinned(url, expected, "FFmpeg", signal);
  const zip = await JSZip.loadAsync(data);
  const modules = ["avcodec-61", "avfilter-10", "avformat-61", "avutil-59", "swresample-5", "swscale-8"];
  for (const module of modules) {
    signal.throwIfAborted();
    const file = module.split("-")[0] + ".lib";
    libraries.set(file, await zip.file("build/native/lib/x64/" + file).async("uint8array"));
  }
  for (const module of [...modules, "libwinpthread-1"]) {
    signal.throwIfAborted();
    const file = module + ".dll";
    resources.set("binaries/win/" + file, await zip.file("build/native/bin/x64/" + file).async("uint8array"));
  }
  const notices = await fetch(new URL("../../runtime/deps/ffmpeg.txt", import.meta.url), {signal});
  if (!notices.ok) throw new Error("couldn't load the FFmpeg license..");
  resources.set("licenses/ffmpeg.txt", new Uint8Array(await notices.arrayBuffer()));
}

/*//////////////////////////////////////////////////////////////////////*/

function simulator(files, headers) {
  const sources = [];
  for (const [path, data] of files) {
    if (path.startsWith("gd-sim/include/") && path.endsWith(".hpp")) {
      headers.set(path.slice("gd-sim/include/".length), data);
    } else if (path.startsWith("gd-sim/src/") && path.endsWith(".cpp")) {
      if (!/^[\w./-]+$/.test(path)) throw new Error("invalid gd-sim source path..");
      sources.push(path);
    }
  }
  if (!sources.length) throw new Error("couldn't find the gd-sim source files..");
  if (files.has("src/gd-sim.cpp")) throw new Error("duplicate gd-sim source file..");
  const includes = sources.sort().map(path => '#include "' + path + '"');
  files.set("src/gd-sim.cpp", encoder.encode(["#undef small", ...includes, ""].join("\n")));
}

/*//////////////////////////////////////////////////////////////////////*/

function tagsettings(files) {
  const manifest = JSON.parse(decoder.decode(files.get("mod.json")));
  const settings = new Map(Object.entries(manifest.settings ?? {}));
  const generated = new Map();
  const comment = /\/\/\[\[omgrod\.geodify\/TAG\]\]\s*([^\s:]+)/;
  const macro = /ADD_TAG\s*\(\s*"([^"]*)"(?:\s*,\s*"([^"]*)")?\s*\)/;
  for (const path of [...files.keys()].sort()) {
    if (!path.startsWith("src/") || !path.endsWith(".cpp")) continue;
    for (const line of decoder.decode(files.get(path)).split("\n")) {
      const match = comment.exec(line) || macro.exec(line);
      if (!match || settings.has(match[1]) || generated.has(match[1])) continue;
      const description = match[1].split("/").pop();
      const name = (match[2] || description).replaceAll("_", " ");
      generated.set(match[1], {name, description, type: "bool", default: false});
    }
  }
  const items = [...settings];
  const index = items.findIndex(([key]) => key === "other-title");
  const split = index < 0 ? items.length : index;
  manifest.settings = Object.fromEntries([...items.slice(0, split), ...generated, ...items.slice(split)]);
  files.set("mod.json", encoder.encode(JSON.stringify(manifest)));
}

/*//////////////////////////////////////////////////////////////////////*/

export async function preparevendor(files, signal, id) {
  const script = decoder.decode(files.get("CMakeLists.txt"));
  const headers = new Map();
  const resources = new Map();
  const libraries = new Map();
  if (id === "bitz.random_portals" && JSON.parse(decoder.decode(files.get("mod.json"))).version === "v1.0.2") {
    const path = "resources/RandomPortals.zip";
    const base = "https://raw.githubusercontent.com/iArtie/RandomPortals/e949b598b926cca7a59609c29084080f2d83e8ec/";
    const hash = "0e2a9ea4484d5480f3d106a1fd186f081097e13628d2c199fd735ef0908f1ce7";
    files.set(path, await pinned(base + path, hash, "Random Portals textures", signal));
  }
  if (script.includes("hanickadot/compile-time-regular-expressions#eb9577a")) {
    await include("ctre", headers, resources, signal);
  }
  if (script.includes("camila314/UIBuilder#main")) {
    await include("uibuilder", headers, resources, signal);
    const builder = decoder.decode(headers.get("UIBuilder.hpp"));
    headers.set("UIBuilder.hpp", encoder.encode(builder.replace("registerForcePrio(m_item, 2)", "registerForcePrio(m_item, 2, 0)")));
  }
  if (script.includes("maxnut/GDReplayFormat#gdr2")) await replay(headers, signal);
  if (script.includes("add_subdirectory(gd-sim)")) simulator(files, headers);
  if (id === "omgrod.geodify" && script.includes("/tools/CMakeLists.txt")) tagsettings(files);
  if (id === "eclipse.ffmpeg-api" && script.includes("lib/avcodec.lib") &&
      decoder.decode(files.get("include/libavcodec/version_major.h")).includes("LIBAVCODEC_VERSION_MAJOR  61")) {
    await ffmpeg(libraries, resources, signal);
  }
  return {headers, resources, libraries};
}

export function migratevendor(path, text, id) {
  if (id === "omgrod.geodify" && path === "src/modify/Layers.cpp") {
    const options = /class \$modify\(MyUIOptionsLayer, UIOptionsLayer\) \{\s*bool init\(bool p0\) \{\s*if \(!UIOptionsLayer::init\(p0\)\) return false;([\s\S]*?)return true;\s*\}\s*\};/;
    text = text.replace(options, (_, body) =>
      "class $nodeModify(MyUIOptionsLayer, UIOptionsLayer) {\n    void modify() {" +
      body.replace("auto layer = this->getChildByType<CCLayer*>(0);", "$&\n                if (!layer) return;") + "}\n};");
  }
  if (id === "camila314.pathfinder" && path === "src/debug.cpp") {
    text = text.replaceAll("Mod::get()->getSaveDir()", "(*Mod::get()).getSaveDir()")
      .replace("runTestSim(lvlString, *val.unwrap());", "runTestSim(lvlString, std::filesystem::path(val.unwrap()->native()));");
  }
  if (id === "camila314.pathfinder" && path === "src/main.cpp") {
    text = text.replace("if (!exists(saveDir))", "if (!saveDir.exists())")
      .replace("create_directories(saveDir);", "if (createDirectoryAll(saveDir).isErr()) co_return;")
      .replace('std::unordered_set {std::string("gdr2")}', '{"gdr2"}');
  }
  if (id === "cgytrus.menu-shaders" && path === "src/main.cpp") {
    text = text.replace(/file::readString\((vertexPath|fragmentPath)\)/g,
      "file::readString(asp::fs::Path::fromWide($1.native()))");
  }
  return text;
}
