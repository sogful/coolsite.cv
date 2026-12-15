import {parselink, resolveinput} from "./packages/links.js";
import {downloadurl, indexbuild, indexsource, localbuild, releases, sourcelink} from "./packages/builds.js";
import {searchrepos, fetchrepo} from "./packages/github.js";
import {rebuild} from "./compiler/convert.js";

const form = document.querySelector(".linkform");
const linkfield = document.querySelector(".modlink");
const gamepicker = document.querySelector(".game");
const platformpicker = document.querySelector(".platform");
const results = document.querySelector(".results");
const list = document.querySelector(".mods");
const template = document.querySelector(".modrow");
const clear = document.querySelector(".clear");
const rows = new Set();
const lookups = new Map();
let controller = new AbortController();
let revision = 0;
let queue = Promise.resolve();

function support() {
  const platform = platformpicker.value;
  const loaded = [...rows].filter(row => row.packageinfo);
  for (const option of gamepicker.options) {
    const supported = loaded.length && loaded.every(row =>
      localbuild(row.packageinfo, option.value, platform).matches ||
      indexbuild(row.builds ?? [], row.packageinfo.mod, option.value, platform));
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
    link.textContent = choice.name;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    item.append(link);
    const select = document.createElement("button");
    select.type = "button";
    goldbutton(select, "use repo");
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
  report(row, "searching GitHub repositories");
  try {
    const choices = await searchrepos(row.packageinfo.mod, controller.signal);
    if (!active()) return;
    report(row, choices.length ? "which repository contains this mod?" : "no matching repositories found.");
    choose(row, choices, active);
  } catch (error) {
    if (!active()) return;
    report(row, error.message);
    choose(row, [], active);
  }
}

async function build(row, url, active) {
  if (!active()) return;
  row.chosen = url;
  const {mod} = row.packageinfo;
  const signal = controller.signal;
  const progress = message => {
    if (active()) row.message.textContent = message;
  };
  report(row, "loading source");
  try {
    const repo = row.packageinfo.repo;
    const project = repo ? await repo.load(signal, progress) : await fetchrepo(url, mod, signal, progress);
    if (!active()) return;
    progress("waiting to compile");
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
    action(row, "download", row.converted, {button: true, filename: mod.id + ".geode"});
    action(row, "source", project.url + "/tree/" + project.ref);
    for (const id of output.dependencies ?? []) {
      button(row, "convert " + id, () => add(parselink("https://geode-sdk.org/mods/" + id)));
    }
  } catch (error) {
    if (!active()) return;
    const details = error.message || "the compiler stopped.";
    const technical = details.includes("\n") || details.length > 120 || /error:|\.cpp\b/i.test(details);
    report(row, technical ? "couldn't convert this mod." : details);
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
    action(row, "source", url);
    button(row, "retry", () => build(row, url, active));
    if (!row.packageinfo.repo) button(row, "find another repo", () => search(row, active));
  }
}

function action(row, label, url, {button = false, filename} = {}) {
  const link = document.createElement("a");
  link.href = url;
  if (button) goldbutton(link, label);
  else link.textContent = label;
  if (filename) link.download = filename;
  row.actions.append(link);
}

function report(row, message) {
  row.message.textContent = message;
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
  const active = () => current === revision && rows.has(row);
  const {packageinfo} = row;
  const {mod, file} = packageinfo;
  const game = gamepicker.value;
  const platform = platformpicker.value;
  const platformname = platformpicker.selectedOptions[0].textContent;
  const target = `${game} on ${platformname}`;
  const local = localbuild(packageinfo, game, platform);
  row.metadata.textContent = mod.id;
  if (row.converted) URL.revokeObjectURL(row.converted);
  row.converted = null;
  const signal = controller.signal;
  const lookup = row.builds ?? fetchreleases(mod.id);
  if (local.matches) {
    report(row, "already compatible.");
    row.url ??= URL.createObjectURL(file);
    action(row, "download", row.url, {button: true, filename: mod.id + ".geode"});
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
      report(row, "official build v" + release.version + " · Geode " + release.geode);
      action(row, "download", downloadurl(release), {button: true});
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
    if (source) action(row, "mod source", source);
    return;
  }
  if (github(source)) await build(row, source, active);
  else await search(row, active);
}

/*//////////////////////////////////////////////////////////////////////*/

async function load(row) {
  const signal = controller.signal;
  report(row, "reading mod");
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

function add(input) {
  const element = template.content.firstElementChild.cloneNode(true);
  const row = {
    input,
    name: element.querySelector(".modname"),
    metadata: element.querySelector(".metadata"),
    message: element.querySelector(".message"),
    actions: element.querySelector(".actions")
  };
  row.name.textContent = input.name || input.id || input.filename || new URL(input.url).pathname.split("/").filter(Boolean).at(-1);
  rows.add(row);
  list.append(element);
  results.hidden = false;
  void load(row);
}

function retarget() {
  controller.abort();
  controller = new AbortController();
  lookups.clear();
  revision++;
  support();
  for (const row of rows) {
    if (row.packageinfo) void show(row);
    else void load(row);
  }
}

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
  for (const file of event.dataTransfer.files) add(file);
});

/*//////////////////////////////////////////////////////////////////////*/

clear.addEventListener("click", () => {
  controller.abort();
  controller = new AbortController();
  revision++;
  for (const row of rows) {
    if (row.url) URL.revokeObjectURL(row.url);
    if (row.converted) URL.revokeObjectURL(row.converted);
  }
  lookups.clear();
  rows.clear();
  support();
  linkfield.value = "";
  linkfield.setCustomValidity("");
  list.replaceChildren();
  results.hidden = true;
  linkfield.focus();
});
