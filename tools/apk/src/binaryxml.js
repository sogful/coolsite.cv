const androidns = "http://schemas.android.com/apk/res/android";
const none = 0xffffffff;
const encoder = new TextEncoder();
const resourceIds = new Map([
    ["label", 0x01010001],
    ["exported", 0x01010010],
    ["versionCode", 0x0101021b],
    ["versionName", 0x0101021c],
    ["minSdkVersion", 0x0101020c],
    ["targetSdkVersion", 0x01010270],
    ["extractNativeLibs", 0x010104ea]
]);

function merge(parts) {
    const result = new Uint8Array(parts.reduce((size, part) => size + part.length, 0));
    let offset = 0;
    for (const part of parts) {
        result.set(part, offset);
        offset += part.length;
    }
    return result;
}

function chunk(view, offset, limit) {
    if (offset + 8 > limit) throw new Error("The binary Android manifest is incomplete.");
    const type = view.getUint16(offset, true);
    const header = view.getUint16(offset + 2, true);
    const size = view.getUint32(offset + 4, true);
    if (header < 8 || size < header || offset + size > limit) throw new Error("The binary Android manifest has an invalid chunk.");
    return {type, header, size, offset};
}

function readLength8(bytes, offset) {
    const first = bytes[offset++];
    if (first & 0x80) return [((first & 0x7f) << 8) | bytes[offset], offset + 1];
    return [first, offset];
}

function writeLength8(length) {
    return length < 128 ? [length] : [0x80 | length >> 8, length & 255];
}

function readLength16(view, offset) {
    let length = view.getUint16(offset, true);
    offset += 2;
    if (length & 0x8000) {
        length = ((length & 0x7fff) << 16) | view.getUint16(offset, true);
        offset += 2;
    }
    return [length, offset];
}

function writeLength16(length) {
    return length < 0x8000
        ? Uint8Array.of(length & 255, length >> 8)
        : Uint8Array.of(0x00 | (0x80 | length >> 16), (length >> 8) & 255, length & 255);
}

function stringpool(bytes) {
    const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const header = data.getUint16(2, true);
    const count = data.getUint32(8, true);
    const styles = data.getUint32(12, true);
    const flags = data.getUint32(16, true);
    const stringsStart = data.getUint32(20, true);
    const stylesStart = data.getUint32(24, true);
    const utf8 = Boolean(flags & 0x100);
    const tableEnd = header + (count + styles) * 4;
    const stringsEnd = stylesStart || bytes.length;
    if (header < 28 || tableEnd > stringsStart || stringsStart > stringsEnd || stringsEnd > bytes.length) {
        throw new Error("The Android manifest string table is invalid.");
    }
    const strings = [];
    for (let index = 0; index < count; index++) {
        let offset = stringsStart + data.getUint32(header + index * 4, true);
        let length;
        if (utf8) {
            [length, offset] = readLength8(bytes, offset);
            let byteLength;
            [byteLength, offset] = readLength8(bytes, offset);
            if (offset + byteLength >= stringsEnd) throw new Error("A manifest string exceeds its table.");
            strings.push(new TextDecoder("utf-8", {fatal: true}).decode(bytes.subarray(offset, offset + byteLength)));
        } else {
            [length, offset] = readLength16(data, offset);
            const byteLength = length * 2;
            if (offset + byteLength > stringsEnd) throw new Error("A manifest string exceeds its table.");
            strings.push(new TextDecoder("utf-16le", {fatal: true}).decode(bytes.subarray(offset, offset + byteLength)));
        }
    }
    const styleOffsets = bytes.slice(header + count * 4, tableEnd);
    const styleData = stylesStart ? bytes.slice(stylesStart) : new Uint8Array();
    const additions = new Map();

    function get(index) {
        return index === none ? "" : strings[index] ?? "";
    }

    function add(value) {
        const text = String(value);
        if (strings.includes(text)) return strings.indexOf(text);
        if (additions.has(text)) return additions.get(text);
        const index = count + additions.size;
        additions.set(text, index);
        return index;
    }

    function index(value) {
        const existing = strings.indexOf(String(value));
        return existing < 0 ? additions.get(String(value)) : existing;
    }

    function write() {
        if (!additions.size) return bytes;
        const values = [...strings, ...additions.keys()];
        const encoded = [];
        const offsets = [];
        let length = 0;
        for (const text of values) {
            offsets.push(length);
            let bytestring;
            if (utf8) {
                const content = encoder.encode(text);
                if (text.length > 0x7fff || content.length > 0x7fff) throw new Error("A manifest string is too long.");
                bytestring = merge([Uint8Array.from([...writeLength8(text.length), ...writeLength8(content.length)]), content, Uint8Array.of(0)]);
            } else {
                if (text.length > 0x7fff) throw new Error("A manifest string is too long.");
                const content = new Uint8Array(text.length * 2);
                const target = new DataView(content.buffer);
                for (let index = 0; index < text.length; index++) target.setUint16(index * 2, text.charCodeAt(index), true);
                bytestring = merge([writeLength16(text.length), content, Uint8Array.of(0, 0)]);
            }
            encoded.push(bytestring);
            length += bytestring.length;
        }
        const padding = new Uint8Array((4 - length % 4) % 4);
        const stringData = merge([...encoded, padding]);
        const newCount = values.length;
        const newStringsStart = header + (newCount + styles) * 4;
        const newStylesStart = styles ? newStringsStart + stringData.length : 0;
        const output = new Uint8Array(newStringsStart + stringData.length + styleData.length);
        output.set(bytes.subarray(0, header), 0);
        const outputView = new DataView(output.buffer);
        outputView.setUint16(0, 1, true);
        outputView.setUint16(2, header, true);
        outputView.setUint32(4, output.length, true);
        outputView.setUint32(8, newCount, true);
        outputView.setUint32(20, newStringsStart, true);
        outputView.setUint32(24, newStylesStart, true);
        for (let index = 0; index < offsets.length; index++) outputView.setUint32(header + index * 4, offsets[index], true);
        output.set(styleOffsets, header + newCount * 4);
        output.set(stringData, newStringsStart);
        if (styleData.length) output.set(styleData, newStylesStart);
        return output;
    }

    return {get, add, index, count: () => count + additions.size, hasAdditions: () => additions.size > 0, write};
}

