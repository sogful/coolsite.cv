function ghosts(text) {
  return text.replace(/geode::listenForSettingChanges\(("[^"]+"), \+\[\]\((\w+) value\)/g,
    "geode::listenForSettingChanges<$2>($1, []($2 value)")
    .replaceAll("Mod::get()->getSaveDir()", "std::filesystem::path((*Mod::get()).getSaveDir().native())")
    .replace("file::openFolder(path)", "file::openFolder(asp::fs::Path::fromWide(path.native()))")
    .replace("input->getInputNode()->setAllowedChars(", "input->setFilter(")
    .replace("m_title->limitLabelWidth(", "m_title->setLimitLabelWidth(")
    .replace("m_title->updateLabel();", "")
    .replace(/geode::Popup<(?:int|std::filesystem::path)?>/g, "geode::Popup")
    .replace(/(bool setup\([^)]*\)) override;/g, "$1;")
    .replace(/ret->initAnchored\((\d+, \d+), (?:(id|path), )?("GJ_square02.png")\)/g,
      (_, size, arg, texture) => "ret->init(" + size + ", " + texture + ") && ret->setup(" + (arg ?? "") + ")")
    .replaceAll("EventListener<Task<Result<std::filesystem::path>>>", "geode::async::TaskHolder<file::PickResult>")
    .replaceAll("Task<Result<std::filesystem::path>>::Event*", "file::PickResult")
    .replace(/listener\.bind\(this, &(?:ManagerLayer|GhostCell)::fileChosen\);\s*listener\.setFilter\((file::pick\([^\n]+\))\);/g,
      "listener.spawn($1, [this](file::PickResult result) { fileChosen(std::move(result)); });")
    .replace(/if \(event->isCancelled\(\)\) return;[\s\S]*?std::filesystem::path (\w+) = res->unwrap\(\);/g,
      "if (!event || !event.unwrap()) return;\n    std::filesystem::path $1(event.unwrap()->native());")
    .replace("if (!utils::file::createDirectoryAll(folder).isOk())\n\t\treturn;\n\n\tRecordsManager::saveJSON", "if (!utils::file::createDirectoryAll(folder2).isOk())\n\t\treturn;\n\n\tRecordsManager::saveJSON")
    .replace(/file::createDirectoryAll\((\w+)\)/g, "file::createDirectoryAll(asp::fs::Path::fromWide($1.native()))")
    .replace("void processCommands(float dt)", "void processCommands(float dt, bool half, bool last)")
    .replace("GJBaseGameLayer::processCommands(dt)", "GJBaseGameLayer::processCommands(dt, half, last)");
}

/*//////////////////////////////////////////////////////////////////////*/

