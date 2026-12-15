#include <Geode/Geode.hpp>
#include <Geode/modify/PlayLayer.hpp>
#include <Geode/modify/EndLevelLayer.hpp>
#include <Geode/utils/file.hpp>
#include <wasm3.h>
#include <array>

using namespace geode::prelude;

namespace {
    struct frame {
        PlayLayer* layer;
        EndLevelLayer* end = nullptr;
        std::vector<CCNode*> nodes;
        bool forwarded = false;

        int handle(CCNode* node) {
            if (!node || nodes.size() >= 4096) return 0;
            nodes.push_back(node);
            return static_cast<int>(nodes.size());
        }

        CCNode* node(unsigned index) {
            return index && index <= nodes.size() ? nodes[index - 1] : nullptr;
        }
    };

    struct instance {
        IM3Environment env = nullptr;
        IM3Runtime vm = nullptr;
        IM3Function dispatch = nullptr;
        ByteVector bytes;
        frame* current = nullptr;
        std::string keybind;

        ~instance() {
            if (vm) m3_FreeRuntime(vm);
            if (env) m3_FreeEnvironment(env);
        }

        bool check(M3Result error) {
            if (!error) return true;
            log::error("mod runtime failed with {}", error);
            dispatch = nullptr;
            return false;
        }

        void load();
        void call(frame& context, int event, int a = 0, int b = 0, int c = 0, int d = 0, int e = 0, int f = 0) {
            if (!dispatch || current) return;
            current = &context;
            check(m3_CallV(dispatch, event, a, b, c, d, e, f));
            current = nullptr;
        }
    };

    instance guest;

    /*//////////////////////////////////////////////////////////////////////*/

    m3ApiRawFunction(invoke) {
        m3ApiReturnType(int);
        m3ApiGetArg(int, op);
        m3ApiGetArg(int, a);
        m3ApiGetArg(int, b);
        m3ApiGetArg(int, c);
        m3ApiGetArg(int, d);
        m3ApiGetArg(int, e);
        m3ApiGetArg(int, f);
        auto& state = *static_cast<instance*>(m3_GetUserData(runtime));
        if (!state.current) m3ApiTrap("missing game context");
        auto& context = *state.current;
        auto layer = context.layer;
        auto level = layer->m_level;
        auto text = [&](unsigned offset) -> std::string {
            auto size = m3_GetMemorySize(runtime);
            if (offset >= size) return {};
            auto start = static_cast<char*>(_mem) + offset;
            auto end = static_cast<char*>(memchr(start, 0, std::min(1024u, size - offset)));
            return end ? std::string(start, end) : std::string();
        };
        auto node = context.node(a);
        switch (op) {
            case 1: m3ApiReturn(layer->m_isPracticeMode);
            case 2: m3ApiReturn(layer->m_isTestMode);
            case 3: m3ApiReturn(level->isPlatformer());
            case 4: m3ApiReturn(layer->m_endChecked);
            case 5: m3ApiReturn(level->m_stars.value());
            case 6: m3ApiReturn(level->getNormalPercent());
            case 7: m3ApiReturn(level->m_levelType == GJLevelType::Main);
            case 8: m3ApiReturn(level->m_dailyID.value());
            case 9: m3ApiReturn(level->m_gauntletLevel);
            case 10: m3ApiReturn(layer->getCurrentPercentInt());
            case 11: m3ApiReturn(Mod::get()->getSettingValue<bool>(text(a)));
            case 12: layer->togglePracticeMode(a != 0); break;
            case 13: state.keybind = text(a); break;
            case 14: m3ApiReturn(GameStatsManager::sharedState()->getAwardedCurrencyForLevel(level));
            case 15: m3ApiReturn(GameStatsManager::sharedState()->getAwardedDiamondsForLevel(level));
            case 16: layer->m_orbs = a; break;
            case 17: layer->m_diamonds = a; break;
            case 18: m3ApiReturn(layer->m_orbs);
            case 19: m3ApiReturn(layer->m_diamonds);
            case 20:
                if (!context.end && !context.forwarded) {
                    context.forwarded = true;
                    layer->PlayLayer::showNewBest(a, b, c, d, e, f);
                }
                break;
            case 21:
                if (context.end && !context.forwarded) {
                    context.forwarded = true;
                    context.end->EndLevelLayer::customSetup();
                }
                break;
            case 22: m3ApiReturn(context.handle(layer));
            case 23: m3ApiReturn(context.handle(layer->m_uiLayer));
            case 24: m3ApiReturn(node ? node->getChildrenCount() : 0);
            case 25:
                if (node && b >= 0 && static_cast<unsigned>(b) < node->getChildrenCount()) {
                    m3ApiReturn(context.handle(static_cast<CCNode*>(node->getChildren()->objectAtIndex(b))));
                }
                break;
            case 26: m3ApiReturn(node ? node->getZOrder() : 0);
            case 27: if (node) node->setVisible(b); break;
            case 28: m3ApiReturn(node && typeinfo_cast<CCLabelBMFont*>(node));
            case 29:
                if (auto label = typeinfo_cast<CCLabelBMFont*>(node)) {
                    auto str = label->getString();
                    if (str && b >= 0 && b < 1024 && b < strlen(str)) {
                        m3ApiReturn(str[b]);
                    }
                }
                break;
            case 30:
                if (node) {
                    m3ApiReturn(context.handle(getChildBySpriteFrameName(node, text(b).c_str())));
                }
                break;
            case 31:
                if (node) node->setUserObject(fmt::format("{}/{}", Mod::get()->getID(), text(b)), CCBool::create(c));
                break;
            case 32: m3ApiReturn(node == layer->m_uiLayer);
            default: m3ApiTrap("unknown game operation");
        }
        m3ApiReturn(0);
    }

