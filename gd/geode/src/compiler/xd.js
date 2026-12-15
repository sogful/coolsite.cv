const fields = {
  maybeRotatedObjectsMap: "potentialSlopeMap",
  ringRelatedSet: "usedRings",
  jumpPadRelated: "touchedForceIds",
  gv0096: "switchWaveTrailColor",
  gv0100: "practiceDeathEffect",
  unk9e8: "dashFireFrame",
  unkAAC: "audioScale",
  gamevar0060: "defaultMiniIcon",
  gamevar0062: "switchDashFireColor",
  robotHasRun3: "robotAnimation1Enabled",
  robotHasRun2: "robotAnimation2Enabled",
  item20: "spiderAnimationEnabled"
};

function checkpoints(text) {
  const obsolete = /^ *[^\n;]*player->m_(?:currentSlope3|flashRelated1?|ringOrStreakRelated|stateNoStick[XY]|stateUnk2)\b[^;\n]*;\r?\n/gm;
  return text.replace(obsolete, "").replace(/player->m_(\w+)/g,
    (match, field) => Object.hasOwn(fields, field) ? "player->m_" + fields[field] : match);
}

/*//////////////////////////////////////////////////////////////////////*/

function paths(text) {
  return text.replace("file::openFolder(Mod::get()->getSettingValue<std::filesystem::path>",
    "file::openFolder(Mod::get()->getSettingValue<asp::fs::Path>")
    .replace("std::filesystem::path dir = g.mod->getResourcesDir();", "std::filesystem::path dir(g.mod->getResourcesDir().native());")
    .replace(/((?:Mod::get\(\)|g\.mod|mod)->getSettingValue<)std::filesystem::path(>\([^)]*\))/g,
    "std::filesystem::path($1asp::fs::Path$2.native())")
    .replaceAll("setSettingValue<std::filesystem::path>", "setSettingValue<asp::fs::Path>")
    .replace(/(std::filesystem::path \w+ = \(?)((?:Mod::get\(\)|mod)->getSaveDir\(\))/g,
      "$1std::filesystem::path($2.native())")
    .replace(/file::(createDirectoryAll|openFolder)\(path\)/g, "file::$1(asp::fs::Path::fromWide(path.native()))")
    .replace("std::vector<std::filesystem::path> macros = file::readDirectory(path).unwrapOrDefault();",
      "std::vector<std::filesystem::path> macros;\n    for (auto const& entry : file::readDirectory(asp::fs::Path::fromWide(path.native())).unwrapOrDefault()) macros.emplace_back(entry.native());")
    .replace("geode::Result<std::optional<std::filesystem::path>> res", "geode::utils::file::PickResult res")
    .replace("std::filesystem::path path = res.unwrap().value();", "std::filesystem::path path(res.unwrap().value().native());");
}

/*//////////////////////////////////////////////////////////////////////*/

function inputs(path, text) {
  if (/\/(?:load_macro_layer|macro_editor)\.(?:hpp|cpp)$/.test(path)) {
    text = text.replace(/textChanged\(CCTextInputNode\* (\w+)\)(?: override)?/g, "textChanged(geode::TextInput* $1)")
      .replace(/(searchInput|pageInput|frameInput)->(?:getInputNode\(\)->)?setDelegate\(this\)/g,
        "$1->setCallback([this](std::string const&) { textChanged($1); })")
      .replace(/(editLayer->\w+Input)->getInputNode\(\)/g, "$1");
  }
  return text.replace(/(\w+)->getInputNode\(\)->setDelegate\(this\)/g,
    "$1->setCallback([this](std::string const&) { textChanged(nullptr); })")
    .replaceAll("->getInputNode()->setAllowedChars(", "->setFilter(")
    .replaceAll("->getInputNode()->setMaxLabelLength(", "->setMaxCharCount(")
    .replace(/->getInputNode\(\)->m_textLabel->setOpacity\(([^;]+)\);/g,
      "->setTextColor({255, 255, 255, static_cast<GLubyte>($1)});")
    .replace(/(\w+)->getInputNode\(\)->detachWithIME\(\);\s*\1->getInputNode\(\)->onClickTrackNode\(false\);\s*\1->getInputNode\(\)->m_cursor->setVisible\(false\);/g,
      "$1->unfocus();");
}

