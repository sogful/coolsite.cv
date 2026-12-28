export function platformer(path, text) {
  if (/\/hooks\/PlayLayer\.(?:hpp|cpp)$/.test(path)) {
    text = text.replace("bool i_useReplay, bool i_dontCreateObjects", "bool i_dontCreateObjects")
      .replace("PlayLayer::init(i_level, i_useReplay, i_dontCreateObjects)", "PlayLayer::init(i_level, i_dontCreateObjects)");
  }
  text = text.replace("#include <geode.custom-keybinds/include/Keybinds.hpp>", "");
  if (path === "src/util/filesystem.hpp") {
    return text.replace("geode::Mod::get()->getSaveDir().generic_string()",
      "std::filesystem::path(geode::Mod::get()->getSaveDir().native()).generic_string()");
  }
  if (path === "src/hooks/CheckpointObject.cpp") {
    const removed = {m_unke78: 4, m_unke7c: 4, m_unke80: 4, m_unk11e8: 1};
    for (const [field, size] of Object.entries(removed)) {
      text = text.replace("i_stream >> o_value." + field + ";", "i_stream.ignore(" + size + ");")
        .replace("o_stream << i_value." + field + ";", "o_stream.writeZero(" + size + ");");
    }
    return text.replace(/^\s*log::info\(.+, m_unk(?:e78|e7c|e80|11e8)\);/gm, "");
  }
  if (path === "src/hooks/PlayLayer.cpp" || path === "src/hooks/cocos2d/CCDirector.cpp") {
    text = text.replace(/#if defined\(GEODE_IS_WINDOWS\)\s+#define (?:DIDCLICK|UNIQUE_ID)_OFFSET[\s\S]*?#endif/, "")
      .replace(/    if \(!m_fields->m_startedLoadingObjects\) \{[^}]+UNIQUE_ID_OFFSET[^}]+\}\s*PlayLayer::processCreateObjectsFromSetup\(\);/,
        "    PlayLayer::processCreateObjectsFromSetup();\n" +
        "    if (!m_fields->m_startedLoadingObjects && m_objects && m_objects->count()) {\n" +
        "        auto first = static_cast<GameObject*>(m_objects->objectAtIndex(0));\n" +
        "        auto layer = static_cast<PlayLayer*>(this);\n" +
        "        static_cast<persistenceAPI::PAPlayLayer*>(layer)->m_fields->m_uniqueIDBase = first->m_uniqueID;\n" +
        "        m_fields->m_startedLoadingObjects = true;\n    }")
      .replace(/                ExtendedLayer\* l_levelPages[\s\S]*?DIDCLICK_OFFSET\) = 0;/,
        "                return CCDirector::replaceScene(LevelSelectLayer::scene(l_levelsList->m_page));");
    if (/UNIQUE_ID_OFFSET|DIDCLICK_OFFSET/.test(text)) throw new Error("unsupported platformer save layout..");
  }
  if (path === "src/main.cpp") {
    return text.replace("#include <Geode/Geode.hpp>", '#include <Geode/Geode.hpp>\n#include "hooks/PlayLayer.hpp"')
      .replace(/using namespace keybinds;[\s\S]*?Category::PLAY,\s*\}\);/,
        'listenForKeybindSettingPresses("save-game", [](auto const&, bool down, bool repeat, double) {\n' +
        "        if (auto play = PlayLayer::get(); play && down && !repeat) static_cast<PSPlayLayer*>(play)->saveFromKey();\n    });");
  }
  if (/\/hooks\/PlayLayer\.(?:hpp|cpp)$/.test(path)) {
    text = text.replace("    setupKeybinds();", "")
      .replaceAll("setupKeybinds()", "saveFromKey()")
      .replace(/addEventListener<keybinds::InvokeBindFilter>\(\s*\[this\]\(keybinds::InvokeBindEvent\* event\) \{\s*if \(event->isDown\(\) && /, "if (")
      .replace(/return ListenerResult::Propagate;\s*\},\s*"save-game"_spr\s*\);/, "");
  }
  return text;
}
