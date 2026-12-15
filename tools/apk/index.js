import {folderzip, previewfile} from "./src/files.js";
import {buildPatchedApk, resourceBundle} from "./src/apk.js";

const query = selector => document.querySelector(selector);
const fileInput = query(".apkinput");
const filename = query(".filename");
const status = query(".status");
const error = query(".error");
const workspace = query(".workspace");
const summary = query(".summary");
const findings = query(".findings");
const details = query(".details");
const dumpresults = query(".dumpresults");
const patchpreview = query(".patchpreview");
const filelist = query(".filelist");
const contentfilter = query(".contentfilter");
const contentcount = query(".contentcount");
const saveMetadata = query(".save-metadata");
const buildPatch = query(".build-patch");
const reportButton = query(".download-report");
const resourcesButton = query(".download-resources");
const downloadArea = query(".downloadarea");

let session;
let working = false;
let downloadUrl;
let folder = "";
let previewurl = "";
let replacement = "";
let modified = false;

function analyze(file) {
    return new Promise((resolve,reject) => {
        const worker = new Worker(new URL("./src/analysisworker.js", import.meta.url), {type:"module"});
        worker.onmessage = ({data}) => {
            if (data.message) return setStatus(data.message);
            worker.terminate();
            if (data.error) reject(new Error(data.error));
            else resolve(data);
        };
        worker.onerror = event => {
            worker.terminate();
            reject(new Error(event.message || "analysis worker failed"));
        };
        worker.postMessage(file);
    });
}

function bytes(value) {
    if (!Number.isFinite(value) || value < 0) return "unknown";
    if (value < 1024) return value.toFixed(1) + "b";
    const units = ["kb", "mb", "gb"];
    let size = value;
    let unit = -1;
    do {
        size /= 1024;
        unit++;
    } while (size >= 1024 && unit < units.length - 1);
    return size.toFixed(1) + units[unit];
}

function setStatus(message) {
    status.textContent = message;
}

function showError(message) {
    error.textContent = message;
    error.hidden = false;
}

function clearDownload() {
    if (downloadUrl) URL.revokeObjectURL(downloadUrl);
    downloadUrl = undefined;
    downloadArea.replaceChildren();
    downloadArea.hidden = true;
}

function download(blob, name, label) {
    clearDownload();
    downloadUrl = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.className = "btn downloadlink";
    link.href = downloadUrl;
    link.download = name;
    link.textContent = label;
    link.rel = "noopener";
    downloadArea.append(link);
    downloadArea.hidden = false;
    return link;
}

function addSummary(label, value) {
    const card = document.createElement("div");
    card.className = "summaryrow";
    const title = document.createElement("dt");
    title.textContent = label;
    const content = document.createElement("dd");
    content.textContent = value || "not declared";
    card.append(title, content);
    summary.append(card);
}

function finding(message, type = "") {
    const item = document.createElement("li");
    item.textContent = message;
    if (type) item.className = type;
    findings.append(item);
}

function renderOverview() {
    const {metadata, inventory, dex, native} = session;
    summary.replaceChildren();
    addSummary("package", metadata.package);
    addSummary("version", [metadata.versionName, metadata.versionCode && "build " + metadata.versionCode].filter(Boolean).join(" · "));
    addSummary("minimum SDK", metadata.minSdk);
    addSummary("target SDK", metadata.targetSdk);
    addSummary("files", String(inventory.length));
    addSummary("DEX files", String(dex.length));
    const abis = [...new Set(native.map(item => item.path.split("/")[1]).filter(Boolean))];
    addSummary("native ABIs", abis.join(", ") || "none");

    findings.replaceChildren();
    const effectivetarget = Number(metadata.targetSdk || metadata.minSdk || 1);
    if (effectivetarget < 24) finding("Android 15 requires target SDK 24 or higher to install.", "warning");
    const missing = missingexports();
    if (missing.length) finding(missing.length + " components with intent filters lack an exported flag.", "warning");
    if (metadata.permissions.some(permission => permission.name === "android.permission.WRITE_EXTERNAL_STORAGE")) {
        finding("requests legacy external storage access.");
    }
    if (abis.length && !abis.some(abi => ["arm64-v8a", "x86_64"].includes(abi))) {
        finding("no 64-bit native libraries.", "warning");
    }
    const textrelocations = native.filter(item => item.textrelocations);
    if (textrelocations.length) {
        finding("native text relocations in " + textrelocations.map(item => item.path).join(", ")
            + ". Android rejects affected libraries at target SDK 23 or higher.", "warning");
    }
    if (!findings.children.length) finding("no compatibility warnings found.");
}

