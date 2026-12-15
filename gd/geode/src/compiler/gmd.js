export function migrategmd(path, text) {
  if (!/(?:^|\/)(?:GMD|Lists)\.cpp$/.test(path) || !text.includes("using namespace gmd;")) return text;
  const convert = "asp::fs::Path::fromWide($2.native())";
  text = text.replace(/(file::(?:readString|readBinary|writeBinary|Unzip::create)|zip\.addFrom)\((m_path|m_impl->path|songTargetPath|path)(?=[,)])/g,
    "$1(" + convert);
  text = text.replace(/(file::readString\([^;]+?\.mapErr\(\[this\]\()std::string err/g, "$1auto const& err");
  text = text.replace(/(file::(?:writeBinary|readBinary)\(asp::fs::Path::fromWide\(\w+\.native\(\)\)(?:, data)?\))(?=\);)/g,
    '$1.mapErr([](auto const& err) { return fmt::format("{}", err); })');
  return text.replace(/(ZipUtils::ccDeflateMemory\([^;]*?&zippedData)\s*\)/g, "$1, 6)");
}
