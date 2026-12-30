import {browse} from "./browser.js";
import {parselink, resolveinput} from "./packages/links.js";
import {downloadurl, indexbuild, indexsource, localbuild, releases, sourcelink} from "./packages/builds.js";
import {searchrepos, fetchrepo} from "./packages/github.js";
import {rebuild} from "./compiler/convert.js";

const form = document.querySelector(".linkform");
const linkfield = document.querySelector(".modlink");
const gamepicker = document.querySelector(".game");
const platformpicker = document.querySelector(".platform");
const results = document.querySelector(".results");
const template = document.querySelector(".modrow");
let selected;
const lookups = new Map();
let controller = new AbortController();
let revision = 0;
let queue = Promise.resolve();

function support() {
  const platform = platformpicker.value;
  for (const option of gamepicker.options) {
    const supported = selected?.packageinfo && (
      localbuild(selected.packageinfo, option.value, platform).matches ||
      indexbuild(selected.builds ?? [], selected.packageinfo.mod, option.value, platform));
    option.classList.toggle("official", Boolean(supported));
  }
  document.querySelector(".supportnote").hidden = !gamepicker.querySelector(".official");
}

function goldbutton(control, name) {
  const label = document.createElement("gold");
  label.className = "gdgold";
  setgoldtext(label, name);
  control.className = "gdbutton";
  control.append(label);
}

function button(row, name, click) {
  const control = document.createElement("button");
  control.type = "button";
  goldbutton(control, name);
  control.addEventListener("click", click);
  row.actions.append(control);
}

function github(url) {
  try {
    return parselink(url).kind === "repo";
  } catch {
    return false;
  }
}

function choose(row, choices, active) {
  const label = document.createElement("label");
  label.className = "repository";
  label.textContent = "GitHub repository";
  const input = document.createElement("input");
  input.className = "gdinput repourl";
  input.type = "url";
  input.placeholder = "https://github.com/owner/repo";
  label.append(input);
  for (const choice of choices) {
    const item = document.createElement("div");
    item.className = "candidate";
    const link = document.createElement("a");
    link.href = choice.url;
    link.textContent = "@" + choice.name;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    item.append(link);
    const select = document.createElement("button");
    select.type = "button";
    goldbutton(select, "this one");
    select.addEventListener("click", () => build(row, choice.url, active));
    item.append(select);
    row.actions.append(item);
  }
  row.actions.append(label);
  button(row, "use link", () => {
    if (github(input.value)) build(row, parselink(input.value).url, active);
    else {
      input.setCustomValidity("enter a GitHub repository link.");
      input.reportValidity();
    }
  });
  input.addEventListener("input", () => input.setCustomValidity(""));
}

async function search(row, active) {
  report(row, "searching GitHub..");
  try {
    const choices = await searchrepos(row.packageinfo.mod, controller.signal);
    if (!active()) return;
    report(row, choices.length ? "which repository contains this mod?" : "no matching repositories found..");
    choose(row, choices, active);
  } catch (error) {
    if (!active()) return;
    report(row, error.message);
    choose(row, [], active);
  }
}

const forks = new Map([
  ["zilko.xdbot@2.4.0", ["tigrou0999/xdbotfdp", "e237a58b7deeda75d05cde4606704af869e24d8a"]],
  ["eclipse.ffmpeg-api@2.0.0", ["ccchanged/ffmpeg-api", "4e98b5b8e71c2a51e5e6ee3f8500ae29558e15d2"]]
]);

