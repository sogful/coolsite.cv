const decoder = new TextDecoder();

export async function preparerotation(files, signal, id) {
  if (id !== "techstudent10.creation_rotation") return null;
  const script = decoder.decode(files.get("CMakeLists.txt"));
  if (!script.includes("machinezone/IXWebSocket#dc8807e") || !script.includes("TechStudent10/mbedtls#4d80dd5") ||
      !/USCiLab\/cereal\s+GIT_TAG\s+22a1b36/.test(script)) return null;
  const url = new URL("../../runtime/deps/rotation.zip", import.meta.url);
  const response = await fetch(url, {signal});
  if (!response.ok) throw new Error("couldn't load the networking library..");
  const zip = await JSZip.loadAsync(await response.arrayBuffer(), {checkCRC32: true});
  const result = {headers: new Map(), libraries: new Map(), resources: new Map()};
  for (const [path, entry] of Object.entries(zip.files)) {
    if (entry.dir) continue;
    signal.throwIfAborted();
    const group = path.endsWith(".lib") ? "libraries" : path.startsWith("licenses/") ? "resources" : "headers";
    result[group].set(path, await entry.async("uint8array"));
  }
  return result;
}

/*//////////////////////////////////////////////////////////////////////*/

const verification = `        if (packet.botAccID <= 0 || packet.code.empty()) return;
        geode::createQuickPopup("Creation Rotation",
            fmt::format("copy the verification code and open account <cy>{}</c>? send the code as the message title and put <cg>Creation Rotation Identity Verification</c> in the body.", packet.botAccID),
            "cancel", "copy & open",
            [account = packet.botAccID, code = std::move(packet.code)](auto, bool open) {
                if (!open) return;
                auto profile = ProfilePage::create(account, false);
                if (!profile || !geode::utils::clipboard::write(code)) {
                    FLAlertLayer::create("Creation Rotation", "couldn't prepare verification..", "ok")->show();
                    return;
                }
                geode::createQuickPopup("Creation Rotation", "sent the verification message?",
                    "cancel", "verify", [](auto, bool verify) {
                        if (verify) NetworkManager::get().send(VerifyAuthPacket::create(cr::utils::createAccountType()));
                    });
                profile->show();
            });`;

/*//////////////////////////////////////////////////////////////////////*/

export function migraterotation(path, text, id) {
  if (id !== "techstudent10.creation_rotation") return text;
  if (path === "src/managers/AuthManager.cpp") {
    return text.replace(/        auto glm = GameLevelManager::sharedState\(\);\s*glm->m_uploadMessageDelegate = this;\s*glm->uploadUserMessage\([\s\S]*?\);/, verification);
  }
  if (path === "src/network/manager.hpp") {
    return text.replace(/#undef _WINSOCKAPI_\s*#include <ixwebsocket\/IXNetSystem.h>/,
      "#define IXWEBSOCKET_USE_TLS\n#define IXWEBSOCKET_USE_MBED_TLS\nnamespace ix { bool initNetSystem(); bool uninitNetSystem(); }")
      .replace(/(ZipUtils::ccDeflateMemory\([^;]+?&compressedData)\s*\)/, "$1, 6)");
  }
  if (path === "src/managers/SwapManager.cpp") return text.replace("#include <matjson/reflect.hpp>", "");
  if (path === "src/layers/ChatPanel.cpp") return text.replace(/(TextArea::create\([^;]+?false)(\s*\);)/, "$1, 0$2");
  if (path === "src/layers/LobbySettings.cpp") return text.replace("getInputNode()->setAllowedChars(filter)", "setFilter(filter)");
  return text;
}