    void instance::load() {
        auto data = file::readBinary(Mod::get()->getTempDir() / "logic.wasm");
        if (!data) {
            log::error("could not read logic.wasm");
            return;
        }
        bytes = std::move(data).unwrap();
        env = m3_NewEnvironment();
        if (!env) return;
        vm = m3_NewRuntime(env, 256 * 1024, this);
        if (!vm) return;
        IM3Module module = nullptr;
        if (!check(m3_ParseModule(env, &module, bytes.data(), static_cast<uint32_t>(bytes.size())))) return;
        if (!check(m3_LoadModule(vm, module))) {
            m3_FreeModule(module);
            return;
        }
        if (!check(m3_LinkRawFunction(module, "env", "game", "i(iiiiiii)", invoke))) return;
        if (!check(m3_CompileModule(module))) return;
        if (!check(m3_FindFunction(&dispatch, vm, "dispatch"))) return;
        log::info("loaded compiled mod logic");
    }
}

/*//////////////////////////////////////////////////////////////////////*/

$execute {
    guest.load();
}

class $modify(bridgeplay, PlayLayer) {
    bool init(GJGameLevel* level, bool useobjects) {
        if (!PlayLayer::init(level, useobjects)) return false;
        frame context{this};
        guest.keybind.clear();
        guest.call(context, 1, useobjects);
        if (!guest.keybind.empty()) {
            this->addEventListener(KeybindSettingPressedEventV3(Mod::get(), guest.keybind),
                [this](Keybind const&, bool down, bool repeat, double timestamp) {
                    frame context{this};
                    guest.call(context, 4, down, repeat);
                });
        }
        return true;
    }

    void showNewBest(bool rewards, int orbs, int diamonds, bool d, bool e, bool f) {
        frame context{this};
        guest.call(context, 2, rewards, orbs, diamonds, d, e, f);
        if (!context.forwarded) PlayLayer::showNewBest(rewards, orbs, diamonds, d, e, f);
    }
};

class $modify(bridgeend, EndLevelLayer) {
    void customSetup() {
        frame context{m_playLayer, this};
        if (m_playLayer) guest.call(context, 3);
        if (!context.forwarded) EndLevelLayer::customSetup();
    }
};
