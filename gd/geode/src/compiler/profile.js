export function migrateprofile(path, text) {
  if (!path.endsWith("ProfilePage.cpp") || !text.includes("ProfilePage::toggleShip(sender)") ||
      !text.includes("void on2PToggle(") || !text.includes('getChildByID("player-jetpack")')) return text;

  const toggle = /^    void toggleShip\(CCObject\* sender\) \{\s*ProfilePage::toggleShip\(sender\);[\s\S]*?^    \}\s*(?=SimplePlayer\* getPlayer)/m;
  const ship = /^                if \(auto player = getPlayer\(menu->getChildByID\("player-ship"\)\)\) \{[^{}]*?GM->getPlayerShip\(\), IconType::Ship[^{}]*\}/m;
  if (!toggle.test(text) || !ship.test(text)) return text;

  return text.replace(toggle, "    ")
    .replace(ship, block => block + "\n\n" + block.replace("player-ship", "player-jetpack")
      .replace("getPlayerShip()", "getPlayerJetpack()").replace("IconType::Ship", "IconType::Jetpack"))
    .replace("SimplePlayer* getPlayer(CCNode* node) {", "$&\n        if (!node) return nullptr;")
    .replace('auto menu = m_mainLayer->getChildByID("player-menu");', '$&\n        if (!menu || !menu->getChildByID("player-ship")) return;')
    .replace("if (static_cast<CCMenuItemToggler*>(sender)->isOn()) {",
      "if (!cube || !ship || !ball || !ufo || !wave || !robot || !spider || !swing) return;\n        $&");
}
