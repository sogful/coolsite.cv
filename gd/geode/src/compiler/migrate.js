import {migrategameplay} from "./gameplay.js";
import {migratereplay} from "./replay.js";
import {portdependencies} from "./depsports.js";
import {migrateemojis} from "./emojis.js";
import {migraterotation} from "./rotation.js";
import {migrategauntlets} from "./gauntlets.js";
import {migratevendor} from "./thirdparty.js";
import {migratelarge} from "./large.js";
import {migrateservices} from "./services.js";
import {migratecontrols} from "./controls.js";
import {migratexd} from "./xd.js";
import {migratetrash} from "./trash.js";
import {migratethumb} from "./thumb.js";
import {migrategmd} from "./gmd.js";
import {migrateprofile} from "./profile.js";
import {migrateextended} from "./migrateextended.js";
import {migrateinputs} from "./migrateinputs.js";

function events(text) {
  if (!text.includes("GEODE_EVENT_EXPORT(")) return text;
  const legacy = /\binline\s+((?:geode::)?Result<[^()\n]*>)\s+(\w+)\s*(\([^()]*\))\s*GEODE_EVENT_EXPORT\s*\(\s*&(?:\w+::)*\2\s*,\s*(\([^()]*\))\s*\)/g;
  return text.replace(legacy, "GEODE_EVENT_EXPORT($1, $2, $3, $4)")
    .replace(/#include\s*[<"]Geode\/loader\/Dispatch\.hpp[>"]/g, "#include <Geode/loader/EventExport.hpp>");
}

export function migrate(path, text, xd = false, id) {
  text = migrategameplay(path, text, id);
  text = portdependencies(path, text, id);
  text = migrateemojis(path, text, id);
  text = migratereplay(path, text, id);
  text = migraterotation(path, text, id);
  text = migrategauntlets(path, text, id);
  text = migratevendor(path, text, id);
  text = migratelarge(path, text, id);
  text = migrateservices(path, text, id);
  text = migratecontrols(path, text, id);
  if (path === "src/utils/SubmissionNotes.hpp" || path === "src/layers/ThumbnailPopup.cpp") {
    text = text.replace(/\bStringBuffer(?=\s+\w+\s*[;({])/g, "StringBuffer<>");
  }
  if (xd) text = migratexd(path, text);
  if (text.includes("ModPopup") && text.includes("right-column > description-container > textarea")) {
    text = text.replace(/(\bauto\s+\w+\s*=\s*\w+->m_mainLayer)->getChildByType<CCNode\*>\(\d+\)/g, "$1");
    text = text.replaceAll('querySelector("right-column > description-container > textarea")', 'querySelector("textarea")');
  }
  text = text.replace(/\basp::fs::path\b/g, "asp::fs::Path");
  const setting = /\bgetSettingValue<(?:std::filesystem|fs)::path>/g;
  if (text.search(setting) !== -1) {
    const variables = text.matchAll(/\b(\w+)\s*=\s*[^;\n]*getSettingValue<(?:std::filesystem|fs)::path>/g);
    for (const [, name] of [...variables]) {
      const exists = new RegExp("\\b(?:std::filesystem|fs)::exists\\(\\s*" + name + "\\s*\\)", "g");
      text = text.replace(exists, name + ".exists()");
    }
    text = text.replace(setting, "getSettingValue<asp::fs::Path>");
  }
  if (text.includes("Geode/modify/PauseLayer.hpp") || text.includes("PauseLayer::customSetup(")) {
    if (id === "weebify.level_info_in_pause_menu") {
      text = text.replace('auto menu = this->getChildByID("left-button-menu");',
        'auto menu = this->getChildByIDRecursive("left-button-menu");\n' +
        '        if (!menu) {\n            menu = CCMenu::create();\n            menu->setContentSize({44.f, 44.f});\n' +
        '            menu->setPosition({28.f, 28.f});\n            addChild(menu);\n        }');
    }
    if (id === "zhulis.blitzkrieg" && path.endsWith("/BlitzPauseLayer/index.cpp")) {
      text = text.replace("leftMenu->addChild(modBtn);", "if (!leftMenu) return;\n    leftMenu->addChild(modBtn);")
        .replace("replacePracticeBarWithProgression(levelId,", "if (practiceModeBar && practiceModeLabel && practiceModePercentage) replacePracticeBarWithProgression(levelId,");
    }
    text = text.replace(/\bgetChildByID\(\s*("(?:bottom-button-menu|left-button-menu|right-button-menu|center-button-menu|practice-progress-bar|practice-mode-label|practice-progress-label)")\s*\)/g, "getChildByIDRecursive($1)");
  }
  if (text.includes("PlayLayer::init")) {
    text = text.replace(/(bool\s+init\s*\(\s*GJGameLevel\s*\*\s*\w+\s*,\s*bool\s+\w+)\s*,\s*bool\s+\w+\s*\)/g, "$1)");
    text = text.replace(/(PlayLayer::init\s*\(\s*\w+\s*,\s*\w+)\s*,\s*\w+\s*\)/g, "$1)");
  }
  if (text.includes("dasshu.badgified")) text = text.replace(/\bModStatus::Regular\b/g, "ModStatus::User");
  text = text.replaceAll("capeling.garage-stats-menu/stats-menu", "capeling.garage-stats-menu/stats-container");
  text = text.replace(/\.timeout\(\s*std::chrono::seconds\(/g, ".timeout(asp::Duration::fromSecs(");
  text = migratetrash(path, text);
  text = migratethumb(path, text);
  text = migrategmd(path, text);
  text = migrateprofile(path, text);
  return migrateextended(path, migrateinputs(events(text)));
}

/*//////////////////////////////////////////////////////////////////////*/

export function definitions(script, id, files) {
  const lines = ['#define GEODE_MOD_ID "' + id + '"', '#include "/sprite.hpp"'];
  const project = script.match(/^\s*project\s*\(\s*([a-z_][a-z0-9_-]{0,100})(?=[\s)])/im);
  if (project) {
    const name = project[1].replaceAll("-", "_");
    lines.push("#define PROJECT_NAME " + name, "#define " + name + "_EXPORTS 1");
  }
  for (const group of script.matchAll(/^\s*target_compile_definitions\s*\(([^)]*)\)/gim)) {
    for (const token of group[1].split(/\s+/)) {
      if (/^[a-zA-Z][a-zA-Z0-9_]{0,100}_(EXPORTING|EXPORTS)$/.test(token)) lines.push("#define " + token + " 1");
    }
  }
  for (const group of script.matchAll(/^\s*target_precompile_headers\s*\(\s*(\$\{PROJECT_NAME\}|[\w-]+)\s+([^()]*)\)/gim)) {
    if (group[1] !== "${PROJECT_NAME}" && group[1] !== project?.[1]) continue;
    let active = false;
    for (const token of group[2].replace(/#[^\n]*/g, "").trim().split(/\s+/)) {
      if (["PUBLIC", "PRIVATE", "INTERFACE"].includes(token)) {
        active = token !== "INTERFACE";
        continue;
      }
      const header = token.replace(/^"([^"]+)"$/, "$1");
      if (active && /^(?:[\w-]+\/)*[\w.-]+\.(?:h|hh|hpp|hxx)$/i.test(header) && files?.has(header)) {
        lines.push('#include "' + header + '"');
      }
    }
  }
  return lines.join("\n") + "\n";
}
