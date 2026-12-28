function replay(text) {
  if (!text.includes("nlohmann::json _progresses;")) return text;
  return text.replace('#include "json/single_include/nlohmann/json.hpp"', "#include <matjson.hpp>\n#include <fstream>")
    .replace("nlohmann::json _progresses;", `matjson::Value _progresses;
static bool writable = true;

static void loadattempts(std::istream& stream) {
    auto result = matjson::parse(stream);
    writable = result.isOk() && result.unwrap()["attempts"].isArray();
    if (writable) {
        for (auto const& row : result.unwrap()["attempts"]) {
            if (!row.isArray() || row.size() < 3) {
                writable = false;
                break;
            }
        }
    }
    if (writable) _progresses = std::move(result).unwrap();
    else _progresses["attempts"] = matjson::Value::array();
}`)
    .replaceAll("_progresses = nlohmann::json::parse(f);", "loadattempts(f);")
    .replace('_progresses["attempts"] = nlohmann::json::array();', 'writable = true;\n\t\t\t_progresses = matjson::Value();\n\t\t\t_progresses["attempts"] = matjson::Value::array();')
    .replaceAll("nlohmann::json", "matjson::Value")
    .replaceAll("Mod::get()->getSaveDir().generic_string()", "std::filesystem::path(Mod::get()->getSaveDir().native()).generic_string()")
    .replace(/(obj\[\d\])\.get<(float|int|double)>\(\)/g, "$1.as<$2>().unwrapOr(0)")
    .replaceAll("attempt.push_back(", "attempt.push(")
    .replace('_progresses["attempts"].push_back(attempt);', '_progresses["attempts"].push(std::move(attempt));\n\t\tif (!writable) return;')
    .replace("o << _progresses;", "o << _progresses.dump(matjson::NO_INDENTATION);")
    .replace("return PlayerObject::playerDestroyed(p0);", "return;")
    .replace("if (pllist[i] == nullptr) continue;", "if (!pllist[i]) { ++i; continue; }")
    .replace("if (level && level->m_levelLength == 5) DRSettings::inPlatformer = true;", "DRSettings::inPlatformer = level && level->isPlatformer();")
    .replaceAll("std::string name = level->m_levelName;", 'std::string name = level->m_levelName;\n\t\tfor (auto& c : name) if (c == \'/\' || c == \'\\\\\' || c == \':\') c = \'_\';');
}

/*//////////////////////////////////////////////////////////////////////*/

function deafen(path, text) {
  text = text.replace(/^[ \t]*log::info\("[^"\n]*", (?:paste|DISCORD_ACCESS_TOKEN|DISCORD_REFRESH_TOKEN)\);[ \t]*$/gm, "");
  if (path === "src/main.cpp") {
    return text.replace("menu->addChild(btn);", "if (!menu) return;\n        btn->setID(\"autodeafen-button\"_spr);\n        menu->addChild(btn);");
  }
  if (path === "src/gui.h") return text.replace('TextInput::create(100.f, "%")', 'TextInput::create(80.f, "%")')
    .replace("percentageInput->setWidth(80);", "")
    .replace("clientSecret->setString(paste.c_str());", 'clientSecret->setString(paste.empty() ? "..." : "********");');
  if (path === "src/helpers.h") return text.replace('"&code=" + DISCORD_REFRESH_TOKEN', '"&refresh_token=" + DISCORD_REFRESH_TOKEN');
  if (path === "src/ipc.h") return text.replace("#include <winsock2.h>", "");
  if (path === "src/oauth.cpp") {
    return text.replace("#include <winsock2.h>", "#include <winsock.h>")
      .replace("#include <ws2tcpip.h>", "")
      .replace("addr.sin_addr.s_addr = INADDR_ANY;", "addr.sin_addr.s_addr = htonl(INADDR_LOOPBACK);")
      .replace(/bind\(lsock, \(sockaddr\*\)&addr, sizeof\(addr\)\);\s*listen\(lsock, 1\);/,
        "if (bind(lsock, (sockaddr*)&addr, sizeof(addr)) == SOCKET_ERROR || listen(lsock, 1) == SOCKET_ERROR) {\n        closesocket(lsock);\n        WSACleanup();\n        return;\n    }");
  }
  return text;
}

/*//////////////////////////////////////////////////////////////////////*/

export function migratereplay(path, text, id) {
  if (id === "dogotrigger.deathreplay" && path === "src/main.cpp") return replay(text);
  if (id === "lynxdeer.autodeafen") return deafen(path, text);
  if (id === "prevter.megahack-rebind" && path === "src/main.cpp" && text.includes("sinaps::find<")) {
    throw new Error("this version needs a manual port for your installed Mega Hack build..");
  }
  return text;
}