function renderMetadata() {
    const {metadata} = session;
    query(".labelvalue").value = metadata.label.startsWith("@") ? "" : metadata.label;
    query(".versionname").value = metadata.versionName.startsWith("@") ? "" : metadata.versionName;
    query(".versioncode").value = metadata.versionCode;
    query(".packagename").value = metadata.package;
    query(".minsdk").value = /^\d+$/.test(metadata.minSdk) ? metadata.minSdk : "";
    query(".targetsdk").value = /^\d+$/.test(metadata.targetSdk) ? metadata.targetSdk : "";
    query(".compilesdk").value = metadata.compileSdk || "not declared";
    details.replaceChildren();
    addTable(details, "application attributes", Object.entries(metadata.application));
    addTable(details, "requested permissions", metadata.permissions.map(item => [
        item.name,
        [item.maxSdk && "max SDK " + item.maxSdk, item.flags].filter(Boolean).join(" · ")
    ]));
    addTable(details, "hardware and software features", metadata.features.map(item => [
        item.name || "OpenGL ES " + item.glEsVersion,
        "required " + item.required
    ]));
    addTable(details, "components and intent filters", metadata.components.map(item => [
        item.type + " · " + item.name,
        "exported " + item.exported + (item.intentFilters.length ? " · " + item.intentFilters.length + " filter(s)" : "")
    ]));
    addTable(details, "screen support", metadata.screenSupport.map((item, index) => [
        "screen configuration " + (index + 1),
        Object.entries(item).map(([name, value]) => name + "=" + value).join(", ")
    ]));
    updateMetadataButton();
}

function addTable(container, title, rows) {
    const section = document.createElement("section");
    section.className = "metadatagroup";
    const heading = document.createElement("h2");
    heading.textContent = title;
    section.append(heading);
    if (!rows.length) {
        const empty = document.createElement("p");
        empty.textContent = "none found";
        section.append(empty);
    } else {
        const table = document.createElement("table");
        const body = document.createElement("tbody");
        for (const [left, right = ""] of rows) {
            const row = document.createElement("tr");
            const key = document.createElement("th");
            key.scope = "row";
            key.textContent = String(left);
            const value = document.createElement("td");
            value.textContent = String(right);
            row.append(key, value);
            body.append(row);
        }
        table.append(body);
        section.append(table);
    }
    container.append(section);
}

function missingexports() {
    return session.metadata.components.filter(component => component.intentFilters.length && component.exported === "default");
}

function patchedits() {
    if (!session) return {};
    const {metadata} = session;
    const edits = {};
    if (query(".setnative").checked && metadata.application.extractNativeLibs !== "true") edits.extractNativeLibs = true;
    if (query(".fixexported").checked && missingexports().length) edits.exportedStrategy = "launcher";
    const input = query(".patchtarget");
    const target = input.value.trim();
    if (input.validity.valid && target && target !== metadata.targetSdk) edits.targetSdk = target;
    return edits;
}

function renderPatchPreview() {
    const edits = patchedits();
    const changes = [];
    if (edits.extractNativeLibs) changes.push("extract native libraries on install");
    if (edits.exportedStrategy) {
        for (const item of missingexports()) {
            changes.push(item.name + (item.launchable ? " · exported" : " · not exported"));
        }
    }
    if (edits.targetSdk) changes.push("target SDK · " + (session.metadata.targetSdk || "unspecified") + " to " + edits.targetSdk);
    if (changes.length && (Number(session.metadata.minSdk) || 1) < 18) {
        changes.push("minimum SDK · " + (session.metadata.minSdk || "unspecified") + " to 18");
    }
    patchpreview.replaceChildren(...changes.map(change => {
        const item = document.createElement("li");
        item.textContent = change;
        return item;
    }));
    buildPatch.disabled = working || !changes.length || !query(".patchtarget").validity.valid;
}

