const encoder = new TextEncoder();
const limit = 4096;

function layout(sprites, divisor) {
  const frames = sprites.map(({name, image}) => ({
    name, image,
    width: Math.max(1, Math.floor(image.width / divisor)),
    height: Math.max(1, Math.floor(image.height / divisor))
  })).sort((a, b) => b.height - a.height || b.width - a.width || a.name.localeCompare(b.name));
  const area = frames.reduce((sum, frame) => sum + frame.width * frame.height, 0);
  let target = Math.max(Math.ceil(Math.sqrt(area)), ...frames.map(frame => frame.width));
  while (target <= limit) {
    const rows = [];
    let width = 0;
    let height = 0;
    for (const frame of frames) {
      let row = rows.find(item => item.x + frame.width <= target);
      if (!row) {
        row = {x: 0, y: height ? height + 2 : 0};
        rows.push(row);
        height = row.y + frame.height;
      }
      frame.x = row.x;
      frame.y = row.y;
      width = Math.max(width, row.x + frame.width);
      row.x += frame.width + 2;
    }
    if (height <= limit) return {frames, width, height};
    if (target === limit) break;
    target = Math.min(limit, Math.ceil(target * 1.25));
  }
  throw new Error("spritesheet is too large..");
}

/*//////////////////////////////////////////////////////////////////////*/

function xml(name) {
  return name.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

function plist(texture, {frames, width, height}) {
  const entries = frames.map(frame => {
    const size = "{" + frame.width + "," + frame.height + "}";
    const rect = "{{" + frame.x + "," + frame.y + "}," + size + "}";
    return `<key>${xml(frame.name)}</key><dict>
      <key>spriteOffset</key><string>{0,0}</string>
      <key>spriteSize</key><string>${size}</string>
      <key>spriteSourceSize</key><string>${size}</string>
      <key>textureRect</key><string>${rect}</string>
      <key>textureRotated</key><false/>
    </dict>`;
  });
  return encoder.encode(`<?xml version="1.0" encoding="UTF-8"?>
    <!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
    <plist version="1.0"><dict>
      <key>frames</key><dict>${entries.join("\n")}</dict>
      <key>metadata</key><dict>
        <key>format</key><integer>3</integer>
        <key>realTextureFileName</key><string>${xml(texture)}</string>
        <key>size</key><string>{${width},${height}}</string>
        <key>textureFileName</key><string>${xml(texture)}</string>
      </dict>
    </dict></plist>`);
}

/*//////////////////////////////////////////////////////////////////////*/

async function pack(output, id, name, sprites, signal) {
  for (const [suffix, divisor] of [["-uhd", 1], ["-hd", 2], ["", 4]]) {
    signal.throwIfAborted();
    const path = id + "/" + name + suffix;
    const base = "resources/" + path;
    if (output.has(base + ".png") || output.has(base + ".plist")) throw new Error("duplicate sheet " + name);
    const sheet = layout(sprites, divisor);
    const canvas = new OffscreenCanvas(sheet.width, sheet.height);
    const context = canvas.getContext("2d");
    context.imageSmoothingQuality = "high";
    for (const frame of sheet.frames) {
      context.drawImage(frame.image, frame.x, frame.y, frame.width, frame.height);
    }
    const blob = await canvas.convertToBlob({type: "image/png"});
    output.set(base + ".png", new Uint8Array(await blob.arrayBuffer()));
    output.set(base + ".plist", plist(path + ".png", sheet));
    canvas.width = 0;
  }
}

export async function sheets(output, files, manifest, signal, safe, matches) {
  for (const [sheet, patterns] of Object.entries(manifest.resources.spritesheets)) {
    if (!safe(sheet) || sheet.includes("/") || !Array.isArray(patterns)) throw new Error("invalid spritesheet");
    const sprites = [];
    const names = new Set();
    let pixels = 0;
    try {
      for (const [path, bytes] of files) {
        signal.throwIfAborted();
        if (!safe(path) || !patterns.some(pattern => matches(pattern, path))) continue;
        const name = manifest.id + "/" + path.split("/").at(-1).replace(/(?:-uhd|-hd)?\.png$/i, ".png");
        if (names.has(name)) throw new Error("duplicate frame " + name);
        names.add(name);
        if (!/\.png$/i.test(name) || bytes.length < 24) throw new Error("expected PNG sprite " + path);
        const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        const width = view.getUint32(16);
        const height = view.getUint32(20);
        pixels += width * height;
        if (view.getUint32(0) !== 0x89504e47 || !width || !height || width > limit || height > limit || pixels > limit * limit) {
          throw new Error("invalid or oversized sprite " + path);
        }
        const image = await createImageBitmap(new Blob([bytes], {type: "image/png"}));
        sprites.push({name, image});
      }
      if (!sprites.length) throw new Error("no sprites found for " + sheet);
      await pack(output, manifest.id, sheet, sprites, signal);
    } finally {
      for (const sprite of sprites) sprite.image.close();
    }
  }
}
