function editorevents(text) {
  text = text.replace(/^([ \t]*)void scrollWheel\((float \w+, float \w+)\) \{([\s\S]*?)^\1\}/gm,
    (match, indent, args, body) => {
      if (!/^\s*EditorUI::scrollWheel\([^;]+\);/m.test(body)) return match;
      const update = body.replace("EditorUI::scrollWheel(", "bool handled = EditorUI::scrollWheel(")
        .replace(/\breturn\s*;/g, "return handled;");
      return indent + "bool scrollWheel(" + args + ") {" + update + indent + "    return handled;\n" + indent + "}";
    });
  text = text.replace(/void angleChanged\(float (\w+)\)(\s*\{\s*EditorUI::angleChanged\()\1\);/g,
    "void angleChanged(float $1, bool lock)$2$1, lock);");
  if (!text.includes("EditorPauseLayer::onUnlockAllLayers(")) return text;
  const hooks = [
    ["saveLevel", "LevelEditorLayer", "bool saveLevel()", "bool saved = LevelEditorLayer::saveLevel();", "return saved;"],
    ["onUnlockAllLayers", "EditorUI", "bool handleEditorAction(int action, bool down, double time)",
      "return EditorUI::handleEditorAction(action, down, time);", ""],
    ["uncheckAllPortals", "EditorUI", "void uncheckPortals()", "EditorUI::uncheckPortals();", ""]
  ];
  for (const [name, target, signature, call, result] of hooks) {
    const original = new RegExp("^([ \\t]*)\\$override\\s+void " + name + "\\([^)]*\\) \\{([\\s\\S]*?)^\\1\\}", "m");
    const destination = new RegExp("(\\$modify\\(\\w+,\\s*" + target + "\\)\\s*\\{)");
    const match = text.match(original);
    if (!match || !destination.test(text) || !match[2].includes("EditorPauseLayer::" + name + "(")) continue;
    let body = match[2].replace(/EditorPauseLayer::\w+\([^;]*\);/, call);
    if (name === "onUnlockAllLayers") {
      body = body.replace("if (", "if (down && action == static_cast<int>(GJActionID::UnlockLayers) && ");
    }
    const method = "\n    " + signature + " {" + body + (result ? "        " + result + "\n" : "") + "    }\n";
    text = text.replace(original, "").replace(destination, (_, header) => header + method);
  }
  return text;
}

/*//////////////////////////////////////////////////////////////////////*/

function editoractions(text) {
  if (!text.includes("s_allowPassThrough") || !text.includes("EditorUI::keyDown")) return text;
  const keys = new Map([
    ["One", "CreateMode"], ["Two", "EditMode"], ["Three", "DeleteMode"],
    ["Q", "RotateCCW"], ["E", "RotateCW"], ["AltQ", "FlipX"], ["AltE", "FlipY"],
    ["Delete", "DeleteSelected"], ["ControlZ", "Undo"], ["ControlShiftZ", "Redo"],
    ["AltD", "DeselectAll"], ["ControlC", "Copy"], ["ControlV", "Paste"], ["ControlD", "Duplicate"],
    ["R", "Rotate"], ["ControlT", "Transform"], ["F", "FreeMove"], ["T", "Swipe"], ["G", "Snap"],
    ["Enter", "Playtest"], ["Left", "GroupDown"], ["Right", "GroupUp"],
    ["A", "MoveLeft"], ["W", "MoveUp"], ["S", "MoveDown"], ["D", "MoveRight"],
    ["ShiftA", "MoveLeftSmall"], ["ShiftW", "MoveUpSmall"], ["ShiftS", "MoveDownSmall"], ["ShiftD", "MoveRightSmall"],
    ["F1", "PreviewLock"], ["F2", "PreviewUnlock"], ["F3", "PreviewMode"], ["F4", "ParticleIcons"],
    ["F5", "ShowHitboxes"], ["F6", "HideInvisible"], ["F7", "LinkMode"], ["F8", "TraceIn"], ["F9", "TraceOut"]
  ]);
  const forward = /\bthis->passThroughKeyDown\(KEY_(\w+), timestamp(?:, (KeyboardModifier::\w+(?: \| KeyboardModifier::\w+)*))?\);/g;
  text = text.replace(forward, (match, key, modifiers = "") => {
    const action = keys.get(modifiers.replace(/KeyboardModifier::| \| /g, "") + key);
    return action ? "EditorUI::handleEditorAction(static_cast<int>(GJActionID::" + action + "), true, timestamp);" : match;
  });
  text = text.replace(/this->passThroughKeyDown\(key, timestamp, KeyboardModifier::(Control|Alt)\);/g, (_, modifier) => {
    const base = modifier === "Control" ? "SavePos0" : "LoadPos0";
    return "EditorUI::handleEditorAction(static_cast<int>(GJActionID::" + base + ") + (key - KEY_Zero), true, timestamp);";
  });
  const space = /s_allowPassThrough = true;\s*if \(down\) \{\s*this->keyDown\(KEY_Space, timestamp\);\s*\} else \{\s*this->keyUp\(KEY_Space, timestamp\);\s*\}/;
  return text.replace(space, "EditorUI::handleEditorAction(static_cast<int>(GJActionID::Spacebar), down, timestamp);");
}

/*//////////////////////////////////////////////////////////////////////*/

function gameactions(text) {
  if (!text.includes("UILayer::handleKeypress") || !text.includes("allowKeyDownThrough")) return text;
  const actions = new Map([
    ["Z", "PlaceCheckpoint"], ["X", "DeleteCheckpoint"], ["A", "Player1Left"], ["D", "Player1Right"],
    ["Left", "Player2Left"], ["Right", "Player2Right"], ["P", "TogglePracticeHitboxes"]
  ]);
  const cases = Array.from(actions, ([key, action]) =>
    "            case KEY_" + key + ": action = GJActionID::" + action + "; break;");
  const send = [
    "GJActionID action;",
    "        switch (key) {",
    ...cases,
    "            case KEY_R: action = ctrl ? GJActionID::FullReset : GJActionID::Retry; break;",
    "            default: action = static_cast<GJActionID>(0); break;",
    "        }",
    "        if (static_cast<int>(action)) UILayer::handleAction(static_cast<int>(action), down, timestamp);"
  ].join("\n");
  const forward = /allowKeyDownThrough = true;\s*if \(down\) \{\s*this->keyDown\(key, timestamp\);\s*\} else \{\s*this->keyUp\(key, timestamp\);\s*\}\s*allowKeyDownThrough = false;/;
  const hook = /static inline bool allowKeyDownThrough = false;\s*void handleKeypress\([^)]+\) \{\s*if \(key == enumKeyCodes::KEY_Escape \|\| allowKeyDownThrough\) \{\s*UILayer::handleKeypress\(key, down, timestamp\);\s*allowKeyDownThrough = false;\s*\}\s*\}/;
  if (!forward.test(text) || !hook.test(text)) return text;
  return text.replace(forward, send).replace("UILayer::handleKeypress", "UILayer::handleAction")
    .replace(hook, [
      "bool handleAction(int action, bool down, double timestamp) {",
      "        if (action >= static_cast<int>(GJActionID::Player1Jump) &&",
      "            action <= static_cast<int>(GJActionID::TogglePracticeHitboxes) &&",
      "            action != static_cast<int>(GJActionID::Pause)) return true;",
      "        return UILayer::handleAction(action, down, timestamp);",
      "    }"
    ].join("\n"));
}

