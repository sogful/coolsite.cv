cmake_minimum_required(VERSION 3.25)
project(bridge LANGUAGES C CXX)
set(CMAKE_CXX_STANDARD 23)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

if(NOT WIN32 OR NOT CMAKE_SIZEOF_VOID_P EQUAL 8)
    message(FATAL_ERROR "the bridge requires Windows x64")
endif()

include(FetchContent)
FetchContent_Declare(wasm3
    GIT_REPOSITORY https://github.com/wasm3/wasm3.git
    GIT_TAG 6b8bcb1e07bf26ebef09a7211b0a37a446eafd52
    SOURCE_SUBDIR source
)
FetchContent_MakeAvailable(wasm3)

add_subdirectory("$ENV{GEODE_SDK}" geode)
if(NOT GEODE_GD_VERSION STREQUAL "2.2091")
    message(FATAL_ERROR "use a Geode SDK for GD 2.2091")
endif()

add_library(bridge SHARED bridge.cpp)
target_compile_definitions(bridge PRIVATE GEODE_MOD_ID="local.geodebridge")
target_link_libraries(bridge PRIVATE geode-sdk m3)