export function portdependencies(path, text, id) {
  if (id === "zilko.platformer_ghosts") {
    if (path.endsWith(".hpp") && !text.includes("#pragma once")) text = "#pragma once\n" + text;
    return ghosts(text).replace('if (!Loader::get()->isModLoaded("geode.node-ids")) {',
      'if (!Loader::get()->isModLoaded("geode.node-ids") || !getChildByIDRecursive("left-button-menu")) {');
  }
  if (id === "logon.betterstats") {
    if (path === "src/hooks/LevelSelectLayer.cpp" && text.includes("m_fields->levels.at(1)")) {
      return text.replace(/struct Fields \{\s*std::array<GJGameLevel\*, 3> levels[^}]+\};\s*int page = 1;\s*\};/, "")
        .replace(/virtual void updatePageWithObject\([^)]*\) \{[^{}]*\}/, "")
        .replace("GJGameLevel* currentLevel = m_fields->levels.at(1);",
          `if (!m_scrollLayer || !m_scrollLayer->m_dynamicObjects) return;
        auto levels = m_scrollLayer->m_dynamicObjects;
        auto page = m_scrollLayer->m_page;
        if (page < 0 || page >= levels->count()) return;
        auto currentLevel = typeinfo_cast<GJGameLevel*>(levels->objectAtIndex(page));`);
    }
    if (path === "src/hooks/LevelInfoLayer.cpp") return text.replace("favBtn->setPosition(", "if (favBtn) favBtn->setPosition(");
    if (path === "src/hooks/EditLevelLayer.cpp") return text.replace("settingsBtn->setPositionY(", "if (settingsBtn) settingsBtn->setPositionY(");
    if (/\/(?:StatsPopup|DeathsDistributionChart|DeathsDistributionAlert)\.cpp$/.test(path)) text = "#pragma once\n" + text;
    return text.replace('return Mod::get()->getSaveDir() / "levels"', 'return std::filesystem::path((*Mod::get()).getSaveDir().native()) / "levels"')
      .replace("file::createDirectory(Mod::get()->getSaveDir()", "file::createDirectory((*Mod::get()).getSaveDir()")
      .replace("file::readString(path)", "file::readString(asp::fs::Path::fromWide(path.native()))")
      .replace("file::writeString(levelFilePath,", "file::writeString(asp::fs::Path::fromWide(levelFilePath.native()),");
  }
  if (id === "bluescratch.main_menu_plus" && path === "src/main.cpp") {
    return text.replace("if(!linksMenu && !enable)", "if (!linksMenu && !enable && profileMenu && userName)")
      .replace("startPos = moreGames->getPositionX();", "startPos = moreGames ? moreGames->getPositionX() : 0.f;")
      .replace("if (!moreGamesBtn)", "if (moreGames && !moreGamesBtn)")
      .replace("rightX = rightMenu->getPositionX();", "rightX = rightMenu ? rightMenu->getPositionX() : 0.f;")
      .replace("rightY = rightMenu->getPositionY() - 20.f;", "rightY = rightMenu ? rightMenu->getPositionY() - 20.f : 0.f;")
      .replace("leftSideMenu->updateLayout();", "if (leftSideMenu) leftSideMenu->updateLayout();")
      .replace("bottomMenu->updateLayout();", "if (bottomMenu) bottomMenu->updateLayout();")
      .replaceAll("bottomMenu->addChild(", "if (bottomMenu) bottomMenu->addChild(")
      .replaceAll("leftSideMenu->addChild(", "if (leftSideMenu) leftSideMenu->addChild(");
  }
  if (id === "bluescratch.main_menu_plus" && path.endsWith("/GamesAnim.hpp")) {
    return text.replaceAll("moreGamesBtn->setScale(0.7f);", "if (!moreGamesBtn) return false;\n        moreGamesBtn->setScale(0.7f);");
  }
  if (id === "bluescratch.main_menu_plus" && path.endsWith("/SideAnim.hpp")) {
    return text.replace("static_cast<PageMenu*>(leftSideMenu)", "if (!leftSideMenu) return false;\n        static_cast<PageMenu*>(leftSideMenu)");
  }
  if (id === "prevter.comment_emojis") {
    text = text.replace(/(?<!:)\bLabel(?=::|\*)/g, "::Label")
      .replaceAll("constexpr operator ::Label::CustomNodeMap::value_type()", "operator ::Label::CustomNodeMap::value_type()")
      .replace("void ScrollLayer::scrollWheel(", "bool ScrollLayer::scrollWheel(")
      .replace("void scrollWheel(", "bool scrollWheel(")
      .replace(/CCScrollLayerExt::scrollLayer\(pointX\);\s*}/, "CCScrollLayerExt::scrollLayer(pointX);\n        return true;\n    }\n    return false;")
      .replace("registerForcePrio(this, 2)", "registerForcePrio(this, 2, 0)");
  }
  if (id === "prevter.comment_emojis" && path === "src/main.cpp" && text.includes('"emojis.hpp"')) {
    return '#include <AdvancedLabel.cpp>\n' + text;
  }
  return text;
}