/*//////////////////////////////////////////////////////////////////////*/

function paths(text) {
  text = text.replace(/(?:geode::utils::|utils::)?string::pathToString\(([\w.]+(?:\(\)\.\w+)*(?:\(\))?)\)/g,
    "geode::utils::string::wideToUtf8($1.wstring())");
  if (!text.includes("std::filesystem::path") || text.includes("asp::fs::")) return text;
  if (text.includes("file::pick(")) {
    text = text.replace(/Result<std::optional<std::filesystem::path>>\s+(\w+)\)(\s*\{\s*auto \w+ = )std::move\(\1\).unwrapOrDefault\(\);/g,
      "file::PickResult $1)$2std::move($1).unwrapOrDefault().transform([](auto const& selected) { return std::filesystem::path(selected.native()); });");
    const picked = /Result<std::optional<std::filesystem::path>>\s+(\w+)\)([\s\S]*?)auto (\w+) = \1\.unwrap\(\);\s*if \(!\3\) return;/g;
    text = text.replace(picked, "file::PickResult $1)$2auto $3 = $1.unwrap().transform([](auto const& selected) { return std::filesystem::path(selected.native()); });\n            if (!$3) return;");
  }
  return text.replace(/\b(?:geode::)?Mod::get\(\)->get(?:Config|Resources|Save|Temp)Dir\(\)(?!\s*,\s*std::vector<file::|\.)/g, "std::filesystem::path($&.native())")
    .replace(/\bfile::(createDirectory|openFolder)\((\w+)\)/g, "file::$1(geode::utils::string::wideToUtf8($2.wstring()))");
}

/*//////////////////////////////////////////////////////////////////////*/

export function migrateextended(path, text) {
  text = text.replace(/\bgd::(string|vector|map|set|unordered_map|unordered_set|pair|array|deque|list)\b/g, "std::$1");
  text = text.replace(/(\bCCKeyboardDispatcher\s*::\s*get\s*\(\s*\)\s*->\s*)m_pDelegates\b/g, "$1m_pHandlers");
  if (text.includes("GEODE_EVENT_EXPORT_NORES")) {
    text = text.replace(/#include\s*[<"]Geode\/loader\/Dispatch\.hpp[>"]/g, "#include <Geode/loader/EventExport.hpp>");
    const declaration = /\binline\s+void\s+(\w+)\s*(\([^()]*\))\s*GEODE_EVENT_EXPORT_NORES\s*\(\s*&\1\s*,\s*(\([^()]*\))\s*\)/g;
    text = text.replace(declaration, "GEODE_EVENT_EXPORT(void, $1, $2, $3)");
  }
  text = paths(text);
  if (text.includes("Geode/modify/EditorUI.hpp")) text = editoractions(editorevents(text));
  return gameactions(text);
}