function valueof(attr, pool) {
    const type = attr.type;
    if (type === 3) return pool.get(attr.value);
    if (type === 0x10) return String(attr.value);
    if (type === 0x11) return "0x" + attr.value.toString(16);
    if (type === 0x12) return attr.value !== 0 ? "true" : "false";
    if (type === 1) return "@" + attr.value.toString(16).padStart(8, "0");
    if (type === 2) return "?" + attr.value.toString(16).padStart(8, "0");
    return attr.text;
}

function parse(bytes) {
    const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const root = chunk(data, 0, bytes.length);
    if (root.type !== 3 || root.size !== bytes.length) throw new Error("AndroidManifest.xml is not supported compiled Android XML.");
    const items = [];
    for (let offset = root.header; offset < root.size;) {
        const item = chunk(data, offset, root.size);
        items.push({type: item.type, bytes: bytes.slice(offset, offset + item.size)});
        offset += item.size;
    }
    const poolitem = items.find(item => item.type === 1);
    if (!poolitem) throw new Error("The Android manifest has no string table.");
    const pool = stringpool(poolitem.bytes);
    const elements = [];
    const stack = [];
    for (const item of items) {
        const view = new DataView(item.bytes.buffer, item.bytes.byteOffset, item.bytes.byteLength);
        if (item.type === 0x103) {
            stack.pop();
            continue;
        }
        if (item.type !== 0x102) continue;
        const header = view.getUint16(2, true);
        if (item.bytes.length < header + 20) throw new Error("A manifest element is incomplete.");
        const name = pool.get(view.getUint32(header + 4, true));
        const attrStart = header + view.getUint16(header + 8, true);
        const attrSize = view.getUint16(header + 10, true);
        const attrCount = view.getUint16(header + 12, true);
        if (attrSize < 20 || attrStart + attrCount * attrSize > item.bytes.length) throw new Error("A manifest attribute table is invalid.");
        const element = {name, parent: stack.at(-1), children: [], attrs: [], item, attrStart, attrSize};
        for (let index = 0; index < attrCount; index++) {
            const offset = attrStart + index * attrSize;
            const raw = view.getUint32(offset + 8, true);
            const type = view.getUint8(offset + 15);
            const value = view.getUint32(offset + 16, true);
            const attr = {
                namespace: pool.get(view.getUint32(offset, true)),
                name: pool.get(view.getUint32(offset + 4, true)),
                raw,
                type,
                value,
                text: raw === none ? "" : pool.get(raw),
                offset,
                view,
                element
            };
            attr.text = valueof(attr, pool) || attr.text;
            element.attrs.push(attr);
        }
        if (element.parent) element.parent.children.push(element);
        stack.push(element);
        elements.push(element);
    }
    return {bytes, root, items, pool, elements};
}

