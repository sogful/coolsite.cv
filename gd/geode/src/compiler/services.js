function exportsource(text) {
  if (!text.includes("GEODE_EVENT_EXPORT_NORES(")) return text;
  text = text.replace("Geode/loader/Dispatch.hpp", "Geode/loader/EventExport.hpp")
    .replace("inline ::std::map<int, ::std::pair<::std::string, int>> getRegisteredServers",
      "using servers = ::std::map<int, ::std::pair<::std::string, int>>;\ninline servers getRegisteredServers");
  return text.replace(/^[ \t]*inline ([^,\n]+?) (\w+)(\(.*?\)) GEODE_EVENT_EXPORT_NORES\(&\2, (.*)\);/gm,
    "GEODE_EVENT_EXPORT($1, $2, $3, $4);");
}

/*//////////////////////////////////////////////////////////////////////*/

function server(path, text) {
  if (path !== "src/ServerAPI.cpp") return text;
  const primary = "this->m_baseUrl = (char*)(geode::base::get() + (m_amazon ? BASE_URL_OFFSET_AMAZON : BASE_URL_OFFSET));";
  const secondary = "this->m_secondaryUrl = ZipUtils::base64URLDecode((char *)(geode::base::get() + (m_amazon ? SECONDARY_URL_OFFSET_AMAZON : SECONDARY_URL_OFFSET)));";
  if (!text.includes(primary) || !text.includes(secondary)) return text;
  return text.replace(primary, 'this->m_baseUrl = "https://www.boomlings.com/database/";')
    .replace(secondary, 'this->m_secondaryUrl = "http://www.boomlings.com/database/";')
    .replace("constexpr int REQUIRED_GD_VERSION = 22081;", "constexpr int REQUIRED_GD_VERSION = 22091;");
}

/*//////////////////////////////////////////////////////////////////////*/

function paths(text) {
  return text.replace(/((?:Mod::get\(\)|mod)->get(?:Save|Config)Dir\(\)|(?:geode::)?dirs::getSaveDir\(\))/g,
    "std::filesystem::path($1.native())")
    .replace(/(?:geode::utils::)?string::pathToString\(/g,
      "[](auto const& value) { return geode::utils::string::wideToUtf8(value.native()); }(");
}

/*//////////////////////////////////////////////////////////////////////*/

function switcher(path, text) {
  if (path === "src/hooks/GManager.hpp") text = text.replace("void save();", "bool save(bool async);");
  if (path === "src/hooks/GManager.cpp") {
    text = text.replace("void GSGManager::save()", "bool GSGManager::save(bool async)")
      .replace("if (GDPSMain::get()->shouldSaveGameData()) GManager::save();",
        "return GDPSMain::get()->shouldSaveGameData() && GManager::save(async);");
  }
  if (path === "src/ui/ModifyServerPopup.cpp") {
    text = text.replace(/m_closeBtn->removeFromParent\(\);\s*m_closeBtn = CCMenuItemSpriteExtra::create\(\s*(CircleButtonSprite::createWithSpriteFrameName\([^\n]+\)),\s*this, menu_selector\(ModifyServerPopup::onClose\)\s*\);\s*m_buttonMenu->addChildAtPosition\(m_closeBtn, Anchor::TopLeft, \{3.f, -3.f\}\);/,
      "setCloseButtonSpr($1);")
      .replace(/->getInputNode\(\)->setLabelNormalColor\((\w+)\)/g, "->setTextColor({$1.r, $1.g, $1.b, 255})");
  }
  return paths(text);
}

/*//////////////////////////////////////////////////////////////////////*/

export function migrateservices(path, text, id) {
  text = exportsource(text);
  if (id === "km7dev.server_api") return server(path, text);
  if (id === "rgc_exists.death_sfx_changer") {
    if (text.includes("std::mt19937")) text = "#include <random>\n" + text;
    text = text.replace(/value\.into\((outPath|out_path)\)/g, "value.into(asp::fs::Path::fromWide($1.native()))")
      .replace("file::readJson(jsonPath)", "file::readJson(asp::fs::Path::fromWide(jsonPath.native()))")
      .replace(/listenForSettingChanges<std::filesystem::path>\(("[^"]+"), \[\]\(std::filesystem::path const& value\) \{/g,
        "listenForSettingChanges<asp::fs::Path>($1, [](asp::fs::Path const& path) {\n        std::filesystem::path value(path.native());");
    return paths(text);
  }
  if (id === "km7dev.gdps-switcher") return switcher(path, text);
  return text;
}