function filebutton(label, action) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "btn";
    button.textContent = label;
    button.addEventListener("click",action);
    return button;
}

function closepreview() {
    if (previewurl) URL.revokeObjectURL(previewurl);
    previewurl = "";
    const panel = query(".filepreview");
    panel.replaceChildren();
    panel.hidden = true;
}

function openfolder(path) {
    closepreview();
    folder = path;
    contentfilter.value = "";
    renderContents();
}

function showfile(path) {
    closepreview();
    const panel = query(".filepreview");
    const title = document.createElement("h3");
    title.textContent = path;
    panel.append(title,filebutton("close",closepreview));
    previewurl = previewfile(panel,path,session.entries[path]);
    panel.hidden = false;
    panel.scrollIntoView({block:"nearest"});
}

function exportfolder(path) {
    const name = path.split("/").filter(Boolean).at(-1) || session.metadata.package;
    download(folderzip(session.entries,path),safeFilename(name) + ".zip","download folder");
}

function renderContents(filter = "") {
    const normalized = filter.trim().toLowerCase();
    const children = new Map();
    for (const item of session.inventory) {
        if (!item.name.startsWith(folder)) continue;
        const relative = item.name.slice(folder.length);
        if (!relative || !relative.toLowerCase().includes(normalized)) continue;
        const slash = relative.indexOf("/");
        const name = slash < 0 ? relative : relative.slice(0,slash);
        if (!children.has(name)) children.set(name,slash < 0 ? item : null);
    }
    query(".folderpath").textContent = "/" + folder;
    query(".folderup").disabled = !folder;
    contentcount.textContent = children.size + " entries";
    filelist.replaceChildren();
    const fragment = document.createDocumentFragment();
    for (const [name,item] of [...children].sort(([a,first],[b,second]) => Number(Boolean(first)) - Number(Boolean(second)) || a.localeCompare(b))) {
        const row = document.createElement("tr");
        const path = folder + name;
        const pathcell = row.insertCell();
        pathcell.append(filebutton(item ? name : name + "/",() => item ? showfile(path) : openfolder(path + "/")));
        row.insertCell().textContent = item?.type || "folder";
        row.insertCell().textContent = item ? bytes(session.entries[path].length) : "";
        const actions = row.insertCell();
        actions.append(filebutton("export",() => {
            if (item) download(new Blob([session.entries[path]]),safeFilename(name),"download " + name);
            else exportfolder(path + "/");
        }));
        if (item) actions.append(" ",filebutton("replace",() => {
            if (working) return;
            replacement = path;
            query(".filereplacement").click();
        }));
        fragment.append(row);
    }
    filelist.append(fragment);
}

function dumpCard(title, lines) {
    const card = document.createElement("details");
    card.className = "dumpcard";
    const heading = document.createElement("summary");
    heading.textContent = title;
    const content = document.createElement("pre");
    content.textContent = lines.join("\n") || "none detected";
    card.append(heading, content);
    dumpresults.append(card);
}

function renderDumps() {
    dumpresults.replaceChildren();
    for (const item of session.dex) {
        if (item.error) dumpCard(item.path, ["analysis unavailable: " + item.error]);
        else dumpCard(item.path + " · " + item.counts.classes + " classes · " + item.counts.methods + " methods", [
            "classes:",
            ...item.classes.slice(0, 120),
            "",
            "methods:",
            ...item.methods.slice(0, 120),
            "",
            "strings:",
            ...item.strings.slice(0, 120)
        ]);
    }
    for (const item of session.native) {
        if (item.error) dumpCard(item.path, ["analysis unavailable: " + item.error]);
        else dumpCard(item.path + " · " + item.architecture + " · ELF" + item.bits, [
            "exported and local symbol names:",
            ...item.symbols.filter(symbol => symbol.defined).slice(0, 180).map(symbol => symbol.type + " " + symbol.name),
            "",
            "debug sections:",
            ...item.sections.map(section => section.name + " · " + bytes(section.size))
        ]);
    }
    const debugNames = session.inventory.filter(item => item.type === "debug symbols").map(item => item.name);
    dumpCard("packaged debug resources · " + debugNames.length, debugNames.slice(0, 300));
}