function attr(element, name, namespace = androidns) {
    return element?.attrs.find(item => item.name === name && item.namespace === namespace);
}

function setString(pool, element, name, value) {
    const existing = attr(element, name);
    const entry = existing || addAttribute(pool, element, name);
    const index = pool.add(value);
    entry.view.setUint32(entry.offset + 8, index, true);
    entry.view.setUint16(entry.offset + 12, 8, true);
    entry.view.setUint8(entry.offset + 14, 0, true);
    entry.view.setUint8(entry.offset + 15, 3, true);
    entry.view.setUint32(entry.offset + 16, index, true);
    entry.raw = index;
    entry.type = 3;
    entry.value = index;
    entry.text = value;
}

function setNumber(element, name, value, pool) {
    if (!Number.isInteger(Number(value)) || Number(value) < 1 || Number(value) > 0x7fffffff) {
        throw new Error("SDK and version values must be positive whole numbers.");
    }
    const existing = attr(element, name);
    const entry = existing || addAttribute(pool, element, name);
    entry.view.setUint32(entry.offset + 8, none, true);
    entry.view.setUint16(entry.offset + 12, 8, true);
    entry.view.setUint8(entry.offset + 14, 0, true);
    entry.view.setUint8(entry.offset + 15, 0x10, true);
    entry.view.setUint32(entry.offset + 16, Number(value), true);
    entry.raw = none;
    entry.type = 0x10;
    entry.value = Number(value);
    entry.text = String(value);
}

function setBoolean(element, name, value, pool) {
    const existing = attr(element, name);
    const entry = existing || addAttribute(pool, element, name);
    entry.view.setUint32(entry.offset + 8, none, true);
    entry.view.setUint16(entry.offset + 12, 8, true);
    entry.view.setUint8(entry.offset + 14, 0, true);
    entry.view.setUint8(entry.offset + 15, 0x12, true);
    entry.view.setUint32(entry.offset + 16, value ? 1 : 0, true);
    entry.raw = none;
    entry.type = 0x12;
    entry.value = value ? 1 : 0;
    entry.text = String(Boolean(value));
}

function addAttribute(pool, element, name) {
    const item = element.item;
    const current = item.bytes;
    const view = new DataView(current.buffer, current.byteOffset, current.byteLength);
    const header = view.getUint16(2, true);
    const ext = header;
    const start = ext + view.getUint16(ext + 8, true);
    const size = view.getUint16(ext + 10, true);
    const count = view.getUint16(ext + 12, true);
    const offset = start + size * count;
    const attribute = new Uint8Array(size);
    const attributeView = new DataView(attribute.buffer);
    attributeView.setUint32(0, pool.add(androidns), true);
    attributeView.setUint32(4, pool.add(name), true);
    attributeView.setUint32(8, none, true);
    attributeView.setUint16(12, 8, true);
    const updated = merge([current.subarray(0, offset), attribute, current.subarray(offset)]);
    const updatedView = new DataView(updated.buffer);
    updatedView.setUint32(4, updated.length, true);
    updatedView.setUint16(ext + 12, count + 1, true);
    item.bytes = updated;
    for (const existing of element.attrs) existing.view = updatedView;
    const record = {
        namespace: androidns,
        name,
        raw: none,
        type: 0,
        value: 0,
        text: "",
        offset,
        view: updatedView,
        element
    };
    element.attrs.push(record);
    return record;
}

