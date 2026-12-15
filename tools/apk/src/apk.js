import {unzipSync, zipSync} from "../../iwbtg/vendor/zip.js";
import {inspectManifest, patchManifest} from "./binaryxml.js";
import {inspectDex} from "./dex.js";
import {inspectElf} from "./elf.js";
import {signApkFiles, signApkArchive} from "./signing.js";

const maximumInput = 512 * 1024 * 1024;
const maximumEntries = 30000;
const maximumEntrySize = 256 * 1024 * 1024;
const maximumExpanded = 768 * 1024 * 1024;

function findEnd(bytes) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const start = Math.max(0, bytes.length - 65557);
    for (let offset = bytes.length - 22; offset >= start; offset--) {
        if (view.getUint32(offset, true) === 0x06054b50
            && offset + 22 + view.getUint16(offset + 20, true) === bytes.length) return offset;
    }
    throw new Error("The file is not a complete APK or ZIP archive.");
}

function preflight(bytes) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const end = findEnd(bytes);
    if (view.getUint16(end + 4, true) !== 0 || view.getUint16(end + 6, true) !== 0) {
        throw new Error("Multi-disk APK archives are not supported.");
    }
    const count = view.getUint16(end + 10, true);
    const diskCount = view.getUint16(end + 8, true);
    const directorySize = view.getUint32(end + 12, true);
    const directoryOffset = view.getUint32(end + 16, true);
    if (count === 0xffff || directorySize === 0xffffffff || directoryOffset === 0xffffffff) {
        throw new Error("ZIP64 APK archives are not supported.");
    }
    if (!count || count !== diskCount || count > maximumEntries || directoryOffset + directorySize > end) {
        throw new Error("The APK directory is empty, oversized, or invalid.");
    }
    const utf = new TextDecoder("utf-8", {fatal: true});
    const latin = new TextDecoder("latin1", {fatal: true});
    const paths = new Set();
    const files = [];
    let expanded = 0;
    let offset = directoryOffset;
    for (let index = 0; index < count; index++) {
        if (offset + 46 > directoryOffset + directorySize || view.getUint32(offset, true) !== 0x02014b50) {
            throw new Error("The APK file directory is incomplete.");
        }
        const flags = view.getUint16(offset + 8, true);
        const method = view.getUint16(offset + 10, true);
        const compressed = view.getUint32(offset + 20, true);
        const size = view.getUint32(offset + 24, true);
        const nameLength = view.getUint16(offset + 28, true);
        const extraLength = view.getUint16(offset + 30, true);
        const commentLength = view.getUint16(offset + 32, true);
        const localOffset = view.getUint32(offset + 42, true);
        const total = 46 + nameLength + extraLength + commentLength;
        if (offset + total > directoryOffset + directorySize) throw new Error("An APK path entry is incomplete.");
        if (flags & 1) throw new Error("Encrypted APK entries are not supported.");
        if (method !== 0 && method !== 8) throw new Error("The APK uses an unsupported ZIP compression method.");
        const nameBytes = bytes.subarray(offset + 46, offset + 46 + nameLength);
        const decoder = flags & 0x800 ? utf : latin;
        const name = decoder.decode(nameBytes);
        const normalized = name;
        if (!normalized || normalized.includes("\\") || normalized.startsWith("/") || normalized.includes("\0")
            || normalized.split("/").includes("..") || /[\r\n]/.test(normalized)
            || normalized.split("/").some(part => ["__proto__", "prototype", "constructor"].includes(part))) {
            throw new Error("The APK contains an unsafe archive path.");
        }
        if (paths.has(normalized)) throw new Error("The APK contains duplicate archive paths.");
        paths.add(normalized);
        if (size > maximumEntrySize) throw new Error("An APK entry is too large for browser processing.");
        expanded += size;
        if (expanded > maximumExpanded) throw new Error("The expanded APK exceeds the browser processing limit.");
        if (localOffset + 30 > directoryOffset || view.getUint32(localOffset, true) !== 0x04034b50) {
            throw new Error("An APK entry points to an invalid local header.");
        }
        const localName = view.getUint16(localOffset + 26, true);
        const localExtra = view.getUint16(localOffset + 28, true);
        const localFlags = view.getUint16(localOffset + 6, true);
        const localMethod = view.getUint16(localOffset + 8, true);
        const contentStart = localOffset + 30 + localName + localExtra;
        const localPath = decoder
            .decode(bytes.subarray(localOffset + 30, localOffset + 30 + localName));
        if (localFlags !== flags || localMethod !== method || localPath !== name) {
            throw new Error("An APK central-directory entry does not match its local header.");
        }
        if (contentStart + compressed > directoryOffset) throw new Error("An APK entry exceeds its archive bounds.");
        files.push({name: normalized, size, compressed, method});
        offset += total;
    }
    if (offset !== directoryOffset + directorySize) throw new Error("The APK directory has trailing or missing records.");
    return files;
}

