import {platformer} from "./platformer.js";

function textinputs(text) {
  const change = "this->m_inputer->setCallback([this](std::string const&) { textChanged(m_inputer); });";
  const close = "this->m_inputer->setFocusCallback([this](geode::TextInput::FocusState state) {\n" +
    "        if (state == geode::TextInput::FocusState::Unfocused) textInputClosed(m_inputer);\n    });";
  return text.replace(/(text(?:Changed|InputClosed)\()CCTextInputNode\* p\)(?: override)?/g, "$1geode::TextInput* p)")
    .replace(/this->m_inputer->setDelegate\(this\);/g, (_, index) => {
      const prefix = text.slice(0, index);
      return prefix.lastIndexOf("ColorHexCell::") > prefix.lastIndexOf("ColorValueCell::") ? change : change + "\n    " + close;
    })
    .replaceAll("m_inputer->getChildByType<CCTextInputNode>(0)->getChildByType<CCLabelBMFont>(0)->runAction(", "m_inputer->runAction(");
}

/*//////////////////////////////////////////////////////////////////////*/

export function migratecontrols(path, text, id) {
  if (id === "mat.reference-image" && path === "main.cpp") {
    text = text.replace(/void createMoveMenu\(\) \{\s*EditorUI::createMoveMenu\(\);/,
      "bool init(LevelEditorLayer* layer) {\n        if (!EditorUI::init(layer)) return false;")
      .replace("m_editButtonBar->m_buttonArray->addObject(btn);",
        'if (!btn) return true;\n        btn->setID("reference-image-button"_spr);\n' +
        "        if (m_editButtonBar && m_editButtonBar->m_buttonArray) {\n            m_editButtonBar->m_buttonArray->addObject(btn);")
      .replace("m_editButtonBar->reloadItems(rows, cols);",
        "if (rows > 0 && cols > 0) m_editButtonBar->reloadItems(rows, cols);\n" +
        "        } else {\n            auto menu = CCMenu::create();\n            menu->setPosition({25.f, 110.f});\n" +
        "            menu->addChild(btn);\n            addChild(menu, 10);\n        }")
      .replace("schedule_selector(MyEditorUI::myUpdate), 0.05f);", "schedule_selector(MyEditorUI::myUpdate), 0.05f);\n        return true;");
  }
  if (id === "itzkiba.grandpa_demon" && path.endsWith("/ListManager.h")) {
    text = text.replace(/size_t isFound = str.find\("_id"\);[\s\S]*?isFound = str.find\("_id"\);\s*\}/,
      'auto levels = matjson::parse(str).unwrapOrDefault();\n' +
      '            if (!levels.isArray()) return;\n            demonIDList.clear();\n' +
      '            for (auto const& row : levels.asArray().unwrap()) {\n' +
      '                auto id = row["level_id"].asInt().unwrapOr(0);\n' +
      '                if (id > 0 && id <= INT_MAX) demonIDList.push_back(static_cast<int>(id));\n            }');
  }
  if (id === "itzkiba.grandpa_demon" && path.endsWith("/DemonFilterSelectLayer.cpp")) {
    text = text.replace("CCScale9Sprite* s9spr = nullptr;", "if (!layer) return true;\n        CCScale9Sprite* s9spr = nullptr;")
      .replace("CCObject* obj_ok;", "if (!s9spr || !label || !menu) return true;\n        CCObject* obj_ok;")
      .replace("auto csize = s9spr->getContentSize();", "if (!okButton) return true;\n        auto csize = s9spr->getContentSize();");
  }
  if (id === "itzkiba.grandpa_demon" && path === "src/main.cpp") {
    text = text.replace("EventListener<web::WebTask>", "geode::async::TaskHolder<web::WebResponse>")
      .replace("https://api.aredl.net/api/aredl/list", "https://api.aredl.net/v2/api/aredl/levels")
      .replace("m_fields->m_listener.bind([] (web::WebTask::Event* e) {", "auto receive = [](web::WebResponse response) {")
      .replace("if (web::WebResponse* res = e->getValue()) {", "{ auto res = &response;")
      .replace(/\}\);\s*auto req = web::WebRequest\(\);\s*m_fields->m_listener.setFilter\(req.get\(([^)]+)\)\);/,
        "};\n        m_fields->m_listener.spawn(web::WebRequest().get($1), std::move(receive));");
  }
  if (id === "sabe.platformersaves") text = platformer(path, text);
  text = text.replace(/\bCCARRAY_FOREACH\(([\w.>():-]+),\s*(\w+)\)\s*\{/g,
    "for (auto $2 : geode::cocos::CCArrayExt<cocos2d::CCObject*>($1)) {");
  if (id === "techstudent10.settings_plus" && path.endsWith("/SettingsLayer.cpp")) {
    const settings = "GameSettingsLayer::create(nullptr, 0)";
    text = text.replace(/auto mol = MoreOptionsLayer::create\(\);\s*mol->onFMODDebug\(sender\);/,
      'auto audio = FMODAudioEngine::sharedEngine();\n    FLAlertLayer::create("FMOD Debug", fmt::format("sample rate {} Hz\\n{} tracked channels", audio->m_sampleRate, audio->m_channelIDToChannel.size()).c_str(), "OK")->show();')
      .replace(/auto mol = MoreOptionsLayer::create\(\);\s*mol->onSongBrowser\(sender\);/,
        "GJSongBrowser::create()->showLayer(false);")
      .replace(/if \(auto songBrowser = CCScene::get\(\)->getChildByType<GJSongBrowser>\(0\)\) \{\s*if \(songBrowser->m_delegate == mol\) songBrowser->m_delegate = nullptr;\s*\}/, "")
      .replace(/auto mol = MoreOptionsLayer::create\(\);\s*mol->onKeybindings\(btn\);/,
        "auto settings = " + settings + ";\n            settings->show();\n            KeybindingsLayer::create(settings)->show();")
      .replace("MoreOptionsLayer::create()", settings);
  }
  if (id === "alphalaneous.editorsounds" && path.endsWith("/SoundEvent.cpp")) {
    text = text.replace('getSettingValue<std::filesystem::path>("custom-sound-path")',
      'getSettingValue<asp::fs::Path>("custom-sound-path").native()')
      .replace("soundPath = Mod::get()->getResourcesDir();", "soundPath = Mod::get()->getResourcesDir().native();");
  }
  if (id === "alphalaneous.editorsounds" && path === "src/main.cpp") {
    text = text.replace("alphalaneous.editortab_api/include/EditorTabAPI.hpp", "alphalaneous.editortab_api/include/API.hpp")
      .replace("alpha::editor_tabs::addTabSwitchCallback([this, fields] (auto ID) {",
        "this->addEventListener(alpha::editor_tabs::Tab::SwitchTabEvent(), [this, fields](auto tab, bool show) {\n                if (!show) return;")
      .replace("alpha::editor_tabs::addModeSwitchCallback([this, fields] (auto ID) {",
        "this->addEventListener(alpha::editor_tabs::Mode::SwitchModeEvent(), [this, fields](auto mode, bool show) {\n                if (!show) return;");
  }
  if (id === "nytelyte.wave_trail_drag_fix") {
    text = text.replace('res != Err("Mod not found")', "res.unwrapErr().value() != geode::modifier::ModifyError::ModNotFound")
      .replace("void placeStreakPoint()", "void placeStreakPoint(CCPoint point)")
      .replace("PlayerObject::placeStreakPoint();", "PlayerObject::placeStreakPoint(point);");
  }
  if (id === "alphalaneous.object_popup_api") {
    text = text.replace(/m_searchInput->getInputNode\(\)->m_textField->m_uCursorPos = m_searchInput->getString\(\).size\(\);\s*m_searchInput->getInputNode\(\)->updateBlinkLabelToChar\([^;]+;/,
      "m_searchInput->setCursorPos(static_cast<int>(m_searchInput->getString().size()));");
  }
  if (id === "bitz.moregames") {
    text = text.replaceAll("GJLevelType::Local", "GJLevelType::Main");
    if (path === "src/World/ownWorldSelectLayer.cpp") {
      text = text.replace("PlayLayer::scene(level, false, false)", "PlayLayer::scene(level, false)");
    }
    if (path === "src/main.cpp") {
      text = text.replace(/class \$modify\(MenuLayer\) \{\s*void onMoreGames\(CCObject\*\) \{/, `class $modify(FreeGamesMenu, MenuLayer) {
    bool init() {
        if (!MenuLayer::init()) return false;
        if (auto item = typeinfo_cast<CCMenuItem*>(getChildByIDRecursive("more-games-button"))) {
            item->setTarget(this, menu_selector(FreeGamesMenu::openGames));
        } else if (auto menu = getChildByIDRecursive("right-side-menu")) {
            auto sprite = CCSprite::createWithSpriteFrameName("GJ_moreGamesBtn_001.png");
            if (!sprite) return true;
            sprite->setScale(0.75f);
            auto button = CCMenuItemSpriteExtra::create(sprite, this, menu_selector(FreeGamesMenu::openGames));
            button->setID("more-games-button");
            menu->addChild(button);
            menu->updateLayout();
        }
        return true;
    }
    void openGames(CCObject*) {`);
    }
    if (/\/WorldLevel\.(?:hpp|cpp)$/.test(path)) {
      text = text.replace("geode::Popup<std::string const&>", "geode::Popup")
        .replace("bool setup(std::string const& value) override", "bool setup(std::string const& value)")
        .replace("ret->initAnchored(300.f, 260.f, text)", "ret->init(300.f, 260.f) && ret->setup(text)")
        .replace(/\bCCObject\*/g, "cocos2d::CCObject*");
    }
  }
  const stream = /(\bstd::(?:if|of|f)stream\s+\w+\s*[({]\s*)(Mod::get\(\)->get(?:Resources|Config|Save)Dir\(\)(?:\s*\/\s*"[^"\n]+")*)(?=\s*[,})])/g;
  text = text.replace(stream, "$1std::filesystem::path(($2).native())");
  const changes = /\blistenForSettingChanges(\s*\(\s*"[^"]+"\s*,\s*\[[^\]]*\]\s*\(\s*(?:const\s+)?([\w:]+)(?:\s+const)?(?:\s*&\s*|\s+)\w+\s*\))/g;
  text = text.replace(changes, (match, args, type) => type === "auto" ? match : "listenForSettingChanges<" + type + ">" + args);
  text = text.replace(/(listenForAllSettingChanges\(\s*\[[^\]]*\]\s*\()\s*(?=std::shared_ptr<(?:geode::)?SettingV3>)/g, "$1std::string_view, ");
  if (id === "capeling.startpos_switcher") {
    text = text.replace("m_currentCheckpoint = nullptr;", "m_lastSavedCheckpoint = nullptr;")
      .replace("setStartPosObject(", "setActiveStartPosObject(");
  }
  if (id === "bitz.darkmode_v4" && path.endsWith("/TexturePackCell.hpp")) {
    text = text.replace("#include <Geode/Bindings.hpp>", "#include <Geode/Geode.hpp>\nusing namespace geode::prelude;");
  }
  if (id === "naxrin.chroma_icons" && /\/(?:cells|mynode)\.(?:cpp|hpp)$/.test(path)) text = textinputs(text);
  return text;
}