function metadatachanges() {
    const fields = [
        ["label", ".labelvalue"],
        ["versionName", ".versionname"],
        ["versionCode", ".versioncode"],
        ["minSdk", ".minsdk"],
        ["targetSdk", ".targetsdk"]
    ];
    return fields.map(([key, selector]) => {
        const input = query(selector);
        return {key, input, value: input.value.trim()};
    }).filter(({key, value}) => value && value !== session.metadata[key]);
}

function updateMetadataButton() {
    saveMetadata.disabled = working || !session || !metadatachanges().length;
}

function setWorking(value) {
    working = value;
    saveMetadata.disabled = value || !session;
    buildPatch.disabled = value || !session;
    reportButton.disabled = value || !session;
    resourcesButton.disabled = value || !session;
    fileInput.disabled = value;
    query(".filebuild").disabled = value || !modified;
    if (!value) {
        updateMetadataButton();
        renderPatchPreview();
    }
}

function safeFilename(value) {
    return String(value || "app").replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").slice(0, 100) || "app";
}

async function build(edits) {
    if (!session || working) return;
    setWorking(true);
    error.hidden = true;
    try {
        setStatus("building APK...");
        const output = await buildPatchedApk(session, edits, setStatus);
        const name = safeFilename(session.metadata.package) + "-patched.apk";
        download(output, name, "download " + name);
        setStatus("signed APK ready!");
    } catch (reason) {
        showError(reason instanceof Error ? reason.message : String(reason));
        setStatus("patch failed");
    } finally {
        setWorking(false);
    }
}

document.querySelectorAll(".tab").forEach(button => button.addEventListener("click", () => {
    if (button.dataset.tab === "dumps" && session) renderDumps();
    if (button.dataset.tab === "morphe" && !query(".catalogmatches").children.length) {
        query(".catalogform").requestSubmit();
    }
    document.querySelectorAll(".tab").forEach(item => {
        const selected = item === button;
        item.classList.toggle("selected", selected);
        item.setAttribute("aria-pressed", String(selected));
    });
    document.querySelectorAll(".panel").forEach(panel => {
        panel.hidden = panel.dataset.panel !== button.dataset.tab;
    });
}));

fileInput.addEventListener("change", async () => {
    const file = fileInput.files?.[0];
    if (!file) return;
    clearDownload();
    error.hidden = true;
    workspace.hidden = true;
    session = undefined;
    closepreview();
    modified = false;
    folder = "";
    contentfilter.value = "";
    query(".catalogurl").dispatchEvent(new Event("input"));
    if (!/\.apk$/i.test(file.name)) {
        showError("choose an APK file.");
        filename.textContent = "";
        status.textContent = "";
        fileInput.value = "";
        return;
    }
    filename.textContent = bytes(file.size);
    setWorking(true);
    try {
        query(".analyzing").hidden = false;
        setStatus("analyzing apk");
        const result = await analyze(file);
        session = result.session;
        workspace.hidden = false;
        query('.tab[data-tab="overview"]').click();
        renderOverview();
        renderMetadata();
        query(".patchform").reset();
        query(".setnative").checked = Boolean(session.native.length);
        renderPatchPreview();
        renderContents();
        setStatus("analysis complete! " + (result.elapsed / 1000).toFixed(2) + "s");
    } catch (reason) {
        showError(reason instanceof Error ? reason.message : String(reason));
        setStatus("could not analyze this APK");
    } finally {
        query(".analyzing").hidden = true;
        setWorking(false);
    }
});

for (const input of document.querySelectorAll(".metadataform input")) {
    input.addEventListener("input", updateMetadataButton);
}

query(".metadataform").addEventListener("submit", event => {
    event.preventDefault();
    if (!session || working) return;
    const changes = metadatachanges();
    if (!changes.length) return;
    for (const {input} of changes) if (!input.reportValidity()) return;
    build(Object.fromEntries(changes.map(({key, value}) => [key, value])));
});

query(".patchform").addEventListener("input", renderPatchPreview);

query(".patchform").addEventListener("submit", event => {
    event.preventDefault();
    if (!session || working) return;
    const edits = patchedits();
    if (Object.keys(edits).length) build(edits);
});

