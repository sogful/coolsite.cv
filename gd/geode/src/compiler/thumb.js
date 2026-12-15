const decoder = new TextDecoder();
const encoder = new TextEncoder();

export async function preparethumb(files, signal) {
  const cmake = decoder.decode(files.get("CMakeLists.txt"));
  if (!cmake.includes("GlobedGD/argon@1.5.1")) return;
  const response = await fetch(new URL("../../runtime/deps/argon.zip", import.meta.url), {signal});
  if (!response.ok) throw new Error("couldn't load Argon..");
  const zip = await JSZip.loadAsync(await response.arrayBuffer(), {checkCRC32: true});
  for (const [path, entry] of Object.entries(zip.files)) {
    if (entry.dir || path === "LICENSE") continue;
    signal.throwIfAborted();
    if (files.has(path)) throw new Error("duplicate Argon file " + path);
    files.set(path, await entry.async("uint8array"));
  }
  const mod = JSON.parse(decoder.decode(files.get("mod.json")));
  const header = "src/managers/ThumbnailManager.hpp";
  if (mod.id === "cdc.level_thumbnails" && files.has(header) && /^v?[0-9][0-9A-Za-z.+-]*$/.test(mod.version)) {
    const text = decoder.decode(files.get(header));
    files.set(header, encoder.encode('#define MOD_VERSION "' + mod.version + '"\n' + text));
  }
  return zip.file("LICENSE").async("uint8array");
}

/*//////////////////////////////////////////////////////////////////////*/

export function migratethumb(path, text) {
  if (path === "src/argon/Web.cpp") text = '#define ARGON_VERSION "1.5.1"\n' + text.replace("Offset<22081, 0x558b70", "Offset<22091, 0x757cd8");
  if (path === "src/argon/ArgonStorage.cpp") text = text.replace("asp::fs::isFile(storagePath)", "storagePath.isFile()");
  if (path === "src/argon/external/ServerAPIEvents.hpp") {
    text = text.replace("Geode/loader/Dispatch.hpp", "Geode/loader/EventExport.hpp")
      .replace("inline ::std::map<int, ::std::pair<::std::string, int>> getRegisteredServers",
        "using servers = ::std::map<int, ::std::pair<::std::string, int>>;\ninline servers getRegisteredServers");
    text = text.replace(/^inline (.+?) (\w+)(\(.*?\)) GEODE_EVENT_EXPORT_NORES\(&\2, (.*)\);/gm,
      "GEODE_EVENT_EXPORT($1, $2, $3, $4);");
  }
  if (path === "src/managers/ThumbnailManager.cpp" && text.includes("ThumbnailManager::getThumbnailPath")) {
    text = text.replace("asp::fs::exists(", "std::filesystem::exists(")
      .replaceAll("Mod::get()->getSaveDir()", "std::filesystem::path(Mod::get()->getSaveDir().native())")
      .replaceAll("file::writeBinary(path,", "file::writeBinary(asp::fs::Path::fromWide(path.native()),")
      .replaceAll("file::readBinary(path)", "file::readBinary(asp::fs::Path::fromWide(path.native()))");
  }
  if (path === "src/managers/AuthManager.cpp" && text.includes("argon::")) {
    text = text.replace("file::readBinary(filename)", "file::readBinary(asp::fs::Path::fromWide(filename.native()))");
  }
  if (text.includes("ThumbnailPopup::create(levelID")) {
    text = text.replace("string::pathToString(saveDir)", "saveDir.string()")
      .replaceAll("playLayer->m_currentCheckpoint", "playLayer->getLastCheckpoint()");
  }
  if (path === "src/layers/ThumbnailPopup.hpp") text = text.replace("void scrollWheel(", "bool scrollWheel(");
  if (path === "src/layers/ThumbnailPopup.cpp") {
    text = text.replace("file::openFolder(Mod::get()->getSaveDir())", "file::openFolder(Mod::get()->getSaveDir().string())")
      .replace("20.f, true));", "20.f, true, 0));")
      .replace(/void ThumbnailPopup::scrollWheel\(([^)]+)\) \{([^{}]+)\}/,
        (_, args, body) => "bool ThumbnailPopup::scrollWheel(" + args + ") {" + body.replaceAll("return;", "return false;") + "    return true;\n}");
  }
  if (path === "src/layers/ConfirmAlertLayer.hpp" && text.includes("m_containsBorder")) {
    text = text.replace("registerForcePrio(this, 2);", "registerForcePrio(this, 2, 0);")
      .replace("CCPointMake(0.5, 0.5), 20.0, false", "CCPointMake(0.5, 0.5), 20.0, false, 0");
  }
  return text;
}