/*//////////////////////////////////////////////////////////////////////*/

export function migratexd(path, text) {
  if (path === "src/practice_fixes/player.cpp") text = checkpoints(text);
  if (path === "src/ui/clickbot_layer.cpp") {
    text = text.replace("{ Mod::get()->getResourcesDir(),", "{ asp::fs::Path(Mod::get()->getResourcesDir()),")
      .replace("std::filesystem::path path = Mod::get()->getResourcesDir()", "std::filesystem::path path = std::filesystem::path(Mod::get()->getResourcesDir().native())");
  }
  text = paths(inputs(path, text)).replaceAll("m_closeBtn->getNormalImage()", "m_closeBtn->getDisplayNode()");
  if (path === "src/ui/record_layer.cpp") {
    text = text.replace(/MoreOptionsLayer::create\(\)->onKeybindings\(nullptr\);[\s\S]*?(?=#else)/,
      "geode::openKeybindsPopup(std::nullopt, Mod::get());\n");
  }
  if (path === "src/keybinds.cpp" && text.includes("struct ActionID {};")) {
    text = text.replace("struct ActionID {};", "using ActionID = std::string;")
      .replace(/#if 0 \/\/ TODO: port to Geode 5 keybinds[^\n]*\n([\s\S]*?)#endif/, "$1")
      .replace(/#if 0 \/\/ TODO: port to Geode 5 keybinds[^\n]*[\s\S]*?#endif/,
        'for (auto const& key : keybindIDs) {\n' +
        '    geode::listenForKeybindSettingPresses(key, [key](auto const&, bool down, bool repeat, double) {\n' +
        '        if (!repeat || key == "step_frame") onKeybind(down, std::string(""_spr) + key);\n' +
        '    });\n  }');
  }
  if (path === "src/global.cpp" && text.includes("getBindsFor(buttonIDs[i])")) {
    text = text.replace(/void Global::updateKeybinds\(\) \{\s*#if 0[\s\S]*?#endif\s*\}/, `void Global::updateKeybinds() {
    auto& g = Global::get();
    auto* binds = Loader::get()->getLoadedMod("geode.custom-keybinds");
    const std::vector<int> defaults[] = {{KEY_Space, KEY_W}, {KEY_A}, {KEY_D}, {KEY_Up}, {KEY_Left}, {KEY_Right}};
    g.allKeybinds.clear();
    for (size_t i = 0; i < 6; ++i) {
        auto id = buttonIDs[i].substr(buttonIDs[i].find('/') + 1);
        auto& buttons = g.keybinds[i];
        buttons.clear();
        if (binds && binds->hasSetting(id)) {
            for (auto const& bind : binds->getSettingValue<std::vector<geode::Keybind>>(id))
                buttons.push_back(static_cast<int>(bind.key));
        } else buttons = defaults[i];
        g.allKeybinds.insert(buttons.begin(), buttons.end());
    }
}`);
  }
  const seed = "*(uintptr_t*)((char*)geode::base::get() + seedAddr)";
  for (const name of ["seed", "finalSeed"]) {
    text = text.replaceAll(seed + " = " + name + ";", "GameToolbox::fast_srand(" + name + ");");
  }
  return text.replaceAll(seed, "GameToolbox::getfast_srand()")
    .replace("const int seedAddr = 0x6a4e20;", "");
}

/*//////////////////////////////////////////////////////////////////////*/

export function xdsettings(files, manifest) {
  const text = new TextDecoder().decode(files.get("src/keybinds.cpp"));
  if (!text.includes("struct ActionID {};") || !text.includes("registerBindable")) return;
  const binds = /registerBindable\(\{\s*"(\w+)"_spr,\s*"([^"]+)",\s*"[^"]*",\s*\{\s*Keybind::create\(KEY_(\w+)(, Modifier::Alt)?\)/g;
  for (const [, id, name, key, alt] of text.matchAll(binds)) {
    manifest.settings[id] = {name, type: "keybind", category: "universal", default: [(alt ? "Alt+" : "") + key]};
  }
  files.set("mod.json", new TextEncoder().encode(JSON.stringify(manifest)));
}
