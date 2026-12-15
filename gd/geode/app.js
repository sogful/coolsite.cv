import {inspect} from "./archive.js";
import {downloadurl, families, indexbuild, indexsource, localbuild, releases, sourcelink, sourceport} from "./builds.js";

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

  if (local.matches) {
    report(row, local.declared === "*"
      ? `the package declares support for any game version and has a ${platformname} binary.`
      : `the package already targets ${target}.`);
    row.url ??= URL.createObjectURL(file);
    action(row, "download original", row.url, {button: true, filename: file.name});
    return;
  }

  report(row, `looking for a build for ${target}`);
  const port = await sourceport(file, mod, game, platform).catch(() => null);
  if (!active()) return;
  if (port) {
    report(row, `source port v${port.outputversion} targets ${target}. requires Geode ${port.sdk} or a later v${families[game]} release.`);
    action(row, "download source port", port.file, {button: true, filename: port.file.split("/").at(-1)});
    action(row, "corresponding source", port.source, {filename: port.source.split("/").at(-1)});
    return;
  }

  const signal = controller.signal;
  let source = sourcelink(mod.links?.source ?? mod.repository);
  try {
    const builds = await fetchreleases(mod.id);
    if (!active()) return;
    const build = indexbuild(builds, mod, game, platform);
    if (build) {
      const declared = build.gd[platform] === "*" ? "declares support for any game version" : `targets ${target}`;
      report(row, `Geode index build v${build.version} ${declared}. requires Geode ${build.geode} or a later v${families[game]} release.`);
      action(row, "download index build", downloadurl(build), {button: true});
      return;
    }

    report(row, `no build found for ${target}. this mod needs a source rebuild for that target.`);
    source ??= await indexsource(mod.id, signal).catch(() => null);
  } catch {
    if (!active()) return;
    report(row, `could not check the Geode index for ${target}.`);
    const retry = document.createElement("button");
    retry.className = "gdbutton";
    retry.type = "button";
    retry.textContent = "retry lookup";
    retry.addEventListener("click", () => void show(row));
    row.actions.append(retry);
  }

  if (!active()) return;
  if (source) action(row, "mod source", source);
  action(row, "index page", `https://geode-sdk.org/mods/${encodeURIComponent(mod.id)}`);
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
    list.append(element);
    results.hidden = false;

    void inspect(file).then(packageinfo => {
      if (!rows.has(row)) return;
      row.packageinfo = packageinfo;
      row.name.textContent = packageinfo.mod.name;
      return show(row);
    }).catch(error => {
      if (rows.has(row)) report(row, error.message);
    });
  }
}

function retarget() {
  revision++;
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
  }
  lookups.clear();
  rows.clear();
  list.replaceChildren();
  results.hidden = true;
  picker.focus();
});
