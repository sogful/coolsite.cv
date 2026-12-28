function picker(text) {
  return text
    .replace("ret->initAnchored(360, 200, input, node)", "ret->init(360.f, 200.f) && ret->setup(input, node)")
    .replace("this->input = input;", "if (!input && !typeinfo_cast<TextInput*>(node)) return false;\n    this->input = input;")
    .replace("input->setString(fmt::format", "if (auto field = typeinfo_cast<TextInput*>(node)) {\n" +
      '        field->setString(fmt::format("{}:{}:", field->getString(), static_cast<CCNode*>(sender)->getID()), true);\n' +
      "        return;\n    }\n    input->setString(fmt::format")
    .replace("input->onClickTrackNode(b);", "if (input) input->onClickTrackNode(b);\n" +
      "            else if (auto field = typeinfo_cast<TextInput*>(node)) b ? field->focus() : field->unfocus();");
}

/*//////////////////////////////////////////////////////////////////////*/

export function migrateemojis(path, text, id) {
  if (id !== "thesillydoggo.comment_emojis") return text;
  text = text.replace(/\bas<(\w+\*)>/g, "static_cast<$1>")
    .replace(/geode::Popup<(?:CCTextInputNode\*, CCNode\*)?>/g, "geode::Popup");
  if (path.endsWith("/EmojiNode.cpp")) {
    return text.replace("for (auto emoji : EmojiNode::getEmojis())", "static const auto emojis = EmojiNode::getEmojis();\n    for (const auto& emoji : emojis)");
  }
  if (path.endsWith("/EmojiPickPopup.cpp")) return picker(text);
  if (path.endsWith("/GlobedChatListPopup.cpp")) {
    return text.replace("EmojiPickPopup::create(m_fields->input->getInputNode(), m_fields->input)->show();",
      "if (auto popup = EmojiPickPopup::create(nullptr, m_fields->input)) popup->show();")
      .replace("static_cast<AxisLayout*>(menu->getLayout())->setAutoScale(false);",
        "if (auto layout = typeinfo_cast<AxisLayout*>(menu->getLayout())) layout->setAutoScale(false);");
  }
  return text;
}
