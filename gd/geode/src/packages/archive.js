const decoder = new TextDecoder();
const manifestlimit = 1024 * 1024;
const directorylimit = 16 * 1024 * 1024;
const manifestname = "mod.json";

async function read(file, offset, length) {
  if (offset < 0 || length < 0 || offset + length > file.size) {
    throw new Error("the package has an invalid zip directory.");
  }
  return new DataView(await file.slice(offset, offset + length).arrayBuffer());
}

async function directory(file) {
  const start = Math.max(0, file.size - 65557);
  const tail = await read(file, start, file.size - start);
  for (let pos = tail.byteLength - 22; pos >= 0; pos--) {
    if (tail.getUint32(pos, true) !== 0x06054b50 ||
        pos + 22 + tail.getUint16(pos + 20, true) !== tail.byteLength) continue;

    const split = tail.getUint32(pos + 4, true) !== 0;
    const count = tail.getUint16(pos + 10, true);
    const size = tail.getUint32(pos + 12, true);
    const offset = tail.getUint32(pos + 16, true);
    if (split || count === 65535 || count !== tail.getUint16(pos + 8, true) ||
        size > directorylimit || offset + size > start + pos) {
      throw new Error("the package uses an unsupported zip directory.");
    }
    return {data: await read(file, offset, size), count, offset};
  }
  throw new Error("this file is missing a zip directory.");
}

function entries({data, count}) {
  const bytes = new Uint8Array(data.buffer);
  const names = new Set();
  let manifest;
  let pos = 0;
  for (let index = 0; index < count; index++) {
    if (pos + 46 > bytes.length || data.getUint32(pos, true) !== 0x02014b50) {
      throw new Error("the package has an invalid zip entry.");
    }
    const namestart = pos + 46;
    const nameend = namestart + data.getUint16(pos + 28, true);
    const next = nameend + data.getUint16(pos + 30, true) + data.getUint16(pos + 32, true);
    if (next > bytes.length) throw new Error("the package has a truncated zip entry.");

    const name = decoder.decode(bytes.subarray(namestart, nameend));
    if (name === manifestname) {
      if (manifest) throw new Error("the package contains more than one mod.json.");
      manifest = {
        flags: data.getUint16(pos + 8, true),
        method: data.getUint16(pos + 10, true),
        checksum: data.getUint32(pos + 16, true),
        compressed: data.getUint32(pos + 20, true),
        length: data.getUint32(pos + 24, true),
        offset: data.getUint32(pos + 42, true)
      };
    }
    names.add(name);
    pos = next;
  }
  if (!manifest) throw new Error("there is no mod.json at the root of this package.");
  return {manifest, names};
}

/*//////////////////////////////////////////////////////////////////////*/

function crc32(bytes) {
  let crc = -1;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (~crc) >>> 0;
}

async function zstandard(blob, length) {
  const input = new Uint8Array(await blob.arrayBuffer());
  const fail = () => new Error("mod.json uses an unsupported or invalid Zstandard frame.");
  if (input.length < 8 || new DataView(input.buffer).getUint32(0, true) !== 0xfd2fb528) throw fail();

  const flags = input[4];
  const single = Boolean(flags & 32);
  const checksum = Boolean(flags & 4);
  const sizeflag = flags >> 6;
  if (flags & 0x1b) throw fail();
  const windowsize = 2 ** (10 + (input[5] >> 3));
  if (!single && windowsize + (windowsize / 8) * (input[5] & 7) > 8 * manifestlimit) throw fail();

  const sizebytes = sizeflag ? 2 ** sizeflag : Number(single);
  let offset = (single ? 5 : 6) + sizebytes;
  let last;
  do {
    if (offset + 3 > input.length) throw fail();
    const block = input[offset] | (input[offset + 1] << 8) | (input[offset + 2] << 16);
    const type = (block >> 1) & 3;
    const size = block >> 3;
    if (type === 3 || size > 131072) throw fail();
    last = Boolean(block & 1);
    offset += 3 + (type === 1 ? 1 : size);
  } while (!last);
  if (offset + (checksum ? 4 : 0) !== input.length) throw fail();

  if (single) {
    let declared = sizeflag === 1 ? 256 : 0;
    for (let byte = 0; byte < sizebytes; byte++) declared += input[5 + byte] * 256 ** byte;
    if (declared !== length) throw fail();
  }

  const {Decompress: decoder} = await import("../../../../assets/static/js/fzstd.js");
  const output = new Uint8Array(length);
  let written = 0;
  const stream = new decoder(chunk => {
    if (written + chunk.length > length) throw new Error("mod.json exceeds its declared size.");
    output.set(chunk, written);
    written += chunk.length;
  });
  stream.push(input, true);
  if (written !== length) throw new Error("mod.json has the wrong size.");
  return output;
}

