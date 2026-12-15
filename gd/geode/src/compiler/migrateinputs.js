export function migrateinputs(text) {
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