function addElement(parsed, parent, name) {
    const nameIndex = parsed.pool.add(name);
    const start = new Uint8Array(36);
    const startView = new DataView(start.buffer);
    startView.setUint16(0, 0x102, true);
    startView.setUint16(2, 16, true);
    startView.setUint32(4, start.length, true);
    startView.setUint32(12, none, true);
    startView.setUint32(16, none, true);
    startView.setUint32(20, nameIndex, true);
    startView.setUint16(24, 20, true);
    startView.setUint16(26, 20, true);
    const startItem = {type: 0x102, bytes: start};
    const end = new Uint8Array(24);
    const endView = new DataView(end.buffer);
    endView.setUint16(0, 0x103, true);
    endView.setUint16(2, 16, true);
    endView.setUint32(4, end.length, true);
    endView.setUint32(12, none, true);
    endView.setUint32(16, none, true);
    endView.setUint32(20, nameIndex, true);
    const endItem = {type: 0x103, bytes: end};
    const itemIndex = parsed.items.indexOf(parent.item);
    if (itemIndex < 0) throw new Error("The manifest element could not be positioned.");
    parsed.items.splice(itemIndex + 1, 0, startItem, endItem);
    const element = {
        name,
        parent,
        children: [],
        attrs: [],
        item: startItem,
        attrStart: 36,
        attrSize: 20
    };
    parent.children.push(element);
    parsed.elements.push(element);
    return element;
}

function updateResourceMap(parsed) {
    let item = parsed.items.find(entry => entry.type === 0x180);
    if (!item && !parsed.pool.hasAdditions()) return;
    if (!item) {
        const bytes = new Uint8Array(8 + parsed.pool.count() * 4);
        const view = new DataView(bytes.buffer);
        view.setUint16(0, 0x180, true);
        view.setUint16(2, 8, true);
        view.setUint32(4, bytes.length, true);
        item = {type: 0x180, bytes};
        const poolIndex = parsed.items.findIndex(entry => entry.type === 1);
        parsed.items.splice(poolIndex + 1, 0, item);
    } else {
        const oldView = new DataView(item.bytes.buffer, item.bytes.byteOffset, item.bytes.byteLength);
        const header = oldView.getUint16(2, true);
        const count = parsed.pool.count();
        const bytes = new Uint8Array(header + count * 4);
        bytes.set(item.bytes.subarray(0, Math.min(item.bytes.length, bytes.length)));
        const view = new DataView(bytes.buffer);
        view.setUint32(4, bytes.length, true);
        item.bytes = bytes;
    }
    const header = new DataView(item.bytes.buffer, item.bytes.byteOffset, item.bytes.byteLength).getUint16(2, true);
    const view = new DataView(item.bytes.buffer, item.bytes.byteOffset, item.bytes.byteLength);
    for (const [name, id] of resourceIds) {
        const index = parsed.pool.index(name);
        if (index !== undefined && header + (index + 1) * 4 <= item.bytes.length) {
            view.setUint32(header + index * 4, id, true);
        }
    }
}

function serialize(parsed) {
    updateResourceMap(parsed);
    const children = [];
    for (const item of parsed.items) {
        if (item.type === 1) item.bytes = parsed.pool.write();
        children.push(item.bytes);
    }
    const output = merge([parsed.bytes.subarray(0, parsed.root.header), ...children]);
    new DataView(output.buffer, output.byteOffset, output.byteLength).setUint32(4, output.length, true);
    return output;
}

