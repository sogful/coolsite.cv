export function migrategameplay(path, text, id) {
  if (id === "khronophobia.inputs_viewer" && path === "src/hooks/GJBaseGameLayer.hpp") {
    return "#pragma once\n" + text;
  }
  if (id === "weebify.jumpscare") {
    return text.replace(/(fs::path\s+\w+\s*=\s*Mod::get\(\)->get(?:Config|Resources)Dir\(\))\s*;/g, "$1.native();")
      .replace("textInput->getInputNode()->setTouchEnabled(false)", "textInput->setEnabled(false)");
  }
  if (id === "bitz.random_portals" && path === "src/hooks/LoadingLayer.cpp") {
    return text.replace("std::filesystem::path zipFilePath", "auto zipFilePath")
      .replace("std::filesystem::path unzipDir", "auto unzipDir")
      .replace("geode::utils::string::pathToString(unzipDir)", "unzipDir.string()");
  }
  if (id === "zenzo.hide_pause_menu" && path === "src/main.cpp") {
    return text.replace('this->getChildByID("background")', 'this->getChildByIDRecursive("background")')
      .replace("this->getChildByID(buttonPos)", "this->getChildByIDRecursive(buttonPos)")
      .replaceAll("if (!m_fields->m_background->isVisible())", "if (m_fields->m_background && !m_fields->m_background->isVisible())")
      .replace("const bool visible = !m_fields->m_background", "if (!m_fields->m_background) return;\n        const bool visible = !m_fields->m_background")
      .replace("if (pauseLayer->m_fields->m_background->isVisible()", "if (pauseLayer->m_fields->m_background && pauseLayer->m_fields->m_background->isVisible()")
      .replace(/changeChildrenVisibility\(this, visible, m_fields->m_nonVisibleNodes, m_fields->m_button->getParent\(\)->getID\(\)\);\s*changeChildrenVisibility\(m_fields->m_button->getParent\(\), visible, m_fields->m_nonVisibleNodes, "hide-button"_spr\);/,
        `for (CCNode* child = m_fields->m_button; child && child != this; child = child->getParent()) {
                auto parent = child->getParent();
                if (!parent) break;
                changeChildrenVisibility(parent, visible, m_fields->m_nonVisibleNodes, child->getID());
            }`);
  }
  if (id === "beat.death_message" && path === "src/main.cpp") {
    text = text.replace("static CCScene* scene(GJGameLevel* level, bool useReplay, bool dontCreateObjects)", "static CCScene* scene(GJGameLevel* level, bool useReplay)")
      .replace("PlayLayer::scene(level, useReplay, dontCreateObjects)", "PlayLayer::scene(level, useReplay)")
      .replace("static_cast<myPlayLayer*>(PlayLayer::get())->loadMessages();", "if (auto layer = static_cast<myPlayLayer*>(PlayLayer::get())) layer->loadMessages();")
      .replace("std::filesystem::exists(configTxtLocation)", "configTxtLocation.exists()")
      .replace("std::filesystem::copy_file(resourceTxtLocation, configTxtLocation);",
        "std::error_code error;\n        std::filesystem::copy_file(resourceTxtLocation.native(), configTxtLocation.native(), error);")
      .replace("destroyPlayer(player, object);", "PlayLayer::destroyPlayer(player, object);");
  }
  if (id === "freakyrobot.deathmarkers") {
    text = text.replace("HTTP_TIMEOUT = std::chrono::seconds(", "HTTP_TIMEOUT = asp::Duration::fromSecs(")
      .replaceAll("filesystem::path filePath = Mod::get()->getSaveDir() / numToString(levelId);",
        "filesystem::path filePath((Mod::get()->getSaveDir() / numToString(levelId)).native());");
  }
  return text;
}