function classify(path) {
    if (path === "AndroidManifest.xml") return "manifest";
    if (/^classes(?:\d+)?\.dex$/i.test(path)) return "DEX bytecode";
    if (/^lib\/[^/]+\/[^/]+\.so$/i.test(path)) return "native library";
    if (/\.arsc$/i.test(path)) return "resource table";
    if (/\.so\.(?:dbg|debug)$|(?:^|\/)[^/]*\.(?:sym|dbg|dwarf|dwo|pdb|map)$/i.test(path)) return "debug symbols";
    if (path.startsWith("res/")) return "compiled resources";
    if (path.startsWith("assets/")) return "assets";
    if (path.startsWith("META-INF/")) return "signature / package metadata";
    return "package file";
}

function entryNotes(path, bytes) {
    const library = path.match(/^lib\/([^/]+)\//i);
    if (library) return library[1];
    if (/^classes(?:\d+)?\.dex$/i.test(path)) {
        const version = bytes?.length >= 8 ? String.fromCharCode(...bytes.subarray(4, 7)) : "";
        return version ? "DEX " + version : "";
    }
    return "";
}

function dexFiles(entries) {
    return Object.keys(entries).filter(path => /^classes(?:\d+)?\.dex$/i.test(path)).sort((a, b) => a.localeCompare(b, undefined, {numeric: true}));
}

function nativeFiles(entries) {
    return Object.keys(entries).filter(path => /^lib\/[^/]+\/[^/]+\.so$/i.test(path)).sort();
}

export function inspectApkFile(file, progress = () => {}) {
    return file.arrayBuffer().then(buffer => {
        if (buffer.byteLength > maximumInput) throw new Error("Choose an APK smaller than 512.0mb.");
        const bytes = new Uint8Array(buffer);
        progress("checking archive bounds");
        const inventory = preflight(bytes);
        const entries = unzipSync(bytes);
        const manifestBytes = entries["AndroidManifest.xml"];
        if (!manifestBytes) throw new Error("The APK has no AndroidManifest.xml.");
        progress("reading Android metadata");
        const metadata = inspectManifest(manifestBytes);
        if (!metadata.package) throw new Error("The Android manifest does not declare a package name.");
        const dex = [];
        for (const path of dexFiles(entries)) {
            try {dex.push({path, ...inspectDex(entries[path])});}
            catch (error) {dex.push({path, error: error.message});}
        }
        const native = [];
        for (const path of nativeFiles(entries)) {
            try {native.push({path, ...inspectElf(entries[path])});}
            catch (error) {native.push({path, error: error.message});}
        }
        const indexed = inventory.map(item => {
            const data = entries[item.name];
            return {...item, type: classify(item.name), notes: entryNotes(item.name, data)};
        });
        const debugFiles = indexed.filter(item => item.type === "debug symbols");
        const report = {
            file: file.name,
            fileSize: file.size,
            package: metadata.package,
            versionName: metadata.versionName,
            versionCode: metadata.versionCode,
            minSdk: metadata.minSdk,
            targetSdk: metadata.targetSdk,
            compileSdk: metadata.compileSdk,
            manifest: metadata,
            entries: indexed,
            dex: dex.map(({strings, ...item}) => ({...item, strings: (strings || []).slice(0, 20000)})),
            native: native.map(({symbols, ...item}) => ({...item, symbols: (symbols || []).slice(0, 20000)})),
            debugFiles
        };
        return {file, bytes, entries, inventory: indexed, metadata, dex, native, debugFiles, report};
    });
}

export async function buildPatchedApk(session, edits, progress = () => {}) {
    if (!session?.entries?.["AndroidManifest.xml"]) throw new Error("Choose an APK before building a patch.");
    progress("updating the Android manifest");
    const changes = {...edits};
    const minimum = Number(changes.minSdk ?? session.metadata.minSdk) || 1;
    if (minimum < 18) changes.minSdk = 18;
    const entries = Object.create(null);
    for (const [path, content] of Object.entries(session.entries)) {
        if (/^META-INF\/(?:MANIFEST\.MF|[^/]+\.(?:SF|RSA|DSA|EC)|SIG-[^/]+)$/i.test(path)) continue;
        entries[path] = content;
    }
    entries["AndroidManifest.xml"] = patchManifest(session.entries["AndroidManifest.xml"], changes);
    progress("creating a local signing key");
    const {files, key, certificatebytes} = await signApkFiles(entries);
    progress("repacking APK");
    const archive = zipSync(files, {level: 0});
    const output = await signApkArchive(archive, findEnd(archive), key, certificatebytes);
    return new Blob([output], {type: "application/vnd.android.package-archive"});
}

export function resourceBundle(session) {
    const selected = Object.create(null);
    let size = 0;
    for (const [path, bytes] of Object.entries(session.entries)) {
        if (!/^(?:res|assets|lib)\//.test(path)
            && !/^classes(?:\d+)?\.dex$/i.test(path)
            && path !== "AndroidManifest.xml"
            && path !== "resources.arsc"
            && classify(path) !== "debug symbols") continue;
        size += bytes.length;
        if (size > 384 * 1024 * 1024) throw new Error("The selected resource bundle exceeds 384.0mb.");
        selected[path] = bytes;
    }
    if (!Object.keys(selected).length) throw new Error("No resources or debug files were found to export.");
    return new Blob([zipSync(selected, {level: 0})], {type: "application/zip"});
}
