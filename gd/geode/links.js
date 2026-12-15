import {inspect, modid, version} from "./archive.js";
import {readrepo, releaseasset} from "./github.js";

const maxpackage = 256 * 1024 * 1024;
const invalid = "enter a Geode mod page, a direct .geode link or a GitHub repository.";

function indexlink(id, release) {
  if (!modid.test(id) || id.length > 128) throw new Error("invalid Geode mod id.");
  if (release === "latest") release = null;
  if (release && !version.test(release)) throw new Error("invalid Geode release version.");
  return {kind: "index", id, release: release?.replace(/^v/i, "")};
}

export function parselink(value) {
  const trimmed = value.trim();
  const normalized = /^(?:www\.|api\.|cdn\.)?(?:github\.com|geode-sdk\.org)\//i.test(trimmed)
    ? "https://" + trimmed : trimmed;
  let url;
  let parts;
  try {
    url = new URL(normalized);
    parts = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
  } catch {
    throw new Error(invalid);
  }
  if (!["https:", "http:"].includes(url.protocol) || url.username || url.password) throw new Error(invalid);
  url.hash = "";
  const [first, second, third, fourth, fifth, sixth] = parts;
  const host = url.host.replace(/^www\./, "");
  if (host === "geode-sdk.org" && first === "mods" && parts.length === 2) {
    return indexlink(second, url.searchParams.get("version"));
  }
  if (host === "api.geode-sdk.org" && first === "v1" && second === "mods" &&
      (parts.length === 3 || fourth === "versions" && (parts.length === 5 || parts.length === 6 && sixth === "download"))) {
    return indexlink(third, fifth);
  }
  if (host === "cdn.geode-sdk.org" && first === "mods" && parts.length === 4 && fourth === second + ".geode") {
    return indexlink(second, third);
  }
  if (host === "github.com" && first && second && /^[\w-]+$/.test(first) && /^[\w.-]+$/.test(second)) {
    url.protocol = "https:";
    if (third === "releases" && /\.geode$/i.test(parts.at(-1))) {
      const latest = fourth === "latest" && fifth === "download";
      if ((latest || fourth === "download") && parts.length === 6) {
        return {kind: "asset", owner: first, repo: second, tag: latest ? null : fifth, filename: sixth};
      }
    }
    if (["blob", "raw"].includes(third) && /\.geode$/i.test(parts.at(-1))) {
      return {kind: "file", url: "https://raw.githubusercontent.com/" +
        [first, second, ...parts.slice(3)].map(encodeURIComponent).join("/")};
    }
    if (!third || ["tree", "blob"].includes(third) && fourth) return {kind: "repo", url: url.href};
  }
  if (/\.geode$/i.test(url.pathname) || /(?:^|\/)download\/?$/i.test(url.pathname) ||
      [...url.searchParams.values()].some(value => /\.geode$/i.test(value))) {
    return {kind: "file", url: url.href};
  }
  throw new Error(invalid);
}

/*//////////////////////////////////////////////////////////////////////*/

async function directfile(url, signal) {
  let response;
  try {
    response = await fetch(url, {
      credentials: "omit",
      referrerPolicy: "no-referrer",
      signal: AbortSignal.any([signal, AbortSignal.timeout(60000)])
    });
  } catch (error) {
    if (error.name !== "TypeError") throw error;
    throw new Error("the browser could not read this download. try its Geode page or GitHub repository.");
  }
  if (!response.ok || !response.body) throw new Error("could not download the package (HTTP " + response.status + ").");
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const {done, value} = await reader.read();
    if (done) break;
    size += value.length;
    if (size > maxpackage) {
      await reader.cancel();
      throw new Error("the package exceeds the 256.0mb download limit.");
    }
    chunks.push(value);
  }
  const file = new File(chunks, "download.geode");
  const info = await inspect(file);
  return {...info, file};
}

function manifest(mod) {
  if (typeof mod.id !== "string" || mod.id.length > 128 || !modid.test(mod.id) ||
      typeof mod.name !== "string" || !mod.name.trim() ||
      typeof mod.version !== "string" || !version.test(mod.version) ||
      typeof mod.geode !== "string" || !version.test(mod.geode)) {
    throw new Error("the repository needs a valid Geode mod.json.");
  }
  return {mod, names: new Set()};
}

async function indexed(link, lookup) {
  const builds = await lookup(link.id);
  const selected = builds.find(build => build.mod_id === link.id && build.status === "accepted" &&
    (!link.release || build.version === link.release) && (!link.hash || build.hash === link.hash));
  if (!selected) throw new Error("could not find that mod release on the Geode index.");
  return {...manifest({...selected, id: link.id}), builds};
}

export async function resolveinput(input, signal, lookup) {
  if (input instanceof File) return {...await inspect(input), file: input};
  if (input.kind === "index") return indexed(input, lookup);
  if (input.kind === "file") return directfile(input.url, signal);
  if (input.kind === "repo") {
    const repo = await readrepo(input.url, signal);
    return {...manifest(repo.mod), repo, source: input.url};
  }

  const {owner, repo, tag, filename} = input;
  const asset = await releaseasset(owner, repo, tag, filename, signal);
  const id = filename.slice(0, -6);
  if (asset.hash && modid.test(id)) {
    const builds = await lookup(id);
    if (builds.some(build => build.hash === asset.hash && build.status === "accepted")) {
      return indexed({id, hash: asset.hash}, lookup);
    }
  }
  const source = "https://github.com/" + owner + "/" + repo + "/tree/" + encodeURIComponent(asset.tag);
  const snapshot = await readrepo(source, signal);
  if (filename !== snapshot.mod.id + ".geode") throw new Error("the GitHub file name does not match its mod.json.");
  return {...manifest(snapshot.mod), source};
}
