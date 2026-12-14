const encoder = new TextEncoder();
const rsaOid = "1.2.840.113549.1.1.1";
const sha256Oid = "2.16.840.1.101.3.4.2.1";
const sha256WithRsaOid = "1.2.840.113549.1.1.11";
const dataOid = "1.2.840.113549.1.7.1";
const signedDataOid = "1.2.840.113549.1.7.2";
const commonNameOid = "2.5.4.3";

function der(tag, value) {
    const bytes = value instanceof Uint8Array ? value : new Uint8Array(value);
    let length;
    if (bytes.length < 128) length = Uint8Array.of(bytes.length);
    else {
        const parts = [];
        for (let size = bytes.length; size; size = Math.floor(size / 256)) parts.unshift(size & 255);
        length = Uint8Array.of(0x80 | parts.length, ...parts);
    }
    const output = new Uint8Array(1 + length.length + bytes.length);
    output[0] = tag;
    output.set(length, 1);
    output.set(bytes, 1 + length.length);
    return output;
}

function join(...values) {
    const output = new Uint8Array(values.reduce((sum, value) => sum + value.length, 0));
    let offset = 0;
    for (const value of values) {
        output.set(value, offset);
        offset += value.length;
    }
    return output;
}

function sequence(...values) {
    return der(0x30, join(...values));
}

function set(...values) {
    return der(0x31, join(...values));
}

function integer(value) {
    let bytes;
    if (typeof value === "number") {
        let number = BigInt(value);
        const output = [];
        do {
            output.unshift(Number(number & 255n));
            number >>= 8n;
        } while (number > 0n);
        bytes = Uint8Array.from(output);
    } else bytes = new Uint8Array(value);
    if (!bytes.length) bytes = Uint8Array.of(0);
    if (bytes[0] & 0x80) bytes = join(Uint8Array.of(0), bytes);
    return der(0x02, bytes);
}

function oid(value) {
    const parts = value.split(".").map(Number);
    const output = [40 * parts[0] + parts[1]];
    for (const number of parts.slice(2)) {
        let remainder = number;
        const bytes = [remainder & 0x7f];
        while ((remainder = Math.floor(remainder / 128))) bytes.unshift(0x80 | (remainder & 0x7f));
        output.push(...bytes);
    }
    return der(0x06, Uint8Array.from(output));
}

function algorithm(identifier) {
    return sequence(oid(identifier), der(0x05, new Uint8Array()));
}

function name() {
    return sequence(set(sequence(oid(commonNameOid), der(0x13, encoder.encode("APK Toolbox")))));
}

function formatTime(date) {
    const year = String(date.getUTCFullYear() % 100).padStart(2, "0");
    const value = year
        + String(date.getUTCMonth() + 1).padStart(2, "0")
        + String(date.getUTCDate()).padStart(2, "0")
        + String(date.getUTCHours()).padStart(2, "0")
        + String(date.getUTCMinutes()).padStart(2, "0")
        + String(date.getUTCSeconds()).padStart(2, "0")
        + "Z";
    return der(0x17, encoder.encode(value));
}

async function certificate(key) {
    const publicKey = new Uint8Array(await crypto.subtle.exportKey("spki", key.publicKey));
    const serial = crypto.getRandomValues(new Uint8Array(16));
    serial[0] &= 0x7f;
    if (serial.every(byte => byte === 0)) serial[serial.length - 1] = 1;
    const issuer = name();
    const signatureAlgorithm = algorithm(sha256WithRsaOid);
    const now = new Date();
    const expiry = new Date(now);
    expiry.setUTCFullYear(now.getUTCFullYear() + 20);
    const toSign = sequence(
        der(0xa0, integer(2)),
        integer(serial),
        signatureAlgorithm,
        issuer,
        sequence(formatTime(new Date(now.getTime() - 86400000)), formatTime(expiry)),
        issuer,
        publicKey
    );
    const signature = new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key.privateKey, toSign));
    return {bytes: sequence(toSign, signatureAlgorithm, der(0x03, join(Uint8Array.of(0), signature))), issuer, serial};
}

function wrappedLine(value) {
    const output = [];
    let line = "";
    let lineBytes = 0;
    let continuation = false;
    for (const character of value) {
        const encodedLength = encoder.encode(character).length;
        const limit = continuation ? 71 : 72;
        if (line && lineBytes + encodedLength > limit) {
            output.push((continuation ? " " : "") + line);
            line = "";
            lineBytes = 0;
            continuation = true;
        }
        line += character;
        lineBytes += encodedLength;
    }
    if (line || !value.length) output.push((continuation ? " " : "") + line);
    return output.join("\r\n") + "\r\n";
}

async function digest(bytes) {
    return new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
}

function base64(bytes) {
    let binary = "";
    for (let offset = 0; offset < bytes.length; offset += 0x8000) {
        binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
    }
    return btoa(binary);
}

function manifestText(entries, hashes) {
    let output = wrappedLine("Manifest-Version: 1.0") + wrappedLine("Created-By: apk toolbox") + "\r\n";
    const sections = new Map();
    for (const name of [...entries.keys()].sort()) {
        const section = wrappedLine("Name: " + name)
            + wrappedLine("SHA-256-Digest: " + base64(hashes.get(name)))
            + "\r\n";
        output += section;
        sections.set(name, encoder.encode(section));
    }
    return {bytes: encoder.encode(output), sections};
}

