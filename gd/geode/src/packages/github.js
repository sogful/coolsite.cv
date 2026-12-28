const api = "https://api.github.com";
const decoder = new TextDecoder();
const maxsize = 64 * 1024 * 1024;
const maxfiles = 1500;

async function request(url, signal) {
  const timeout = AbortSignal.timeout(30000);
  const response = await fetch(url, {
    credentials: "omit",
    referrerPolicy: "no-referrer",
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout
  });
  if (response.status === 404) return null;
  const retry = Number(response.headers.get("retry-after"));
  const limited = retry > 0 || response.headers.get("x-ratelimit-remaining") === "0";
  if (response.status === 429 || (response.status === 403 && limited)) {
    const reset = retry > 0 ? Date.now() + retry * 1000 : Number(response.headers.get("x-ratelimit-reset")) * 1000;
    const minutes = Math.ceil((reset - Date.now()) / 60000);
    const wait = minutes > 0 ? `in ${minutes} min` : "later";
    throw new Error(`GitHub request limit reached. try again ${wait}.`);
  }
  if (!response.ok) throw new Error(`GitHub returned an error (${response.status}).`);
  return response;
}

export async function searchrepos(mod, signal) {
  const title = mod.name.replace(/["\\\r\n]/g, " ").trim().slice(0, 140);
  const slug = mod.id.slice(mod.id.indexOf(".") + 1).replace(/[_-]/g, " ");
  const queries = [
    `"${mod.id}" in:readme`,
    `"${title}" in:name,description,readme`,
    `${slug} geode in:name,description,readme`
  ];
  for (const query of queries) {
    const params = new URLSearchParams({q: query, per_page: "8"});
    const response = await request(`${api}/search/repositories?${params}`, signal);
    if (!response) throw new Error("GitHub repository search is unavailable.");
    const {items} = await response.json();
    if (items.length) {
      return items.map(item => ({
        name: item.full_name,
        url: item.html_url,
        description: item.description ?? ""
      }));
    }
  }
  return [];
}

/*//////////////////////////////////////////////////////////////////////*/

function repository(value) {
  const url = new URL(value);
  const [owner, repo, kind, ...parts] = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
  if (url.protocol !== "https:" || !["github.com", "www.github.com"].includes(url.host) ||
      !owner || !repo || !/^[\w-]+$/.test(owner) || !/^[\w.-]+$/.test(repo)) {
    throw new Error("choose a public GitHub repository.");
  }
  const name = owner + "/" + repo.replace(/\.git$/i, "");
  return {name, parts: ["tree", "blob"].includes(kind) ? parts : []};
}

function safe(path) {
  return !/[\\:\x00-\x1f]/.test(path) && path.split("/").every(part => part && part !== "." && part !== "..");
}

async function tree(name, ref, signal) {
  const response = await request(`${api}/repos/${name}/git/trees/${encodeURIComponent(ref)}?recursive=1`, signal);
  if (!response) return null;
  const result = await response.json();
  if (result.truncated) throw new Error("GitHub returned an incomplete file list for this repository.");
  const entries = result.tree.filter(entry => entry.type === "blob" && entry.mode !== "120000" && safe(entry.path));
  return {entries, ref: result.sha, base: `https://raw.githubusercontent.com/${name}/${result.sha}/`};
}

async function raw(base, entry, signal) {
  const path = entry.path.split("/").map(encodeURIComponent).join("/");
  const response = await request(base + path, signal);
  if (!response) throw new Error(`GitHub could not find ${entry.path}.`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length !== entry.size) throw new Error(`GitHub returned an incomplete copy of ${entry.path}.`);
  return bytes;
}

async function findmod(snapshot, id, preferred, signal) {
  const manifests = snapshot.entries.filter(entry => /(^|\/)mod\.json$/.test(entry.path) && entry.size <= 1048576);
  if (!manifests.length && (!id || id === "omgrod.geodify")) {
    const template = snapshot.entries.find(entry => entry.path === "geodeify.json" && entry.size <= 1048576);
    if (template) manifests.push(template);
  }
  const priority = entry => {
    if (preferred && entry.path.startsWith(preferred + "/")) return 0;
    if (entry.path === "mod.json") return 1;
    return 2;
  };
  manifests.sort((a, b) => priority(a) - priority(b));
  if (!id && manifests.length > 1 && priority(manifests[0]) === priority(manifests[1])) {
    throw new Error("this repository has several mods. paste the GitHub link to the folder containing your mod.json.");
  }
  for (const entry of manifests) {
    const bytes = await raw(snapshot.base, entry, signal);
    try {
      const mod = JSON.parse(decoder.decode(bytes));
      if (entry.path === "geodeify.json" && mod?.id !== "omgrod.geodify") continue;
      if (mod?.id && (!id || mod.id === id)) {
        const root = entry.path.slice(0, entry.path.lastIndexOf("/") + 1);
        return {root, bytes, mod, template: entry.path === "geodeify.json"};
      }
    } catch {
      continue;
    }
  }
  return null;
}

/*//////////////////////////////////////////////////////////////////////*/

async function download(snapshot, match, signal, progress) {
  const files = new Map([["mod.json", match.bytes]]);
  const nested = snapshot.entries
    .filter(entry => entry.path.startsWith(match.root) && entry.path.slice(match.root.length).endsWith("/mod.json"))
    .map(entry => entry.path.slice(0, -"mod.json".length));
  const entries = snapshot.entries.filter(entry => {
    if (!entry.path.startsWith(match.root) || nested.some(root => entry.path.startsWith(root))) return false;
    const path = entry.path.slice(match.root.length);
    if (match.template && /^(?:previews\/|tools\/|geodeify\.json$|logo\.pdn$)/.test(path)) return false;
    return path !== "mod.json" && !/(^|\/)(?:\.[^/]+|build|node_modules|out)(?:\/|$)/i.test(path) &&
      !/\.(?:exe|dll|dylib|so|geode|obj|pdb|lib|o|a|zip|7z)$/i.test(path);
  });
  if (entries.length > maxfiles || entries.reduce((sum, entry) => sum + entry.size, match.bytes.length) > maxsize) {
    throw new Error("the source exceeds the browser download limit of 1,500 files or 64.0mb.");
  }
  if (!entries.some(entry => /\.(?:cpp|cc|cxx|c|mm)$/i.test(entry.path))) {
    throw new Error("the matching mod folder has no C++ source files.");
  }

  const controller = new AbortController();
  const combined = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
  const queue = entries.values();
  async function worker() {
    for (const entry of queue) {
      const bytes = await raw(snapshot.base, entry, combined);
      files.set(entry.path.slice(match.root.length), bytes);
      progress?.("downloading source files", files.size, entries.length + 1, "steps");
    }
  }
  try {
    await Promise.all(Array.from({length: Math.min(entries.length, 6)}, worker));
  } finally {
    controller.abort();
  }
  return files;
}

export async function readrepo(url, signal, mod) {
  const {name, parts} = repository(url);
  const refs = new Set();
  if (parts.length && safe(parts.join("/"))) {
    for (let count = Math.min(parts.length, 4); count >= 1; count--) {
      refs.add(parts.slice(0, count).join("/"));
    }
  }
  if (mod) {
    const version = mod.version.replace(/^v/i, "");
    refs.add("v" + version);
    refs.add(version);
    if (name.toLowerCase() === "rainixgd/coinsprogressbar" && version === "1.0.3") {
      refs.add("030bcc98a4d3491adb8432d7082c67ac69f6454a");
    }
    const slug = mod.id?.split(".").at(-1);
    if (slug && /^[\w-]+$/.test(slug) && name.split("/")[1].toLowerCase() !== slug) {
      refs.add(slug + "-v" + version);
    }
  }
  if (!refs.size || mod) refs.add("HEAD");
  let found = false;
  for (const ref of refs) {
    const snapshot = await tree(name, ref, signal);
    if (!snapshot) continue;
    found = true;
    const preferred = parts.slice(ref.split("/").length).join("/");
    const match = await findmod(snapshot, mod?.id, preferred, signal);
    if (!match) continue;
    return {
      mod: match.mod,
      async load(signal, progress) {
        const files = await download(snapshot, match, signal, progress);
        return {files, ref: snapshot.ref, url: `https://github.com/${name}`};
      }
    };
  }
  if (!found) {
    const error = new Error(`GitHub could not find the public repository ${name}..`);
    error.missingrepo = true;
    throw error;
  }
  if (!mod) throw new Error(`no readable mod.json found in ${name}.`);
  throw new Error(`no mod.json in ${name} matches ${mod.id}.`);
}

export async function fetchrepo(url, mod, signal, progress) {
  progress?.(`checking GitHub for ${mod.id}`);
  const repo = await readrepo(url, signal, mod);
  return repo.load(signal, progress);
}

export async function releaseasset(owner, repo, tag, filename, signal) {
  const endpoint = tag ? "tags/" + encodeURIComponent(tag) : "latest";
  const response = await request(`${api}/repos/${owner}/${repo}/releases/${endpoint}`, signal);
  const release = await response?.json();
  const asset = release?.assets.find(item => item.name === filename);
  if (!asset) throw new Error("this GitHub release has no matching .geode file.");
  return {tag: release.tag_name, hash: asset.digest?.replace(/^sha256:/, "")};
}
