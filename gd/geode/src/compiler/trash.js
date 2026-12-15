export function migratetrash(path, text) {
  if (path.endsWith("main.cpp") && text.includes("TrashBrowserLayer") && text.includes("Trashcan::get()->trash(level)")) {
    return text.replace(/^    \$override void onDeleteSelected\(CCObject\* sender\) \{[\s\S]*?^    \}\r?\n/m, "");
  }
  if (text.includes("using namespace asp;") && text.includes("Trashcan")) {
    text = text.replace(/(?<!:)\bResult</g, "geode::Result<");
  }
  if (!path.endsWith("Trash.cpp") || !text.includes("Trashcan::saveMetadata()")) return text;
  const directory = /for \(std::filesystem::path (\w+) : file::readDirectory\((.+)\)\.unwrapOrDefault\(\)\) \{/g;
  return text.replace(directory, (_, name, folder) =>
    "for (auto const& entry : file::readDirectory(asp::fs::Path::fromWide(" + folder + ".native())).unwrapOrDefault()) {\n" +
    "        std::filesystem::path " + name + "(entry.native());")
    .replaceAll("dirs::getSaveDir()", "std::filesystem::path(dirs::getSaveDir().native())")
    .replace(/string::pathToString\(([^;]*?\.filename\(\))\)/g, "string::wideToUtf8($1.native())")
    .replace("file::writeString(this->getTrashDir() / METADATA_FILE,",
      "file::writeString(asp::fs::Path::fromWide((this->getTrashDir() / METADATA_FILE).native()),")
    .replace("}).dump());", "}).dump()).mapErr([](auto const& err) { return err.toString(); });")
    .replace("file::createDirectoryAll(path)", "file::createDirectoryAll(asp::fs::Path::fromWide(path.native())).mapErr([](auto const& err) { return err.toString(); })")
    .replace("file::readJson(metadataPath)", "file::readJson(asp::fs::Path::fromWide(metadataPath.native()))");
}
