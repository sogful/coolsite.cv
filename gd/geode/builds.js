import {version} from "./archive.js";

const api = "https://api.geode-sdk.org/v1/mods/";
export const families = {"2.2091": "6", "2.2081": "5", "2.2074": "4"};

const binaries = {
  win: ["win", ".dll"],
  android32: ["android", ".android32.so"],
  android64: ["android", ".android64.so"],
  "mac-intel": ["mac", ".dylib"],
  "mac-arm": ["mac", ".dylib"],
  ios: ["ios", ".ios.dylib"]
};

const ports = [
  {
    id: "hbg1010.orbfix",
    version: "1.0.5",
    outputversion: "1.0.6",
    game: "2.2091",
    platform: "win",
    size: 294011,
    hash: "0ceaa41108f0d2c3f2552a45dd998f7ea099f502acab17685fab3f6379264e8a",
    sdk: "6.0.0",
    file: "ports/hbg1010.orbfix.geode",
    source: "ports/orbfix-source.zip"
  }
];

/*//////////////////////////////////////////////////////////////////////*/

function sdkmatches(sdk, game) {
  if (typeof sdk !== "string" || !version.test(sdk)) return false;
  const [major] = sdk.replace(/^v/i, "").split(".");
  return major === families[game] && !sdk.split("+")[0].includes("-");
}

function gamematches(declared, game) {
  return declared === game || declared === "*";
}

export function localbuild({mod, names}, game, platform) {
  const [family, suffix] = binaries[platform];
  const declared = mod.gd?.[family];
  const binary = names.has(mod.id + suffix);
  return {declared, binary, matches: binary && gamematches(declared, game) && sdkmatches(mod.geode, game)};
}

export function indexbuild(builds, mod, game, platform) {
  const eligible = builds.filter(build => build.status === "accepted" && build.mod_id === mod.id &&
    typeof build.version === "string" && version.test(build.version) &&
    gamematches(build.gd?.[platform], game) && sdkmatches(build.geode, game));

  const original = mod.version.replace(/^v/i, "");
  return eligible.find(build => build.version === original) ??
    eligible.find(build => build.gd[platform] === game && !build.version.split("+")[0].includes("-")) ?? eligible[0];
}

export function downloadurl(build) {
  return `${api}${encodeURIComponent(build.mod_id)}/versions/${encodeURIComponent(build.version)}/download`;
}

/*//////////////////////////////////////////////////////////////////////*/

export async function sourceport(file, mod, game, platform) {
  const possible = ports.filter(port => port.id === mod.id && port.version === mod.version.replace(/^v/i, "") &&
    port.game === game && port.platform === platform && port.size === file.size);
  if (!possible.length || !crypto.subtle) return null;

  const bytes = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  const hash = Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, "0")).join("");
  return possible.find(port => port.hash === hash) ?? null;
}

export function sourcelink(value) {
  try {
    const url = new URL(value);
    if (url.protocol === "https:" && !url.username && !url.password) return url.href;
  } catch {
    return null;
  }
  return null;
}

/*//////////////////////////////////////////////////////////////////////*/

async function request(path, signal) {
  const response = await fetch(`${api}${path}`, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
    credentials: "omit",
    referrerPolicy: "no-referrer"
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error("the Geode index is unavailable.");
  const result = await response.json();
  if (result.error || !result.payload) throw new Error("the Geode index returned an invalid response.");
  return result.payload;
}

export async function releases(id, signal) {
  const builds = [];
  const path = encodeURIComponent(id);
  const size = 100;
  let page = 1;
  for (;;) {
    const result = await request(`${path}/versions?per_page=${size}&page=${page}`, signal);
    if (!result) break;
    if (!Array.isArray(result.data) || !Number.isSafeInteger(result.count)) {
      throw new Error("the Geode index returned an invalid version list.");
    }
    builds.push(...result.data);
    if (builds.length >= result.count) break;
    if (!result.data.length) throw new Error("the Geode index returned an incomplete version list.");
    page++;
  }
  return builds;
}

export async function indexsource(id, signal) {
  const data = await request(encodeURIComponent(id), signal);
  return sourcelink(data?.links?.source ?? data?.repository);
}
