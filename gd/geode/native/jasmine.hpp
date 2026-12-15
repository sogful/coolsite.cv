#pragma once
#include <Geode/Geode.hpp>

namespace jasmine::setting {
    template <typename value>
    value getValue(std::string key) {
        return geode::Mod::get()->getSettingValue<value>(key);
    }
}

namespace jasmine::hook {
    template <typename collection>
    void modify(collection& hooks, std::string name, std::string key) {
        auto found = hooks.find(name);
        if (found == hooks.end()) return;
        auto hook = found->second;
        hook->setAutoEnable(setting::getValue<bool>(key));
        geode::listenForSettingChanges<bool>(key, [hook](bool enabled) {
            auto result = enabled ? hook->enable() : hook->disable();
            if (result.isErr()) geode::log::error("could not update {} hook", hook->getDisplayName());
        });
    }
}