async function decompress(blob, method, length) {
  if (method === 0) return new Uint8Array(await blob.arrayBuffer());
  if (method === 20 || method === 93) return zstandard(blob, length);
  if (method !== 8) throw new Error("mod.json uses an unsupported zip compression method.");

  let stream;
  try {
    stream = new DecompressionStream("deflate-raw");
  } catch {
    throw new Error("this browser cannot read deflate packages.");
  }
  const reader = blob.stream().pipeThrough(stream).getReader();
  const output = new Uint8Array(length);
  let offset = 0;
  try {
    for (;;) {
      const {value, done} = await reader.read();
      if (done) break;
      if (offset + value.length > length) throw new Error("mod.json exceeds its declared size.");
      output.set(value, offset);
      offset += value.length;
    }
  } catch (error) {
    await reader.cancel().catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }
  if (offset !== length) throw new Error("mod.json has the wrong size.");
  return output;
}

async function metadata(file, entry, directoryoffset) {
  const {offset, compressed, length, method, flags, checksum} = entry;
  if (length > manifestlimit || compressed > manifestlimit || flags & 1) {
    throw new Error("mod.json is encrypted or too large to read.");
  }
  const header = await read(file, offset, 30);
  if (header.getUint32(0, true) !== 0x04034b50 || header.getUint16(6, true) !== flags ||
      header.getUint16(8, true) !== method || header.getUint16(26, true) !== manifestname.length) {
    throw new Error("mod.json has an invalid zip header.");
  }
  const name = await read(file, offset + 30, manifestname.length);
  const start = offset + 30 + manifestname.length + header.getUint16(28, true);
  if (decoder.decode(name) !== manifestname || start + compressed > directoryoffset) {
    throw new Error("mod.json points outside the package data.");
  }
  const bytes = await decompress(file.slice(start, start + compressed), method, length);
  if (bytes.length !== length || crc32(bytes) !== checksum) throw new Error("mod.json failed its zip integrity check.");

  try {
    return JSON.parse(decoder.decode(bytes));
  } catch {
    throw new Error("mod.json could not be read as json.");
  }
}

/*//////////////////////////////////////////////////////////////////////*/

export const modid = /^[a-z0-9_-]+\.[a-z0-9_.-]+$/;
export const version = /^v?\d+\.\d+\.\d+(?:-[0-9a-z.-]+)?(?:\+[0-9a-z.-]+)?$/i;

export async function inspect(file) {
  if (!/\.geode$/i.test(file.name)) throw new Error("choose a .geode package.");

  const index = await directory(file);
  const {manifest, names} = entries(index);
  const mod = await metadata(file, manifest, index.offset);
  if (!mod || typeof mod.id !== "string" || mod.id.length > 128 || !modid.test(mod.id) ||
      typeof mod.version !== "string" || !version.test(mod.version) ||
      typeof mod.geode !== "string" || !version.test(mod.geode) ||
      typeof mod.name !== "string" || !mod.name.trim()) {
    throw new Error("mod.json is missing a valid mod id, name, version or Geode version.");
  }
  return {mod, names};
}
