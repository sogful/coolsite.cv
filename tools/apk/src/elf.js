const architectures = new Map([
    [3, "x86"],
    [40, "armeabi / arm"],
    [62, "x86_64"],
    [183, "arm64-v8a"]
]);

function bounds(bytes, offset, length) {
    return Number.isSafeInteger(offset) && Number.isSafeInteger(length)
        && offset >= 0 && length >= 0 && offset + length <= bytes.length;
}

export function inspectElf(bytes) {
    if (bytes.length < 52 || bytes[0] !== 0x7f || bytes[1] !== 0x45 || bytes[2] !== 0x4c || bytes[3] !== 0x46) {
        throw new Error("This is not a supported ELF binary.");
    }
    const bits = bytes[4] === 1 ? 32 : bytes[4] === 2 ? 64 : 0;
    const little = bytes[5] === 1;
    if (!bits || ![1, 2].includes(bytes[5])) throw new Error("The ELF class or byte order is unsupported.");
    if (bits === 64 && bytes.length < 64) throw new Error("The ELF header is incomplete.");
    const decoder = new TextDecoder();
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const word = (offset, size) => size === 8 ? Number(view.getBigUint64(offset, little)) : view.getUint32(offset, little);
    const machine = view.getUint16(18, little);
    const sectionOffset = word(bits === 32 ? 32 : 40, bits === 32 ? 4 : 8);
    const sectionSize = view.getUint16(bits === 32 ? 46 : 58, little);
    const sectionCount = view.getUint16(bits === 32 ? 48 : 60, little);
    const nameIndex = view.getUint16(bits === 32 ? 50 : 62, little);
    const minimumSectionSize = bits === 32 ? 40 : 64;
    if (sectionCount > 20000 || sectionSize < minimumSectionSize || !bounds(bytes, sectionOffset, sectionCount * sectionSize)) {
        throw new Error("The ELF section table is incomplete or too large.");
    }
    const sections = [];
    for (let index = 0; index < sectionCount; index++) {
        const offset = sectionOffset + index * sectionSize;
        const section = {
            nameIndex: view.getUint32(offset, little),
            type: view.getUint32(offset + 4, little),
            fileOffset: word(offset + (bits === 32 ? 16 : 24), bits === 32 ? 4 : 8),
            size: word(offset + (bits === 32 ? 20 : 32), bits === 32 ? 4 : 8),
            link: view.getUint32(offset + (bits === 32 ? 24 : 40), little),
            entrySize: word(offset + (bits === 32 ? 36 : 56), bits === 32 ? 4 : 8)
        };
        if (section.type !== 8 && !bounds(bytes, section.fileOffset, section.size)) throw new Error("An ELF section exceeds the library.");
        sections.push(section);
    }
    const nameSection = sections[nameIndex];
    if (!nameSection) throw new Error("The ELF section-name table is missing.");
    const names = bytes.subarray(nameSection.fileOffset, nameSection.fileOffset + nameSection.size);
    const sectionName = index => {
        if (index >= names.length) return "";
        let end = index;
        while (end < names.length && names[end]) end++;
        return decoder.decode(names.subarray(index, end));
    };
    for (const section of sections) section.name = sectionName(section.nameIndex);

    const dynamicsize = bits === 32 ? 4 : 8;
    const textrelocations = sections.filter(section => section.type === 6).some(section => {
        const end = section.fileOffset + section.size;
        for (let offset = section.fileOffset; offset + dynamicsize * 2 <= end; offset += dynamicsize * 2) {
            const tag = word(offset, dynamicsize);
            if (!tag) break;
            if (tag === 22 || (tag === 30 && (word(offset + dynamicsize, dynamicsize) & 4))) return true;
        }
        return false;
    });

    const symbols = [];
    for (const table of sections.filter(section => section.type === 2 || section.type === 11)) {
        const strings = sections[table.link];
        if (!strings || table.entrySize < (bits === 32 ? 16 : 24)) continue;
        const count = Math.min(Math.floor(table.size / table.entrySize), 250000);
        for (let index = 0; index < count; index++) {
            const offset = table.fileOffset + index * table.entrySize;
            const nameOffset = view.getUint32(offset, little);
            if (!nameOffset) continue;
            const start = strings.fileOffset + nameOffset;
            const end = bytes.indexOf(0, start);
            if (!bounds(bytes, start, 1) || end < 0 || end >= strings.fileOffset + strings.size) continue;
            const name = decoder.decode(bytes.subarray(start, end));
            if (!name || name.startsWith("$")) continue;
            const info = bytes[offset + (bits === 32 ? 12 : 4)];
            const sectionIndex = view.getUint16(offset + (bits === 32 ? 14 : 6), little);
            symbols.push({
                name,
                binding: info >> 4 === 1 ? "global" : info >> 4 === 2 ? "weak" : "local",
                type: ["notype", "object", "function", "section", "file", "common", "tls"][info & 15] || "other",
                defined: sectionIndex !== 0
            });
        }
    }
    const unique = [...new Map(symbols.map(item => [item.name + "\0" + item.binding + "\0" + item.type, item])).values()];
    const sectionsOfInterest = sections.filter(item => /debug|symtab|dynsym|gnu_debuglink/i.test(item.name))
        .map(({name, size, type}) => ({name, size, type}));
    return {
        bits,
        textrelocations,
        byteOrder: little ? "little-endian" : "big-endian",
        machine,
        architecture: architectures.get(machine) || "unknown (" + machine + ")",
        symbols: unique,
        sections: sectionsOfInterest
    };
}