async function build(row, url, active) {
  if (!active()) return;
  const automatic = !row.chosen && !row.packageinfo.repo;
  row.chosen = url;
  const {mod} = row.packageinfo;
  if (mod.id === "flafy.autonong" && mod.version.replace(/^v/i, "") === "0.3.2" && automatic) {
    report(row, "Auto Nong's song indexes are now in Jukebox..");
    button(row, "view Jukebox", () => window.open("https://geode-sdk.org/mods/fleym.nongd", "_blank", "noopener,noreferrer"));
    return;
  }
  const signal = controller.signal;
  const progress = (message, current, total, unit) => {
    if (active()) update(row, message, current, total, unit);
  };
  report(row, "loading source");
  try {
    const repo = row.packageinfo.repo;
    const project = repo ? await repo.load(signal, progress) : await fetchrepo(url, mod, signal, progress);
    if (!active()) return;
    progress("waiting to convert..");
    const run = () => {
      signal.throwIfAborted();
      return rebuild(project, mod, signal, progress);
    };
    const pending = queue.then(run);
    queue = pending.catch(() => {});
    const output = await pending;
    if (!active()) return;
    row.converted = URL.createObjectURL(output.blob);
    let message = "converted " + output.version + " (experimental)";
    if (output.native) message += ". only install mods you trust.";
    if (output.dependencies?.length) message += " also install the mods below.";
    report(row, message);
    download(row, row.converted, mod.id + ".geode");
    for (const id of output.dependencies ?? []) {
      button(row, "convert " + id, () => add(parselink("https://geode-sdk.org/mods/" + id)));
    }
  } catch (error) {
    if (!active()) return;
    if (automatic && error.missingrepo) {
      const fork = forks.get(mod.id + "@" + mod.version.replace(/^v/i, ""));
      if (fork) {
        report(row, "the original repo is unavailable.. use this fork?");
        const [name, ref] = fork;
        choose(row, [{name, url: "https://github.com/" + name + "/tree/" + ref}], active);
        return;
      }
      return search(row, active);
    }
    const details = error.message || "the compiler stopped.";
    const technical = details.includes("\n") || details.length > 120 || /error:|\.cpp\b/i.test(details);
    report(row, technical ? "couldn't convert this mod.." : details);
    if (technical) {
      const log = document.createElement("details");
      log.className = "diagnostics";
      const title = document.createElement("summary");
      title.textContent = "details";
      const code = document.createElement("pre");
      code.textContent = details;
      log.append(title, code);
      row.actions.append(log);
    }
    button(row, "retry", () => build(row, url, active));
    if (!row.packageinfo.repo) button(row, "find another repo", () => search(row, active));
  }
}

function download(row, url, filename) {
  const link = document.createElement("a");
  link.href = url;
  goldbutton(link, "download");
  if (filename) link.download = filename;
  row.actions.append(link);
}

function update(row, message, current, total, unit) {
  const track = row.track;
  if (row.message.textContent !== message) row.message.textContent = message;
  track.hidden = current === undefined;
  if (track.hidden) return;
  track.classList.toggle("working", !total);
  if (!total) {
    track.removeAttribute("aria-valuenow");
    track.setAttribute("aria-valuetext", message);
    return;
  }
  const format = value => unit === "bytes" ? (value / 1048576).toFixed(1) + "mb" : String(value);
  const fraction = Math.min(1, current / total);
  const value = format(current);
  const target = format(total);
  if (row.loaded.textContent !== value) {
    row.loaded.textContent = value;
    track.style.setProperty("--halfsize", row.loaded.offsetWidth / 2 + "px");
  }
  if (row.total.textContent !== target) row.total.textContent = target;
  track.style.setProperty("--gdprogress", fraction * 100 + "%");
  track.setAttribute("aria-valuenow", String(Math.round(fraction * 100)));
  track.setAttribute("aria-valuetext", message + " " + value + " of " + target);
}

function report(row, message) {
  update(row, message);
  row.actions.replaceChildren();
}

function fetchreleases(id) {
  if (!lookups.has(id)) {
    const loading = releases(id, controller.signal).catch(error => {
      if (lookups.get(id) === loading) lookups.delete(id);
      throw error;
    });
    lookups.set(id, loading);
  }
  return lookups.get(id);
}

/*//////////////////////////////////////////////////////////////////////*/

async function show(row) {
  const current = revision;
  const active = () => current === revision && selected === row;
  const {packageinfo} = row;
  const {mod, file} = packageinfo;
  const game = gamepicker.value;
  const platform = platformpicker.value;
  const platformname = platformpicker.selectedOptions[0].textContent;
  const target = `${game} on ${platformname}`;
  const local = localbuild(packageinfo, game, platform);
  row.metadata.textContent = mod.id;
  row.converted = null;
  const signal = controller.signal;
  const lookup = row.builds ?? fetchreleases(mod.id);
  if (local.matches) {
    report(row, "already compatible.");
    row.url ??= URL.createObjectURL(file);
    download(row, row.url, mod.id + ".geode");
  } else {
    report(row, "checking Geode releases for " + target);
  }
  try {
    const builds = await lookup;
    if (!active()) return;
    row.builds = builds;
    support();
    if (local.matches) return;
    const release = indexbuild(builds, mod, game, platform);
    if (release) {
      report(row, "official build v" + release.version + " (Geode " + release.geode + ")");
      download(row, downloadurl(release));
      return;
    }
  } catch {
    if (!active() || local.matches) return;
    report(row, "could not check Geode releases for " + target + ".");
    button(row, "retry lookup", () => show(row));
    if (game === "2.2091" && platform === "win") {
      const link = row.chosen || packageinfo.source || sourcelink(mod.links?.source) || sourcelink(mod.repository);
      if (github(link)) button(row, "build from source", () => build(row, link, active));
      else button(row, "search GitHub", () => search(row, active));
    }
    return;
  }
  let source = row.chosen || packageinfo.source || sourcelink(mod.links?.source) || sourcelink(mod.repository);
  if (!github(source)) source = await indexsource(mod.id, signal).catch(() => null) || source;
  if (!active()) return;
  if (game !== "2.2091" || platform !== "win") {
    report(row, "no release for " + target + ". try GD 2.2091 on Windows.");
    return;
  }
  if (github(source)) await build(row, source, active);
  else await search(row, active);
}