export function inspectManifest(bytes) {
    const parsed = parse(bytes);
    const root = parsed.elements.find(item => !item.parent && item.name === "manifest");
    if (!root) throw new Error("The package manifest root element is missing.");
    const app = root.children.find(item => item.name === "application");
    const sdk = root.children.find(item => item.name === "uses-sdk");
    const components = app?.children.filter(item => ["activity", "activity-alias", "service", "receiver", "provider"].includes(item.name)) || [];
    const readAttrs = element => Object.fromEntries(element.attrs.filter(item => item.namespace === androidns).map(item => [item.name, item.text]));
    const permissions = root.children.filter(item => item.name.startsWith("uses-permission")).map(item => ({
        name: attr(item, "name")?.text || "(resource reference)",
        maxSdk: attr(item, "maxSdkVersion")?.text || "",
        flags: attr(item, "usesPermissionFlags")?.text || ""
    }));
    const features = root.children.filter(item => item.name === "uses-feature").map(item => ({
        name: attr(item, "name")?.text || "",
        glEsVersion: attr(item, "glEsVersion")?.text || "",
        required: attr(item, "required")?.text || "true"
    }));
    const componentInfo = components.map(item => ({
        type: item.name,
        name: attr(item, "name")?.text || "(unnamed)",
        launchable: item.children.some(filter =>
            filter.name === "intent-filter"
            && filter.children.some(child => child.name === "action" && attr(child, "name")?.text === "android.intent.action.MAIN")
            && filter.children.some(child => child.name === "category" && attr(child, "name")?.text === "android.intent.category.LAUNCHER")
        ),
        exported: attr(item, "exported")?.text || "default",
        permission: attr(item, "permission")?.text || "",
        intentFilters: item.children.filter(child => child.name === "intent-filter").map(filter => ({
            actions: filter.children.filter(child => child.name === "action").map(child => attr(child, "name")?.text || ""),
            categories: filter.children.filter(child => child.name === "category").map(child => attr(child, "name")?.text || "")
        }))
    }));
    return {
        package: attr(root, "package", "")?.text || "",
        split: attr(root, "split", "")?.text || "",
        label: attr(app, "label")?.text || "",
        versionName: attr(root, "versionName")?.text || "",
        versionCode: attr(root, "versionCode")?.text || "",
        minSdk: attr(sdk, "minSdkVersion")?.text || "",
        targetSdk: attr(sdk, "targetSdkVersion")?.text || "",
        compileSdk: attr(root, "platformBuildVersionCode", "")?.text || "",
        application: readAttrs(app || {attrs: []}),
        permissions,
        features,
        components: componentInfo,
        intentFilters: componentInfo.reduce((sum, item) => sum + item.intentFilters.length, 0),
        screenSupport: root.children.filter(item => item.name === "supports-screens").map(readAttrs),
        usesConfigurations: root.children.filter(item => item.name === "uses-configuration").map(readAttrs),
        packageAttributes: readAttrs(root),
        elements: parsed.elements.map(item => ({name: item.name, attrs: readAttrs(item)}))
    };
}

export function patchManifest(bytes, edits) {
    const parsed = parse(bytes);
    const root = parsed.elements.find(item => !item.parent && item.name === "manifest");
    const app = root?.children.find(item => item.name === "application");
    let sdk = root?.children.find(item => item.name === "uses-sdk");
    if (!root || !app) throw new Error("This package manifest is missing required elements.");
    if (edits.label !== undefined) setString(parsed.pool, app, "label", edits.label);
    if (edits.versionName !== undefined) setString(parsed.pool, root, "versionName", edits.versionName);
    if (edits.versionCode !== undefined) setNumber(root, "versionCode", edits.versionCode, parsed.pool);
    if (edits.minSdk !== undefined || edits.targetSdk !== undefined) {
        if (!sdk) sdk = addElement(parsed, root, "uses-sdk");
        if (edits.minSdk !== undefined) setNumber(sdk, "minSdkVersion", edits.minSdk, parsed.pool);
        if (edits.targetSdk !== undefined) setNumber(sdk, "targetSdkVersion", edits.targetSdk, parsed.pool);
    }
    if (edits.extractNativeLibs) setBoolean(app, "extractNativeLibs", true, parsed.pool);
    if (edits.exportedStrategy) {
        for (const component of parsed.elements.filter(item =>
            ["activity", "activity-alias", "service", "receiver", "provider"].includes(item.name)
            && item.children.some(child => child.name === "intent-filter")
            && !attr(item, "exported")
        )) {
            setBoolean(component, "exported", component.children.some(filter =>
                filter.name === "intent-filter"
                && filter.children.some(child => child.name === "action" && attr(child, "name")?.text === "android.intent.action.MAIN")
                && filter.children.some(child => child.name === "category" && attr(child, "name")?.text === "android.intent.category.LAUNCHER")
            ), parsed.pool);
        }
    }
    return serialize(parsed);
}
