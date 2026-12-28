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