/*//////////////////////////////////////////////////////////////////////*/

async function load(row) {
  const signal = controller.signal;
  report(row, "reading mod..");
  try {
    const info = await resolveinput(row.input, signal, fetchreleases);
    if (signal.aborted) return;
    row.packageinfo = info;
    row.builds = info.builds;
    row.name.textContent = info.mod.name;
    support();
    await show(row);
  } catch (error) {
    if (signal.aborted) return;
    report(row, error.message);
    button(row, "retry", () => load(row));
  }
}

function reset() {
  controller.abort();
  controller = new AbortController();
  lookups.clear();
  revision++;
  if (selected?.converted) URL.revokeObjectURL(selected.converted);
}

function add(input, remaining = []) {
  reset();
  if (selected?.url) URL.revokeObjectURL(selected.url);
  const element = template.content.firstElementChild.cloneNode(true);
  const row = {
    input,
    name: element.querySelector(".modname"),
    metadata: element.querySelector(".metadata"),
    message: element.querySelector(".message"),
    track: element.querySelector(".modprogress"),
    loaded: element.querySelector(".loadedsize"),
    total: element.querySelector(".totalsize"),
    actions: element.querySelector(".actions")
  };
  row.name.textContent = input.name || input.id || input.filename || new URL(input.url).pathname.split("/").filter(Boolean).at(-1);
  selected = row;
  support();
  results.replaceChildren(element);
  if (remaining.length) {
    const next = document.createElement("button");
    next.type = "button";
    goldbutton(next, "next mod (" + remaining.length + ")");
    next.onclick = () => add(remaining[0], remaining.slice(1));
    element.append(next);
  }
  results.hidden = false;
  void load(row);
}

function retarget() {
  reset();
  support();
  if (!selected) return;
  if (selected.packageinfo) void show(selected);
  else void load(selected);
}

browse(gamepicker, platformpicker, url => {
  linkfield.value = url;
  linkfield.dispatchEvent(new Event("input"));
  form.querySelector(".gdbutton").focus({preventScroll: true});
  form.scrollIntoView({block: "nearest"});
});

gamepicker.addEventListener("change", retarget);
platformpicker.addEventListener("change", retarget);
linkfield.addEventListener("input", () => linkfield.setCustomValidity(""));
form.addEventListener("submit", event => {
  event.preventDefault();
  try {
    add(parselink(linkfield.value));
    linkfield.value = "";
  } catch (error) {
    linkfield.setCustomValidity(error.message);
    linkfield.reportValidity();
  }
});

/*//////////////////////////////////////////////////////////////////////*/

const overlay = document.querySelector(".fileoverlay");
let depth = 0;

function showdrag(event) {
  if (!event.dataTransfer?.types.includes("Files")) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = "copy";
  if (event.type === "dragenter") depth++;
  if (overlay.showPopover && !overlay.matches(":popover-open")) overlay.showPopover();
}

function cleardrag() {
  depth = 0;
  overlay.hidePopover?.();
}

document.addEventListener("dragenter", showdrag);
document.addEventListener("dragover", showdrag);
document.addEventListener("dragleave", () => {
  if (--depth <= 0) cleardrag();
});
document.addEventListener("dragend", cleardrag);
window.addEventListener("drop", cleardrag, true);
document.addEventListener("drop", event => {
  if (!event.dataTransfer?.files.length) return;
  event.preventDefault();
  const [input, ...remaining] = event.dataTransfer.files;
  add(input, remaining);
});

/*//////////////////////////////////////////////////////////////////////*/

const converter = document.querySelector(".converter");
const workarea = converter.querySelector(".workarea");
const browser = converter.querySelector(".modbrowser");
const bar = browser.querySelector(".browserbar");

function fit() {
  const layout = getComputedStyle(converter);
  const space = converter.getBoundingClientRect().bottom - parseFloat(layout.paddingBottom) - workarea.getBoundingClientRect().top;
  const reserve = layout.display === "grid" ? 0 : parseFloat(layout.rowGap) + bar.offsetHeight + 44 +
    parseFloat(getComputedStyle(browser).paddingBlockStart) * 2 + 14;
  workarea.style.zoom = "";
  const natural = workarea.offsetHeight;
  if (natural > space - reserve) workarea.style.zoom = Math.max(.1, (space - reserve - 2) / natural);
}

const resize = new ResizeObserver(fit);
for (const element of [converter, workarea, bar, converter.querySelector("header")]) resize.observe(element);