function signatureText(manifestHash, sections) {
    let output = wrappedLine("Signature-Version: 1.0")
        + wrappedLine("Created-By: apk toolbox")
        + wrappedLine("X-Android-APK-Signed: 2")
        + wrappedLine("SHA-256-Digest-Manifest: " + base64(manifestHash))
        + "\r\n";
    for (const [name, hash] of sections) {
        output += wrappedLine("Name: " + name);
        output += wrappedLine("SHA-256-Digest: " + base64(hash));
        output += "\r\n";
    }
    return encoder.encode(output);
}

function isSignatureFile(path) {
    return /^META-INF\/(?:MANIFEST\.MF|[^/]+\.(?:SF|RSA|DSA|EC)|SIG-[^/]+)$/i.test(path);
}

export async function signApkFiles(source) {
    if (!globalThis.crypto?.subtle || !globalThis.crypto?.getRandomValues) throw new Error("This browser cannot create a signing key.");
    const entries = new Map();
    for (const [path, content] of Object.entries(source)) {
        if (isSignatureFile(path)) continue;
        if (path.includes("\r") || path.includes("\n")) throw new Error("An APK path cannot be safely signed.");
        entries.set(path, content instanceof Uint8Array ? content : new Uint8Array(content));
    }
    if (!entries.has("AndroidManifest.xml")) throw new Error("The APK has no AndroidManifest.xml.");
    const key = await crypto.subtle.generateKey({
        name: "RSASSA-PKCS1-v1_5",
        modulusLength: 2048,
        publicExponent: new Uint8Array([1, 0, 1]),
        hash: "SHA-256"
    }, true, ["sign", "verify"]);
    const digests = new Map();
    for (const [path, bytes] of entries) digests.set(path, await digest(bytes));
    const manifestResult = manifestText(entries, digests);
    const sectionDigests = new Map();
    for (const [name, section] of manifestResult.sections) sectionDigests.set(name, await digest(section));
    const signatureFileBytes = signatureText(await digest(manifestResult.bytes), sectionDigests);
    const keyCertificate = await certificate(key);
    const signature = new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key.privateKey, signatureFileBytes));
    const signer = sequence(
        integer(1),
        sequence(keyCertificate.issuer, integer(keyCertificate.serial)),
        algorithm(sha256Oid),
        algorithm(sha256WithRsaOid),
        der(0x04, signature)
    );
    const signedData = sequence(
        integer(1),
        set(algorithm(sha256Oid)),
        sequence(oid(dataOid)),
        der(0xa0, keyCertificate.bytes),
        set(signer)
    );
    const block = sequence(oid(signedDataOid), der(0xa0, signedData));
    const files = Object.fromEntries([
        ["META-INF/MANIFEST.MF", manifestResult.bytes],
        ["META-INF/APKTOOLBOX.SF", signatureFileBytes],
        ["META-INF/APKTOOLBOX.RSA", block],
        ...entries
    ]);
    return {files, key, certificatebytes: keyCertificate.bytes};
}

/*//////////////////////////////////////////////////////////////////////*/

function uint32(value) {
    const bytes = new Uint8Array(4);
    new DataView(bytes.buffer).setUint32(0, value, true);
    return bytes;
}

function uint64(value) {
    const bytes = new Uint8Array(8);
    new DataView(bytes.buffer).setBigUint64(0, BigInt(value), true);
    return bytes;
}

function lengthprefixed(bytes) {
    return join(uint32(bytes.length), bytes);
}

export async function signApkArchive(archive, end, key, certificatebytes) {
    const directory = new DataView(archive.buffer, archive.byteOffset, archive.byteLength).getUint32(end + 16, true);
    const sections = [archive.subarray(0, directory), archive.subarray(directory, end), archive.subarray(end)];
    const chunks = [];
    const chunksize = 1024 * 1024;
    for (const section of sections) {
        for (let offset = 0; offset < section.length; offset += chunksize) {
            const chunk = section.subarray(offset, offset + chunksize);
            chunks.push(await digest(join(Uint8Array.of(0xa5), uint32(chunk.length), chunk)));
        }
    }
    const contentdigest = await digest(join(Uint8Array.of(0x5a), uint32(chunks.length), ...chunks));
    const algorithmid = uint32(0x0103);
    const signeddata = join(
        lengthprefixed(lengthprefixed(join(algorithmid, lengthprefixed(contentdigest)))),
        lengthprefixed(lengthprefixed(certificatebytes)),
        uint32(0)
    );
    const signature = new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key.privateKey, signeddata));
    const publickey = new Uint8Array(await crypto.subtle.exportKey("spki", key.publicKey));
    const signer = join(
        lengthprefixed(signeddata),
        lengthprefixed(lengthprefixed(join(algorithmid, lengthprefixed(signature)))),
        lengthprefixed(publickey)
    );
    const value = lengthprefixed(lengthprefixed(signer));
    const pair = join(uint64(4 + value.length), uint32(0x7109871a), value);
    const size = uint64(pair.length + 24);
    const block = join(size, pair, size, encoder.encode("APK Sig Block 42"));
    const newend = sections[2].slice();
    new DataView(newend.buffer).setUint32(16, directory + block.length, true);
    return join(sections[0], block, sections[1], newend);
}
