#pragma once
#include <Geode/Geode.hpp>

namespace StatsDisplayAPI {
    inline cocos2d::CCNode* getNewItem(std::string id, cocos2d::CCNode* icon, int count, float scale = 0.5f) {
        auto item = cocos2d::CCMenu::create();
        item->setID(id + "-container");
        item->setContentSize({0, 0});
        icon->setScale(scale);
        icon->setID(id + "-icon");
        icon->setPosition({0, 0});
        item->addChild(icon);

        auto text = cocos2d::CCLabelBMFont::create(std::to_string(count).c_str(), "bigFont.fnt");
        text->setAnchorPoint({1, 0.5f});
        text->setPosition({-12, 0.5f});
        text->setScale(0.34f);
        text->setID(id + "-label");
        item->addChild(text);
        return item;
    }
}
