export function migrateinputs(text) {
  if (text.includes("CCTouchDispatcher::registerForcePrio(")) {
    const hook = /\bvoid\s+registerForcePrio\(\s*((?:cocos2d::)?CCObject\s*\*\s*\w+,\s*int\s+\w+)\s*\)(\s*\{(?:[^{}\/]|\/\/[^\n]*|\/(?!\/))*?CCTouchDispatcher::registerForcePrio\(\s*\w+,\s*\w+)\s*\)/g;
    text = text.replace(hook, "void registerForcePrio($1, int extra)$2, extra)");
  }
  if (text.includes("TWSLayer::textChanged") && text.includes("creatorInp->getInputNode()")) {
    const search = text.match(/if \(node->getTag\(\) == 12\) \{([^{}]+)\} else if \(node->getTag\(\) == 13\) \{([^{}]+)\}/);
    if (search) {
      text = text.replace(/auto inputNode = inp->getInputNode\(\);[\s\S]*?inputNode->m_textLabel->setScale\(0\.6\);/,
        "inp->setAlignment(geode::Label::Alignment::Left);\n    inp->setPadding(ccp(5, 0));\n    inp->setFontScale(0.6f);");
      text = text.replace("creatorInp->getInputNode()->setTag(13);", "");
      for (const [index, name] of ["inp", "creatorInp"].entries()) {
        text = text.replace(name + "->setDelegate(this);",
          () => name + "->setCallback([this](std::string const&) {" + search[index + 1] + "});");
      }
    }
  }
  if (text.includes("TextInputAlign::")) {
    text = text.replace(/->setTextAlign\(\s*TextInputAlign::/g, "->setAlignment(geode::Label::Alignment::");
    text = text.replace(/auto\s+(\w+)\s*=\s*(\w+)->getInputNode\(\);\s*\1->setLabelPlaceholderScale\(([^;]+)\);\s*\1->setMaxLabelScale\(([^;]+)\);/g,
      "$2->setPlaceholderScale($3);\n    $2->setFontScale($4);");
    text = text.replace(/->defocus\(\)/g, "->unfocus()");
  }
  if (text.includes("getSaveDir()") && text.includes("geode::utils::file::")) {
    text = text.replace(/const std::filesystem::path\s*&(\w+)/g, "const asp::fs::Path &$1");
    text = text.replace(/std::filesystem::exists\((\w+)\)/g, "$1.exists()");
  }
  return text;
}