query(".folderup").addEventListener("click",() => openfolder(folder.replace(/[^/]+\/$/,"")));
query(".folderexport").addEventListener("click",() => exportfolder(folder));
query(".filebuild").addEventListener("click",() => build({}));
query(".filereplacement").addEventListener("change",async event => {
    const input = event.currentTarget;
    const file = input.files[0];
    const path = replacement;
    const selected = session;
    input.value = "";
    if (!file || !selected || working) return;
    try {
        const data = new Uint8Array(await file.arrayBuffer());
        if (session !== selected || working) return;
        selected.entries[path] = data;
        modified = true;
        query(".filebuild").disabled = false;
        clearDownload();
        showfile(path);
        setStatus("file replaced");
    } catch (error) {
        showError(error.message);
    }
});

contentfilter.addEventListener("input", () => renderContents(contentfilter.value));

reportButton.addEventListener("click", () => {
    if (!session) return;
    download(new Blob([JSON.stringify(session.report, null, 2)], {type: "application/json"}), safeFilename(session.metadata.package) + "-analysis.json", "download analysis report");
    setStatus("analysis report ready to download.");
});

resourcesButton.addEventListener("click", () => {
    if (!session) return;
    try {
        const blob = resourceBundle(session);
        download(blob, safeFilename(session.metadata.package) + "-resources.zip", "download resource bundle");
        setStatus("resource bundle ready to download.");
    } catch (reason) {
        showError(reason instanceof Error ? reason.message : String(reason));
    }
});

window.addEventListener("pagehide", () => {clearDownload(); closepreview();});

/*//////////////////////////////////////////////////////////////////////*/

query(".catalogform").addEventListener("submit", async event => {
    event.preventDefault();
    const selected = session;
    if (!selected || query(".catalogurl").disabled) return;
    const status = query(".catalogstatus");
    const results = query(".catalogmatches");
    const button = event.currentTarget.querySelector(".btn");
    const input = query(".catalogurl");
    input.disabled = true;
    results.replaceChildren();
    status.textContent = "loading catalog";
    button.disabled = true;
    try {
        const url = new URL(input.value.trim());
        const repo = url.pathname.match(/^\/([\w.-]+\/[\w.-]+)(?:\/releases(?:\/[^?#]*)?)?\/?$/);
        if (url.origin !== "https://github.com" || !repo) throw new Error("enter a GitHub repository URL.");
        const base = "https://api.github.com/repos/" + repo[1];
        const repository = await fetch(base, {signal: AbortSignal.timeout(12000)});
        if (!repository.ok) throw new Error("could not open the GitHub repository.");
        const branch = encodeURIComponent((await repository.json()).default_branch);
        const response = await fetch("https://raw.githubusercontent.com/" + repo[1] + "/" + branch + "/patches-list.json",
            {signal: AbortSignal.timeout(12000)});
        if (!response.ok) throw new Error("could not open patches-list.json.");
        const {patches} = await response.json();
        if (!Array.isArray(patches)) throw new Error("unsupported patch catalog.");
        if (selected !== session) {
            status.textContent = "APK changed. check the catalog again.";
            return;
        }
        const available = patches.filter(patch => typeof patch?.name === "string");
        const matches = available.filter(patch => Array.isArray(patch.compatiblePackages)
            && patch.compatiblePackages.some(entry => entry?.packageName === selected.metadata.package));
        const listed = matches.length ? matches : available.filter(patch => patch.default === true);
        status.textContent = matches.length
            ? matches.length + " package matches. check versions and signing in Morphe."
            : "no package matches in " + available.length + " catalog entries. showing defaults.";
        for (const patch of listed) {
            const item = document.createElement("li");
            item.textContent = patch.name + (patch.default === true ? " (default)" : "");
            results.append(item);
        }
    } catch (error) {
        status.textContent = error.message;
    } finally {
        input.disabled = false;
        button.disabled = false;
    }
});

query(".catalogurl").addEventListener("input", () => {
    query(".catalogmatches").replaceChildren();
    query(".catalogstatus").textContent = "load the official catalog or enter another GitHub repository.";
});
