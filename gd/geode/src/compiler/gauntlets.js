const decoder = new TextDecoder();
const encoder = new TextEncoder();

export function preparegauntlets(files, signal, id) {
  if (id !== "dasshu.better-gauntlets") return;
  signal.throwIfAborted();
  const script = decoder.decode(files.get("CMakeLists.txt"));
  files.set("CMakeLists.txt", encoder.encode(script.replace("GlobedGD/argon@1.4.9", "GlobedGD/argon@1.5.1")));
}

/*//////////////////////////////////////////////////////////////////////*/

export function migrategauntlets(path, text, id) {
  if (id !== "dasshu.better-gauntlets") return text;
  if (path === "src/argon/Main.cpp") {
    return text.replace("ModStateEvent(ModEventType::Loaded, Mod::get())", "GameEvent(GameEventType::Loaded)");
  }
  if (path.endsWith("/GauntletManagerAPI.cpp")) {
    return text.replace("file::readBinary(path)", "file::readBinary(asp::fs::Path::fromWide(path.native()))");
  }
  if (path.endsWith("/GauntletSelectLayer.cpp")) {
    return text.replaceAll("ScrollOrientation::HORIZONTAL", "ScrollOrientation::Horizontal");
  }
  if (path.endsWith("/GauntletManagerPopup.cpp")) {
    return text.replace(/(TextArea::create\(\s*description,[^;]+?false)(\s*\);)/, "$1, 0$2");
  }
  if (/\/GauntletCreatorPopup\.(cpp|hpp)$/.test(path)) {
    return text.replaceAll("geode::Result<std::optional<std::filesystem::path>>", "geode::Result<std::optional<asp::fs::Path>>")
      .replace("auto path = result.unwrap().value();", "std::filesystem::path path(result.unwrap().value().native());");
  }
  return text;
}
