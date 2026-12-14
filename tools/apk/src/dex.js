function range(bytes, offset, length, message) {
    if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(length) || offset < 0 || length < 0 || offset + length > bytes.length) {
        throw new Error(message);
    }
}

function uleb(bytes, offset) {
    let value = 0;
    let shift = 0;
    for (let count = 0; count < 5; count++) {
        range(bytes, offset + count, 1, "A DEX integer is incomplete.");
        const byte = bytes[offset + count];
        value |= (byte & 0x7f) << shift;
        if (!(byte & 0x80)) return [value >>> 0, offset + count + 1];
        shift += 7;
    }
    throw new Error("A DEX integer is too long.");
}

function mutf8(bytes, offset) {
    const units = [];
    for (let count = 0; count < bytes.length; count++) {
        const first = bytes[offset++];
        if (first === 0) {
            let result = "";
            for (let index = 0; index < units.length; index += 8192) {
                result += String.fromCharCode(...units.slice(index, index + 8192));
            }
            return result;
        }
        if (first < 0x80) units.push(first);
        else if ((first & 0xe0) === 0xc0) {
            const second = bytes[offset++];
            if ((second & 0xc0) !== 0x80) throw new Error("A DEX string has invalid modified UTF-8.");
            units.push(((first & 0x1f) << 6) | (second & 0x3f));
            count++;
        } else if ((first & 0xf0) === 0xe0) {
            const second = bytes[offset++];
            const third = bytes[offset++];
            if ((second & 0xc0) !== 0x80 || (third & 0xc0) !== 0x80) throw new Error("A DEX string has invalid modified UTF-8.");
            units.push(((first & 15) << 12) | ((second & 63) << 6) | (third & 63));
            count += 2;
        } else throw new Error("A DEX string uses an unsupported encoding.");
        if (units.length > 1000000) throw new Error("A DEX string is too long.");
    }
    throw new Error("A DEX string is missing its terminator.");
}

function checkedTable(view, count, offset, width, length, label) {
    if (count > 1000000) throw new Error("The DEX " + label + " table is too large.");
    if (count && (!offset || offset < 112 || offset + count * width > length)) throw new Error("The DEX " + label + " table is incomplete.");
}

export function inspectDex(bytes) {
    if (bytes.length < 112 || !/^dex\n0(?:35|36|37|38|39|40|41)\0$/.test(String.fromCharCode(...bytes.subarray(0, 8)))) {
        throw new Error("This DEX file is invalid or uses an unsupported format.");
    }
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const fileSize = view.getUint32(32, true);
    const headerSize = view.getUint32(36, true);
    const endian = view.getUint32(40, true);
    if (fileSize > bytes.length || fileSize < 112 || headerSize !== 112 || endian !== 0x12345678) {
        throw new Error("The DEX header is invalid or uses an unsupported byte order.");
    }
    const counts = {
        strings: view.getUint32(56, true),
        types: view.getUint32(64, true),
        fields: view.getUint32(80, true),
        methods: view.getUint32(88, true),
        classes: view.getUint32(96, true)
    };
    const offsets = {
        strings: view.getUint32(60, true),
        types: view.getUint32(68, true),
        fields: view.getUint32(84, true),
        methods: view.getUint32(92, true),
        classes: view.getUint32(100, true)
    };
    checkedTable(view, counts.strings, offsets.strings, 4, fileSize, "string-id");
    checkedTable(view, counts.types, offsets.types, 4, fileSize, "type-id");
    checkedTable(view, counts.fields, offsets.fields, 8, fileSize, "field-id");
    checkedTable(view, counts.methods, offsets.methods, 8, fileSize, "method-id");
    checkedTable(view, counts.classes, offsets.classes, 32, fileSize, "class-def");

    const strings = new Array(counts.strings);
    function string(index) {
        if (!Number.isInteger(index) || index < 0 || index >= counts.strings) throw new Error("A DEX string index is invalid.");
        if (strings[index] !== undefined) return strings[index];
        const dataOffset = view.getUint32(offsets.strings + index * 4, true);
        if (dataOffset < 112 || dataOffset >= fileSize) throw new Error("A DEX string offset is invalid.");
        const [declared, start] = uleb(bytes, dataOffset);
        const value = mutf8(bytes.subarray(0, fileSize), start);
        if (value.length !== declared) throw new Error("A DEX string length does not match its header.");
        strings[index] = value;
        return value;
    }

    const types = Array.from({length: counts.types}, (_, index) => {
        const stringIndex = view.getUint32(offsets.types + index * 4, true);
        return string(stringIndex);
    });
    const fields = [];
    for (let index = 0; index < counts.fields; index++) {
        const offset = offsets.fields + index * 8;
        const classIndex = view.getUint16(offset, true);
        const typeIndex = view.getUint16(offset + 2, true);
        const nameIndex = view.getUint32(offset + 4, true);
        if (!types[classIndex] || !types[typeIndex]) throw new Error("A DEX field uses an invalid type index.");
        fields.push(types[classIndex] + " " + types[typeIndex] + " " + string(nameIndex));
    }
    const methods = [];
    for (let index = 0; index < counts.methods; index++) {
        const offset = offsets.methods + index * 8;
        const classIndex = view.getUint16(offset, true);
        const protoIndex = view.getUint16(offset + 2, true);
        const nameIndex = view.getUint32(offset + 4, true);
        if (!types[classIndex] || protoIndex >= view.getUint32(72, true)) throw new Error("A DEX method uses an invalid index.");
        methods.push(types[classIndex] + "->" + string(nameIndex));
    }
    const classes = [];
    for (let index = 0; index < counts.classes; index++) {
        const offset = offsets.classes + index * 32;
        const classIndex = view.getUint32(offset, true);
        if (!types[classIndex]) throw new Error("A DEX class uses an invalid type index.");
        classes.push(types[classIndex]);
    }
    const extractedStrings = [];
    for (let index = 0; index < counts.strings; index++) {
        const value = string(index);
        if (value.length > 1 && /[\p{L}\p{N}_.$:/ -]{2,}/u.test(value)) extractedStrings.push(value);
    }
    return {
        version: String.fromCharCode(...bytes.subarray(4, 7)),
        counts,
        classes,
        fields,
        methods,
        strings: extractedStrings,
        stringCount: counts.strings
    };
}
