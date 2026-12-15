import {inspect} from "./archive.js";
import {downloadurl, indexbuild, indexsource, localbuild, releases, sourcelink} from "./builds.js";
import {searchrepos, fetchrepo} from "./github.js";
import {rebuild} from "./convert.js";

const caption = document.querySelector(".filecaption");
const emptycaption = caption.textContent;
const picker = document.querySelector(".filepicker");
const dropzone = document.querySelector(".dropzone");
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
  document.querySelector(".supportnote").hidden = !loaded.length;
  for (const option of gamepicker.options) {
    const supported = loaded.length && loaded.every(row =>
      localbuild(row.packageinfo, option.value, platform).matches ||
      indexbuild(row.builds ?? [], row.packageinfo.mod, option.value, platform));
    option.classList.toggle("official", Boolean(supported));
  }
}

function button(row, name, click) {
  const control = document.createElement("button");
  control.type = "button";
  control.className = "gdbutton";
  control.textContent = name;
  control.addEventListener("click", click);
  row.actions.append(control);
}

function github(url) {
  return /^https:\/\/(?:www\.)?github\.com\/[^/]+\/[^/]+/i.test(url ?? "");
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
    select.className = "gdbutton";
    select.textContent = "use repo";
    select.addEventListener("click", () => build(row, choice.url, active));
    item.append(select);
    row.actions.append(item);
  }
  row.actions.append(label);
  button(row, "use link", () => {
    if (github(input.value.trim())) build(row, input.value.trim(), active);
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
    const project = await fetchrepo(url, mod, signal, progress);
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
    report(row, "compiled " + output.version + " for Windows, GD 2.2091 and Geode v6. experimental build.");
    action(row, "download .geode", row.converted, {button: true, filename: mod.id + ".geode"});
    action(row, "source", project.url + "/tree/" + project.ref);
  } catch (error) {
    if (!active()) return;
    report(row, "build failed. " + error.message);
    action(row, "source", url);
    button(row, "retry", () => build(row, url, active));
    button(row, "find another repo", () => search(row, active));
  }
}

function action(row, label, url, {button = false, filename} = {}) {
  const link = document.createElement("a");
  link.textContent = label;
  link.href = url;
  if (button) link.className = "gdbutton";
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
  const {file, packageinfo} = row;
  const {mod} = packageinfo;
  const game = gamepicker.value;
  const platform = platformpicker.value;
  const platformname = platformpicker.selectedOptions[0].textContent;
  const target = `${game} on ${platformname}`;
  const local = localbuild(packageinfo, game, platform);
  const originaltarget = typeof local.declared === "string" ? local.declared : "";
  const gameinfo = originaltarget === "*" ? "any game version" : originaltarget;
  row.metadata.textContent = [mod.id, mod.version, `Geode ${mod.geode.replace(/^v/i, "")}`, gameinfo].filter(Boolean).join(" · ");

  if (row.converted) URL.revokeObjectURL(row.converted);
  row.converted = null;
  const signal = controller.signal;
  const lookup = row.builds ?? fetchreleases(mod.id);
  if (local.matches) {
    report(row, "the package already targets " + target + ".");
    row.url ??= URL.createObjectURL(file);
    action(row, "download original", row.url, {button: true, filename: file.name});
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
      report(row, "official build v" + release.version + " for " + target + " requires Geode " + release.geode + ".");
      action(row, "download index build", downloadurl(release), {button: true});
      return;
    }
  } catch {
    if (!active() || local.matches) return;
    report(row, "could not check Geode releases for " + target + ".");
    button(row, "retry lookup", () => show(row));
    if (game === "2.2091" && platform === "win") {
      const link = row.chosen || sourcelink(mod.links?.source) || sourcelink(mod.repository);
      if (github(link)) button(row, "build from source", () => build(row, link, active));
      else button(row, "search GitHub", () => search(row, active));
    }
    return;
  }
  let source = row.chosen || sourcelink(mod.links?.source) || sourcelink(mod.repository);
  if (!github(source)) source = await indexsource(mod.id, signal).catch(() => null) || source;
  if (!active()) return;
  if (game !== "2.2091" || platform !== "win") {
    report(row, "no official build for " + target + ". browser compilation supports Windows on GD 2.2091.");
    if (source) action(row, "mod source", source);
    return;
  }
  if (github(source)) await build(row, source, active);
  else await search(row, active);
}

/*//////////////////////////////////////////////////////////////////////*/

function add(files) {
  for (const file of files) {
    const element = template.content.firstElementChild.cloneNode(true);
    const row = {
      file,
      name: element.querySelector(".modname"),
      metadata: element.querySelector(".metadata"),
      message: element.querySelector(".message"),
      actions: element.querySelector(".actions")
    };
    row.name.textContent = file.name;
    report(row, "reading package");
    rows.add(row);
    caption.textContent = rows.size === 1 ? file.name : rows.size + " files selected";
    list.append(element);
    results.hidden = false;

    void inspect(file).then(packageinfo => {
      if (!rows.has(row)) return;
      row.packageinfo = packageinfo;
      row.name.textContent = packageinfo.mod.name;
      support();
      return show(row);
    }).catch(error => {
      if (rows.has(row)) report(row, error.message);
    });
  }
}

function retarget() {
  controller.abort();
  controller = new AbortController();
  lookups.clear();
  revision++;
  support();
  for (const row of rows) {
    if (row.packageinfo) void show(row);
  }
}

gamepicker.addEventListener("change", retarget);
platformpicker.addEventListener("change", retarget);
picker.addEventListener("change", () => {
  add(picker.files);
  picker.value = "";
});

document.addEventListener("dragover", event => {
  if (!event.dataTransfer?.types.includes("Files")) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = "copy";
  dropzone.classList.toggle("dragging", dropzone.contains(event.target));
});

dropzone.addEventListener("dragleave", event => {
  if (!dropzone.contains(event.relatedTarget)) dropzone.classList.remove("dragging");
});

document.addEventListener("drop", event => {
  if (!event.dataTransfer?.files.length) return;
  event.preventDefault();
  dropzone.classList.remove("dragging");
  add(event.dataTransfer.files);
});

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
  caption.textContent = emptycaption;
  list.replaceChildren();
  results.hidden = true;
  picker.focus();
});
