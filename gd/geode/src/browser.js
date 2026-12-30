import {watchicons} from "./icons.js";
import {modid} from "./packages/archive.js";
import {families} from "./packages/builds.js";

const size = 100;
const cache = new Map();
const patches = {
  "2.2091": ["2.2091", "2.209"],
  "2.2081": ["2.2081", "2.2082", "2.208"],
  "2.2074": ["2.2074", "2.2073", "2.2072", "2.2071", "2.207"]
};

async function catalog(platform, game, signal) {
  const key = platform + "/" + game;
  if (cache.has(key)) return cache.get(key);
  const mods = new Map();
  const params = new URLSearchParams({platforms: platform, per_page: size, sort: "downloads"});
  if (game) {
    const target = Object.keys(patches).find(key => patches[key].includes(game));
    params.set("gd", game);
    params.set("geode", families[target] + ".99.99");
  }
  async function load(page) {
    const response = await fetch("https://api.geode-sdk.org/v1/mods?" + params + "&page=" + page, {
      credentials: "omit", signal: AbortSignal.any([signal, AbortSignal.timeout(20000)])
    });
    if (!response.ok) throw new Error("index unavailable");
    const {payload} = await response.json();
    if (!Array.isArray(payload?.data) || !Number.isSafeInteger(payload.count)) throw new Error("invalid index");
    return payload;
  }

  function collect(data) {
    for (const item of data) {
      const build = item.versions?.[0];
      const gd = build?.gd?.[platform];
      if (!gd || build.status !== "accepted" || !modid.test(item.id)) continue;
      const owner = item.developers?.find(dev => dev.is_owner) ?? item.developers?.[0];
      const author = owner?.display_name || owner?.username || item.id.split(".")[0];
      mods.set(item.id, {
        id: item.id, name: build.name, version: build.version, author, gd,
        sdk: build.geode.replace(/^v/i, "").split(".")[0]
      });
    }
  }

  const first = await load(1);
  collect(first.data);
  const pages = Math.ceil(first.count / size);
  for (let start = 2; start <= pages; start += 3) {
    const group = Array.from({length: Math.min(3, pages - start + 1)}, (_, i) => load(start + i));
    for (const page of await Promise.all(group)) collect(page.data);
  }
  cache.set(key, mods);
  return mods;
}

function matches(mod, game) {
  return mod.gd === "*" ? mod.sdk === families[game] : mod.gd.startsWith(game.slice(0, 5));
}

async function candidates(platform, game, signal) {
  const [all, ...supported] = await Promise.all(["", ...patches[game]].map(gd => catalog(platform, gd, signal)));
  return [...all.values()].filter(mod => !matches(mod, game) && !supported.some(list => {
    const release = list.get(mod.id);
    return release && matches(release, game);
  }));
}

/*//////////////////////////////////////////////////////////////////////*/

export function browse(game, platform, select) {
  const panel = document.querySelector(".modbrowser");
  const search = panel.querySelector(".modsearch");
  const previous = panel.querySelector(".prevpage");
  const next = panel.querySelector(".nextpage");
  const counter = panel.querySelector(".pagenumber");
  const list = panel.querySelector(".modlist");
  const entries = panel.querySelector(".modentries");
  const icons = watchicons(list);
  const message = panel.querySelector(".listmessage");
  const retry = panel.querySelector(".retrylist");
  const template = document.querySelector(".browserrow");
  let controller;
  let mods;
  let page = 1;
  let chosen;

  function render() {
    const query = search.value.trim().toLowerCase();
    const filtered = (mods ?? []).filter(mod => [mod.name, mod.author, mod.id].some(value => value.toLowerCase().includes(query)));
    const pages = Math.max(1, Math.ceil(filtered.length / size));
    page = Math.min(page, pages);
    previous.disabled = page <= 1;
    next.disabled = page >= pages;
    counter.textContent = page + "/" + pages;
    message.hidden = filtered.length > 0;
    if (mods) message.textContent = "no matching mods..";
    const rows = document.createDocumentFragment();
    for (const mod of filtered.slice((page - 1) * size, page * size)) {
      const row = template.content.firstElementChild.cloneNode(true);
      row.title = mod.name + " by " + mod.author + " (" + mod.id + ", v" + mod.version + ", GD " + mod.gd + ")";
      row.querySelector(".entryname").textContent = mod.name;
      setgoldtext(row.querySelector(".entryauthor"), mod.author);
      row.querySelector(".entrygame").textContent = mod.gd === "*" ? "Geode v" + mod.sdk : mod.gd;
      const icon = row.querySelector(".entryicon");
      icon.dataset.mod = mod.id;
      row.classList.toggle("chosen", mod.id === chosen);
      row.addEventListener("click", () => {
        chosen = mod.id;
        entries.querySelector(".chosen")?.classList.remove("chosen");
        row.classList.add("chosen");
        select("https://geode-sdk.org/mods/" + mod.id + "?version=" + encodeURIComponent(mod.version));
      });
      rows.append(row);
    }
    icons.disconnect();
    entries.replaceChildren(rows);
    list.scrollTop = 0;
    for (const icon of entries.querySelectorAll(".entryicon")) icons.observe(icon);
  }

  async function refresh() {
    controller?.abort();
    controller = new AbortController();
    const {signal} = controller;
    page = 1;
    mods = null;
    retry.hidden = true;
    message.textContent = "loading mods..";
    render();
    try {
      const data = await candidates(platform.value, game.value, signal);
      if (signal.aborted) return;
      mods = data;
      render();
    } catch {
      if (signal.aborted) return;
      controller.abort();
      message.textContent = "couldn't load mods..";
      retry.hidden = false;
    }
  }

  previous.onclick = () => {
    page--;
    render();
  };
  next.onclick = () => {
    page++;
    render();
  };
  search.oninput = () => {
    page = 1;
    render();
  };
  retry.onclick = refresh;
  game.addEventListener("change", refresh);
  platform.addEventListener("change", refresh);
  void refresh();
}
