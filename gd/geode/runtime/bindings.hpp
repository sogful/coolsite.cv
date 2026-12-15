extern "C" int game(int op, int a = 0, int b = 0, int c = 0, int d = 0, int e = 0, int f = 0);

namespace std {
    template<class t> t clamp(t value, t low, t high) {
        return value < low ? low : value > high ? high : value;
    }

    struct string_view {
        const char* text;
        string_view(const char* value) : text(value) {}
        unsigned size() const {
            unsigned length = 0;
            while (text[length]) ++length;
            return length;
        }
    };
}

namespace geode {
    namespace prelude {}
    namespace cast {
        template<class t, class u> t modify_cast(u* value) { return static_cast<t>(value); }
    }
}

namespace utils::string {
    bool startsWith(std::string_view input, const char* prefix) {
        for (unsigned i = 0; prefix[i]; i++) {
            if (prefix[i] != input.text[i]) return false;
        }
        return true;
    }
}

/*//////////////////////////////////////////////////////////////////////*/

struct Mod {
    static Mod* get() {
        static Mod mod;
        return &mod;
    }

    template<class t> t getSettingValue(const char* name) = delete;
};

template<> inline bool Mod::getSettingValue<bool>(const char* name) {
    return game(11, int(name));
}

struct Keybind {};
struct KeybindSettingPressedEventV3 {
    const char* name;
    KeybindSettingPressedEventV3(Mod*, const char* key) : name(key) {}
};

struct CCBool {
    static bool create(bool value) { return value; }
};

const char* operator""_spr(const char* name, __SIZE_TYPE__) { return name; }

struct CCNode;
struct CCArray {
    int parent;
    int count() { return game(24, parent); }
    CCNode* objectAtIndex(int index);
};

struct CCNode {
    int handle = 0;
    CCArray children{};
    CCArray* getChildren() {
        children.parent = handle;
        return &children;
    }
    int getChildrenCount() { return game(24, handle); }
    int getZOrder() { return game(26, handle); }
    void setVisible(bool value) { game(27, handle, value); }
    void setUserObject(const char* key, bool value) { game(31, handle, int(key), value); }
};

struct CCLabelBMFont : CCNode {
    const char* getString() {
        static char text[1025];
        for (int i = 0; i < 1024; i++) {
            text[i] = char(game(29, handle, i));
            if (!text[i]) break;
        }
        return text;
    }
};

static CCLabelBMFont nodes[4097];
static CCNode ui;
static CCNode* node(int handle) {
    if (handle <= 0 || handle > 4096) return nullptr;
    if (game(32, handle)) return &ui;
    nodes[handle].handle = handle;
    return &nodes[handle];
}

CCNode* CCArray::objectAtIndex(int index) { return node(game(25, parent, index)); }
CCNode* getChildBySpriteFrameName(CCNode* parent, const char* name) {
    return node(game(30, parent->handle, int(name)));
}
template<class t> t typeinfo_cast(CCNode*) = delete;
template<> inline CCLabelBMFont* typeinfo_cast<CCLabelBMFont*>(CCNode* value) {
    return value && game(28, value->handle) ? static_cast<CCLabelBMFont*>(value) : nullptr;
}

/*//////////////////////////////////////////////////////////////////////*/

struct stars {
    int value() const { return game(5); }
};

enum class GJLevelType { Other, Main };
struct GJGameLevel {
    stars m_stars;
    int m_dailyID;
    bool m_gauntletLevel;
    GJLevelType m_levelType;
    bool isPlatformer() { return game(3); }
    int getNormalPercent() { return game(6); }
};

struct GameStatsManager {
    static GameStatsManager* sharedState() {
        static GameStatsManager manager;
        return &manager;
    }
    int getAwardedCurrencyForLevel(GJGameLevel*) { return game(14); }
    int getAwardedDiamondsForLevel(GJGameLevel*) { return game(15); }
};

template<int read, int write> struct counter {
    operator int() const { return game(read); }
    void operator=(int value) { game(write, value); }
};

static void (*onkey)(bool, bool) = nullptr;
static GJGameLevel leveldata;

struct PlayLayer : CCNode {
    GJGameLevel* m_level = &leveldata;
    CCNode* m_uiLayer = &ui;
    bool m_isPracticeMode, m_isTestMode, m_isPlatformer, m_endChecked;
    counter<18, 16> m_orbs;
    counter<19, 17> m_diamonds;
    bool init(GJGameLevel*, bool) { return true; }
    void togglePracticeMode(bool value) {
        game(12, value);
        m_isPracticeMode = game(1);
    }
    int getCurrentPercentInt() { return game(10); }
    void showNewBest(bool rewards, int orbs, int diamonds, bool d, bool e, bool f) {
        game(20, rewards, orbs, diamonds, d, e, f);
    }
    template<class callback> void addEventListener(KeybindSettingPressedEventV3 event, callback fn) {
        static callback listener = fn;
        onkey = [](bool down, bool repeat) { listener(Keybind{}, down, repeat, 0.0); };
        game(13, int(event.name));
    }
    void refresh() {
        handle = game(22);
        ui.handle = game(23);
        m_isPracticeMode = game(1);
        m_isTestMode = game(2);
        m_isPlatformer = game(3);
        m_endChecked = game(4);
        m_level->m_dailyID = game(8);
        m_level->m_gauntletLevel = game(9);
        m_level->m_levelType = game(7) ? GJLevelType::Main : GJLevelType::Other;
    }
};

struct EndLevelLayer {
    PlayLayer* m_playLayer;
    void customSetup() { game(21); }
};
