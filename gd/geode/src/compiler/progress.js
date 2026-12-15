export function meter(progress, total) {
  const loaded = new Map();
  let current = 0;
  let last = 0;
  progress("loading converter", 0, total, "bytes");
  return (key, size) => {
    const previous = loaded.get(key) || 0;
    if (size <= previous) return;
    current += size - previous;
    loaded.set(key, size);
    const now = performance.now();
    if (now - last < 50 && current < total) return;
    last = now;
    progress("loading converter", Math.min(current, total), total, "bytes");
  };
}

/*//////////////////////////////////////////////////////////////////////*/

export async function readbytes(response, key, size, update) {
  const reader = response.body.getReader();
  const bytes = new Uint8Array(size);
  let offset = 0;
  try {
    while (true) {
      const {value, done} = await reader.read();
      if (done) break;
      if (offset + value.length > size) {
        await reader.cancel();
        throw new Error("unexpected download size..");
      }
      bytes.set(value, offset);
      offset += value.length;
      update(key, offset);
    }
  } finally {
    reader.releaseLock();
  }
  if (offset !== size) throw new Error("incomplete download..");
  return bytes.buffer;
}
