const thumbnails = new Map();
const limit = 200;
const extent = 48;

async function thumbnail(id) {
  const image = new Image();
  image.referrerPolicy = "no-referrer";
  image.src = "https://cdn.geode-sdk.org/mods/" + id + "/logo.png";
  try {
    await image.decode();
  } catch {
    image.src = "https://api.geode-sdk.org/v1/mods/" + id + "/logo";
    await image.decode();
  }

  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = extent;
  const context = canvas.getContext("2d");
  const scale = extent / Math.max(image.naturalWidth, image.naturalHeight);
  const width = image.naturalWidth * scale;
  const height = image.naturalHeight * scale;
  context.imageSmoothingQuality = "high";
  context.drawImage(image, (extent - width) / 2, (extent - height) / 2, width, height);
  return canvas;
}

function cached(id) {
  const item = thumbnails.get(id);
  thumbnails.delete(id);
  const pending = item ?? thumbnail(id).catch(() => {
    setTimeout(() => {
      if (thumbnails.get(id) === pending) thumbnails.delete(id);
    }, 60000);
    return null;
  });
  thumbnails.set(id, pending);
  if (thumbnails.size > limit) thumbnails.delete(thumbnails.keys().next().value);
  return pending;
}

/*//////////////////////////////////////////////////////////////////////*/

export function watchicons(list) {
  return new IntersectionObserver((entries, observer) => {
    for (const {target, isIntersecting} of entries) {
      if (!isIntersecting || !target.isConnected) continue;
      observer.unobserve(target);
      cached(target.dataset.mod).then(icon => {
        if (!target.isConnected) return;
        if (icon) target.getContext("2d").drawImage(icon, 0, 0);
        else target.classList.add("missing");
      });
    }
  }, {root: list, rootMargin: "40px 0px"});
}
