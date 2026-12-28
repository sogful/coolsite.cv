const decoder = new TextDecoder();
const encoder = new TextEncoder();

const grouped = {
  "khronophobia.inputs_viewer": "v1.4.1",
  "freakyrobot.deathmarkers": "v1.5.5",
  "logon.betterstats": "v2.0.0",
  "zilko.platformer_ghosts": "v1.2.7",
  "dasshu.better-gauntlets": "v2.0.9",
  "spaghettdev.gd-roulette": "v4.0.5",
  "sabe.persistenceapi": "v1.2.0",
  "zhulis.blitzkrieg": "v2.3.5",
  "arcticwoof.rated_layouts": "v1.0.17"
};

export function groupunits(inputs, sources, id, version) {
  if (!version || grouped[id] !== version) return sources;
  const selected = [];
  let batch = [];
  const locals = new Set();
  function flush() {
    if (batch.length === 1) selected.push(batch[0]);
    if (batch.length > 1) {
      const path = "unity" + selected.length + ".cpp";
      if (inputs.has(path)) throw new Error("duplicate source " + path);
      const util = batch.indexOf("src/cue/Util.cpp");
      if (util > 0) batch.unshift(...batch.splice(util, 1));
      const text = batch.map(file => '#include "' + file + '"\n').join("");
      inputs.set(path, encoder.encode(text));
      selected.push(path);
    }
    batch = [];
    locals.clear();
  }
  for (const path of sources) {
    const source = decoder.decode(inputs.get(path));
    if (!/^src\/(?:\w+\/)*\w+\.cpp$/.test(path) || /^src\/(?:argon\/|rtrp\/|main\.cpp)/.test(path) ||
        /(?:\$(?:on_|execute|register|modify\(\w+\))|__LINE__|__COUNTER__|^\s*#\s*(?:define|undef)\b)/m.test(source)) {
      flush();
      selected.push(path);
    } else {
      const names = [...source.matchAll(/^(?:static|inline|constexpr)\s+(?:[\w:*&<>]+\s+)+(\w+)\s*[(={;]/gm)].map(match => match[1]);
      if (names.some(name => locals.has(name))) flush();
      for (const name of names) locals.add(name);
      batch.push(path);
      if (batch.length === 8) flush();
    }
  }
  flush();
  return selected;
}

export async function largesprite(output, prefix, name, bytes, width, height) {
  const base = prefix + name.slice(0, -4);
  for (const suffix of ["-uhd", "-hd", ""]) {
    if (output.has(base + suffix + ".png")) throw new Error("duplicate sprite " + name);
  }
  const image = await createImageBitmap(new Blob([bytes], {type: "image/png"}), {
    resizeWidth: Math.max(1, Math.floor(width / 2)), resizeHeight: Math.max(1, Math.floor(height / 2)),
    resizeQuality: "high"
  });
  try {
    output.set(base + "-uhd.png", bytes);
    for (const [suffix, divisor] of [["-hd", 2], ["", 4]]) {
      const canvas = new OffscreenCanvas(Math.max(1, Math.floor(width / divisor)), Math.max(1, Math.floor(height / divisor)));
      const context = canvas.getContext("2d");
      context.imageSmoothingQuality = "high";
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      const blob = await canvas.convertToBlob({type: "image/png"});
      output.set(base + suffix + ".png", new Uint8Array(await blob.arrayBuffer()));
      canvas.width = 0;
    }
  } finally {
    image.close();
  }
}

/*//////////////////////////////////////////////////////////////////////*/

export async function preparelarge(files, signal, id) {
  signal.throwIfAborted();
  const path = "src/utils/Version.hpp";
  if (id === "arcticwoof.rated_layouts" && files.has(path + ".in")) {
    const {version} = JSON.parse(decoder.decode(files.get("mod.json")));
    const match = /^v?(\d+)\.(\d+)\.(\d+)/.exec(version);
    if (!match) throw new Error("invalid mod version");
    const text = decoder.decode(files.get(path + ".in"))
      .replaceAll("@RL_VERSION@", match.slice(1).join("."))
      .replaceAll("@RL_VERSION_MAJOR@", match[1])
      .replaceAll("@RL_VERSION_MINOR@", match[2])
      .replaceAll("@RL_VERSION_PATCH@", match[3]);
    files.set(path, encoder.encode(text));
  }
  let library;
  if (id === "spaghettdev.gd-roulette" && decoder.decode(files.get("cmake/rtrp.cmake")).includes("7d1a721893c117aa6ae3cc61d261013852b605ee")) library = "rtrp";
  if (id === "arcticwoof.rated_layouts" && decoder.decode(files.get("CMakeLists.txt")).includes("dankmeme01/cue#211f644")) library = "cue";
  if (library) {
    const response = await fetch(new URL("../../runtime/deps/" + library + ".zip", import.meta.url), {signal});
    if (!response.ok) throw new Error("couldn't load " + library + "..");
    const zip = await JSZip.loadAsync(await response.arrayBuffer(), {checkCRC32: true});
    const notices = new Map();
    for (const [path, entry] of Object.entries(zip.files)) {
      signal.throwIfAborted();
      if (entry.dir) continue;
      if (files.has(path)) throw new Error("duplicate " + library + " file " + path);
      const group = path.startsWith("licenses/") ? notices : files;
      group.set(path, await entry.async("uint8array"));
    }
    return notices;
  }
}

/*//////////////////////////////////////////////////////////////////////*/

function rated(path, text) {
  if (path.endsWith("/TimedCacheEntry.hpp")) {
    return text.replaceAll("inline constexpr ExpiringTimestamp operator+", "inline ExpiringTimestamp operator+");
  }
  if (/\/RL(?:GauntletSelectLayer|SecretLayer1|SpireSelectLevelLayer|NotificationOverlay|NotificationAlert)\.hpp$/.test(path)) {
    return "#pragma once\n" + text;
  }
  if (path.endsWith("/RLSecretLayer1.cpp")) {
    text = text.replaceAll("m_rewardInput->getInputNode()", "m_rewardInput")
      .replaceAll("inputNode->getTextLabel()", "inputNode->getContentLabel()");
  }
  if (path === "src/hook/InfoLayer.cpp") {
    text = text.replace("GJLevelList* list) {", "GJLevelList* list, GJEditorSoundConfig* sound) {")
      .replace("InfoLayer::init(level, score, list)", "InfoLayer::init(level, score, list, sound)")
      .replace("RLReportPopup::create(m_level->m_levelID)", "RLReportPopup::create(m_level)")
      .replace("CCPoint reportPos = vanillaReportButton->getPosition();", "if (!vanillaReportButton) return;\n                    CCPoint reportPos = vanillaReportButton->getPosition();")
      .replace('auto mainMenu = layerRef->getChildByIDRecursive("main-menu");', 'auto mainMenu = vanillaReportButton->getParent();\n                    if (!mainMenu) return;');
  }
  if (path === "src/level/RLReportPopup.hpp") {
    text = text.replace("create(int levelId)", "create(GJGameLevel* level)")
      .replace("int m_levelId = 0;", "Ref<GJGameLevel> m_reportLevel;\n    int m_levelId = 0;");
  }
  if (path === "src/level/RLReportPopup.cpp") {
    text = '#include <Geode/binding/ReportPopup.hpp>\n' + text.replace("RLReportPopup::create(int levelId)", "RLReportPopup::create(GJGameLevel* level)")
      .replace("popup->m_levelId = levelId;", "popup->m_reportLevel = level;\n    popup->m_levelId = level->m_levelID;")
      .replace("GameLevelManager::get()->hasReportedLevel(m_levelId)", "GameLevelManager::get()->m_reportedLevels->objectForKey(GameLevelManager::get()->getReportKey(m_levelId))")
      .replace(/Ref<RLReportPopup> self = this;\s*if \(!glm->hasReportedLevel[\s\S]*?\}\s*else \{/,
        "if (!glm->m_reportedLevels->objectForKey(glm->getReportKey(m_levelId))) {\n        if (auto report = ReportPopup::createForLevel(m_reportLevel.data())) report->show();\n    } else {");
  }
  if (path === "src/main.cpp") {
    text = text.replace("utils::string::pathToString(path)", "path")
      .replace("path.filename().string()", "std::filesystem::path(path.native()).filename().string()");
  }
  if (path.endsWith("/LazyNameplate.cpp")) {
    text = text.replace(/lazy->loadFromFile\((cachePath|path),/g, "lazy->loadFromFile(asp::fs::Path::fromWide($1.native()),");
  }
  text = text.replaceAll("return dirs::getModsSaveDir() / Mod::get()->getID()", "return std::filesystem::path((dirs::getModsSaveDir() / Mod::get()->getID()).native())")
    .replace(/utils::string::pathToString\((savePath|cachePath)\)/g, "$1")
    .replaceAll("utils::string::pathToString(path)", "asp::fs::Path::fromWide(path.native())");
  if (path.endsWith("/RLData.cpp")) {
    text = text.replace(/file::(Zip|Unzip)::create\(path\)/g, "file::$1::create(asp::fs::Path::fromWide(path.native()))");
  }
  if (path.endsWith("/RLNameplateSubmitPopup.hpp")) text = text.replace("std::filesystem::path m_pickedPath", "asp::fs::Path m_pickedPath");
  if (path.endsWith("/RLNameplateSubmitPopup.cpp")) {
    text = text.replace("path.extension().string()", 'std::string(".") + std::string(path.extension().value_or(""))')
      .replace("m_pickedPath.empty()", "m_pickedPath.native().empty()");
  }
  if (path.endsWith("/RLNetworkUtils.hpp")) text = text.replace("std::string_view getBaseURL();", "std::string getBaseURL();");
  if (path.endsWith("/RLNetworkUtils.cpp")) {
    text = '#include "argon/Web.hpp"\n' + text.replace(/std::string_view rl::getBaseURL\(\) \{[\s\S]*?if \(ret\.size\(\) > 34\) ret = ret\.substr\(0, 34\);/,
      "std::string rl::getBaseURL() {\n    auto ret = argon::web::getBaseServerUrl();")
      .replace(/(file::(?:readString|writeStringSafe)\()path\b/g, "$1asp::fs::Path::fromWide(path.native())");
  }
  if (path.endsWith("/hook/PlayLayer.cpp")) {
    text = text.replace(", dontCreateObjects={}", "").replace(/useReplay,\s+dontCreateObjects\);/, "useReplay);");
  }
  if (path.endsWith("/RLShopLayer2.hpp")) {
    text = text.replace("<gtl/bit_vector.hpp>", "<vector>").replace("gtl::bit_vector m_loaded;", "std::vector<bool> m_loaded;");
  }
  if (path.endsWith("/RLShopLayer2.cpp")) {
    text = text.replaceAll("m_loaded.set(page);", "m_loaded[page] = true;").replaceAll("m_loaded.test(page)", "m_loaded[page]")
      .replace("m_pagesNode->togglePageIndicators(/*visible=*/false);", "m_pagesNode->m_dotsVisible = false;\n        if (m_pagesNode->m_dots) m_pagesNode->setDotScale(0.f);");
  }
  return text;
}

function requests(path, text) {
  if (path.endsWith("/ListFetcher.hpp")) {
    return text.replace("#include <Geode/loader/Event.hpp>", "#include <Geode/utils/async.hpp>")
      .replaceAll("geode::EventListener<geode::utils::web::WebTask>", "geode::async::TaskHolder<geode::utils::web::WebResponse>");
  }
  if (path.endsWith("/ListFetcher.cpp")) {
    text = text.replace(/m_(main|secondary)_listener\.bind\(\[&\]\(web::WebTask::Event\* e\) \{\s*if \(web::WebResponse\* res = e->getValue\(\)\)/g,
      "auto receive = [&](web::WebResponse response) {\n        auto res = &response;\n        if (!res->error())")
      .replaceAll("else if (e->isCancelled())", "else")
      .replaceAll("Request was cancelled.", "Request failed.")
      .replace(/\}\);\s*auto req = web::WebRequest\(\)/g, "};\n    auto req = web::WebRequest()")
      .replace(/(m_(?:main|secondary)_listener)\.setFilter\(req\);/g, "$1.spawn(std::move(req), std::move(receive));")
      .replace(/\.post\((GJ_\w+_URL)\)/g, ".post(std::string($1))");
  }
  if (path.endsWith("/WebRequestQueue.hpp")) text = text.replace("web::WebTask", "web::WebFuture");
  if (path.endsWith("/WebRequestQueue.cpp")) {
    text = text.replace("#include \"WebRequestQueue.hpp\"", "#include \"WebRequestQueue.hpp\"\n#include <Geode/utils/async.hpp>\n#include <arc/time/Sleep.hpp>")
      .replace(/static bool hasSlept = false;[\s\S]*?(?=\r?\n\})/, `if (m_requests.empty()) return;
    auto [task, callback] = std::move(m_requests.front());
    m_requests.pop();
    geode::async::spawn(std::move(task), [this, callback = std::move(callback)](web::WebResponse response) {
        callback(&response);
        geode::async::spawn(arc::sleepFor(asp::Duration::fromMillis(m_sleep_time)), [this] { this->flush(); });
    });`);
  }
  return text;
}

/*//////////////////////////////////////////////////////////////////////*/

const timestamp = Math.floor(Date.now() / 1000);

function roulette(path, text) {
  if (path === "include/rtrp/static_string.hpp") {
    return text.replace(/constexpr std::size_t total_length = \(\[\][\s\S]*?\+ 1;/,
      "constexpr std::size_t total_length = ((sizeof(Args) - 1) + ...) + 1;");
  }
  if (path.startsWith("src/listfetcher/")) text = requests(path, text);
  if (path === "src/utils/utils.hpp") text = text.replace("auto tm_local = fmt::localtime(timeNow);", "std::tm tm_local{};\n\t\t\tlocaltime_s(&tm_local, &timeNow);");
  if (path === "src/managers/CacheManager.cpp" || path === "src/managers/DataManager.hpp") {
    text = text.replaceAll("geode::Mod::get()->getSaveDir()", "std::filesystem::path(geode::Mod::get()->getSaveDir().native())");
  }
  text = text.replace(/^#include "(CacheManager|DataManager|RouletteManager)\.hpp"/gm, '#include "managers/$1.hpp"')
    .replace(/^#include "(GameState|GameTimer|SingletonBase|constants|utils)\.hpp"/gm, '#include "utils/$1.hpp"')
    .replaceAll("ROULETTE_BUILD_TIMESTAMP", String(timestamp));
  return text.replace(/(\bkeyDown\((?:cocos2d::)?enumKeyCodes(?: key)?)\)/g, "$1, double)")
    .replace(/(20\.f, false)(\s*\);)/g, "$1, 0$2")
    .replace("registerForcePrio(this, 2);", "registerForcePrio(this, 2, 0);");
}

const members = {
  "src/hooks/EffectManagerState.cpp": {
    "m_unkVecCAState": "m_colorActions",
    "m_unkVecPulseEffectAction": "m_pulseActions"
  },
  "src/hooks/KeyframeObject.cpp": {
    "m_unk188": "m_positionDelta",
    "m_unk190": "m_position"
  },
  "src/hooks/GJGameState.cpp": {
    "m_unkPoint1": "m_cameraOffsetTarget",
    "m_unkPoint2": "m_lastCameraTarget",
    "m_unkPoint3": "m_lastCameraOffset",
    "m_unkPoint4": "m_cameraDeltaPosition",
    "m_unkPoint5": "m_staticCameraStart",
    "m_unkPoint6": "m_staticCameraPosition",
    "m_unkPoint7": "m_staticCameraTarget",
    "m_unkPoint8": "m_staticExitOffset",
    "m_unkPoint9": "m_appliedStaticExitOffset",
    "m_unkPoint10": "m_staticStartVelocity",
    "m_unkPoint11": "m_staticCameraDuration",
    "m_unkPoint12": "m_staticTransitionProgress",
    "m_unkPoint13": "m_lastStaticTransitionProgress",
    "m_unkPoint14": "m_staticFollowEasing",
    "m_unkPoint15": "m_staticFollow",
    "m_unkPoint16": "m_staticFollowGroup",
    "m_unkPoint17": "m_staticCameraActive",
    "m_unkPoint18": "m_staticExitPending",
    "m_unkPoint19": "m_staticExitDuration",
    "m_unkPoint20": "m_staticExitEasingRate",
    "m_unkPoint21": "m_staticExitEasing",
    "m_unkPoint22": "m_staticSmoothVelocity",
    "m_unkPoint23": "m_staticSmoothVelocityMod",
    "m_unkPoint24": "m_staticExitStartOffset",
    "m_unkPoint26": "m_internalCameraOffset",
    "m_unkPoint27": "m_internalCameraOffsetTarget",
    "m_unkPoint28": "m_lastInternalCameraOffsetTarget",
    "m_unkPoint30": "m_snapInternalCameraOffset",
    "m_unkDouble3": "m_bestTime",
    "m_unkVecFloat1": "m_positionHistory",
    "m_unkPoint32": "m_lastCameraEase",
    "m_cameraPosition2": "m_cameraLastPosition",
    "m_unkPoint34": "m_cameraShakeOffset",
    "m_unkMapPairGJGameEventIntVectorEventTriggerInstance": "m_gameEventTriggers",
    "m_unkMapPairGJGameEventIntInt": "m_gameEventCounts",
    "m_unkUMap8": "m_sfxTriggerChannels"
  },
  "src/hooks/PlayerCheckpoint.cpp": {
    "m_slopeFlipGravityRelated": "m_slopeIsDownhill",
    "m_isBallRotating2": "m_ballSpinning",
    "m_padRingRelated": "m_ringJumpedSincePress",
    "m_maybeIsFalling": "m_hasStartedFalling",
    "m_isOnGround3": "m_landedSinceFlip",
    "m_ringJumpRelated": "m_usedRingThisStep",
    "m_ringRelatedSet": "m_usedRings",
    "m_maybeSpriteRelated": "m_specialGroundHit",
    "m_landParticleRelatedY": "m_landParticlesGravityY",
    "m_unk3d0": "m_lastSlopeSnapY",
    "m_unk3e0": "m_lastSlopeSnapAtFarEdge",
    "m_unk3e1": "m_lastSlopeSnapAtNearEdge",
    "m_stateRingJump2": "m_statePreJump",
    "m_maybeTouchedBreakableBlock": "m_brokeBlockSincePress",
    "m_maybeUpsideDownSlope": "m_slopeResnapped",
    "m_reverseRelated": "m_reverseCooldown",
    "m_maybeReverseAcceleration": "m_reverseSyncStep",
    "m_xVelocityRelated2": "m_ballRollSpeed",
    "m_isOnGround2": "m_touchingGround",
    "m_platformerVelocityRelated": "m_decelerationRamp",
    "m_maybeIsBoosted": "m_isRising",
    "m_scaleXRelatedTime": "m_lastGroundXDeltaTime",
    "m_yVelocityRelated3": "m_diagonalYStep",
    "m_maybeStateForce2": "m_stateNoWallPush",
    "m_scaleXRelated": "m_platformXMove",
    "m_maybeHasStopped": "m_hasPlatformMomentum",
    "m_xVelocityRelated": "m_platformMomentum",
    "m_maybeSlopeForce": "m_slopeSpeedBonus",
    "m_physDeltaRelated": "m_platformRideTime",
    "m_isOnGround4": "m_wasTouchingGround",
    "m_maybeSlidingTime": "m_slopeJumpCount",
    "m_maybeSlidingStartTime": "m_slopeJumpResetTime",
    "m_platformerMovingLeft": "m_forcedSlideLeft",
    "m_platformerMovingRight": "m_forcedSlideRight",
    "m_isSlidingRight": "m_lastSlideLeft",
    "m_maybeChangedDirectionAngle": "m_slideSlopeAngle",
    "m_jumpPadRelated": "m_touchedForceIds"
  }
};

function persistence(path, text) {
  if (path.endsWith("/cocos2d/CCNode.cpp")) return text.replaceAll("m_bUnkBool2", "m_bDisableScheduling");
  if (path.endsWith("/DynamicObjectAction.cpp")) {
    return text.replace("offsetof(PADynamicObjectAction,m_gameObject8)", "offsetof(PADynamicObjectAction,m_maxYObject)");
  }
  if (!Object.hasOwn(members, path)) return text;
  if (path.endsWith("/PlayerCheckpoint.cpp")) {
    text = text.replaceAll("unk_584", "m_slopeCenterOffset")
      .replace(/i_stream >> o_value\.(?:m_stateUnk2?|m_stateNoStick[XY]);/g, "{ unsigned char ignored{}; i_stream >> ignored; }")
      .replace(/o_stream << i_value\.(?:m_stateUnk2?|m_stateNoStick[XY]);/g, "{ unsigned char ignored{}; o_stream << ignored; }")
      .replace(/^\s*log::info\(.+, (?:m_stateUnk2?|m_stateNoStick[XY])\);/gm, "");
  }
  const mapping = members[path];
  return text.replace(/\bm_\w+\b/g, name => mapping[name] ?? name);
}

/*//////////////////////////////////////////////////////////////////////*/

function blitzkrieg(path, text) {
  if (path.endsWith("/GlobalStore.cpp")) {
    text = text.replace('return Mod::get()->getSaveDir() / "profiles";', 'return std::filesystem::path((Mod::get()->getSaveDir() / "profiles").native());')
      .replace("std::filesystem::exists(indexPath)", "std::filesystem::exists((indexPath))")
      .replace(/(file::(?:readJson|writeStringSafe)\(\s*)(getProfilePath\([^)]+\)|getProfilesDir\(\) \/\s*"index.json")/g,
        "$1asp::fs::Path::fromWide(($2).native())");
  }
  return text.replace(/\bNewsItem\b(?!\.hpp)/g, "blitznewsitem")
    .replace("readFileToString(*path)", "readFileToString(std::filesystem::path(path->native()))")
    .replace(/(?<!")\bStartPosLayer\b/g, "blitzstartposlayer")
    .replace(/geode::utils::string::pathToString\((sfx\w+Path)\)/g, "$1.string()")
    .replace("CreateProfilePopup::onBtn2", "CreateProfilePopup::onClose")
    .replace("m_title->limitLabelWidth(", "m_title->setLimitLabelWidth(")
    .replace("getInputNode()->setLabelPlaceholderScale(", "setPlaceholderScale(")
    .replace("getInputNode()->setMaxLabelScale(", "setFontScale(")
    .replaceAll("getInputNode()->setMaxLabelLength(", "setMaxCharCount(");
}

export function migratelarge(path, text, id) {
  if (id === "arcticwoof.rated_layouts") return rated(path, text);
  if (id === "spaghettdev.gd-roulette") return roulette(path, text);
  if (id === "zhulis.blitzkrieg") return blitzkrieg(path, text);
  if (id === "sabe.persistenceapi") return persistence(path, text);
  return text;
}
