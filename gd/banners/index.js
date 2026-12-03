const gallery = document.querySelector(".gallery");
const status = document.querySelector(".gallery-status");
const observer = new IntersectionObserver(entries => {
  for (const {target, isIntersecting} of entries) {
    if (isIntersecting && !document.hidden) {
      target.src ||= target.dataset.src;
      target.play().catch(() => {});
    } else {
      target.pause();
    }
  }
});

document.addEventListener("visibilitychange", () => {
  for (const video of gallery.querySelectorAll("video")) {
    if (document.hidden) video.pause();
    else {
      observer.unobserve(video);
      observer.observe(video);
    }
  }
});

/*//////////////////////////////////////////////////////////////////////*/

function gold(text) {
  const label = document.createElement("gold");
  label.className = "gdgold";
  setgoldtext(label, text);
  return label;
}

function link(url, text) {
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.target = "_blank";
  anchor.rel = "noopener";
  anchor.textContent = text;
  return anchor;
}

function card(level) {
  const article = document.createElement("article");
  article.className = "banner";
  const base = "files/" + (level.folder || level.slug) + "/" + (level.prefix || "");
  const video = document.createElement("video");
  video.className = "banner-preview";
  video.muted = true;
  video.loop = true;
  video.playsInline = true;
  video.preload = "none";
  video.poster = base + "preview.webp";
  video.dataset.src = base + "preview.mp4";
  video.setAttribute("aria-hidden", "true");
  const title = document.createElement("h2");
  const levellink = link("https://gdbrowser.com/" + level.id, "");
  levellink.className = "levellink gdpress";
  title.append(levellink);
  const caption = level.cut ? level.name + " (" + level.cut + ")" : level.name;
  for (const part of caption.split(/(\([^()]*\))/).filter(Boolean)) {
    const name = document.createElement("pusab");
    if (part.startsWith("(")) name.className = "qualifier";
    if (levellink.childElementCount) levellink.append(" ");
    name.textContent = part.trim();
    levellink.append(name);
  }
  article.append(video, title);
  if (level.creator) {
    const url = level.account ? "u/" + level.account : "search/" + level.player + "?user";
    const creator = link("https://gdbrowser.com/" + url, "");
    creator.className = "creator gdpress";
    creator.append(gold("by " + level.creator));
    article.append(creator);
  }
  const buttons = document.createElement("div");
  buttons.className = "downloads";
  for (const [column,fps] of [24,20,15].entries()) {
    for (const small of [false,true]) {
      const key = String(fps) + (small ? "small" : "");
      if (!level.files.includes(key)) continue;
      const button = link(base + key + ".gif", "");
      button.className = small ? "gdbutton half" : "gdbutton";
      button.title = level.name + " (" + fps + " fps, " + (small ? "340 × 120" : "680 × 240") + ")";
      button.style.gridColumn = column + 1;
      button.style.gridRow = small ? 2 : 1;
      button.append(gold(small ? "1/2" : fps + " fps"));
      buttons.append(button);
    }
  }
  article.append(buttons);
  const footer = document.createElement("footer");
  if (level.submitter) footer.append(link("https://x.com/" + level.submitter, "submitter"));
  if (level.macro) footer.append(link("files/" + (level.folder || level.slug) + "/macro.gdr2", "macro used"));
  if (footer.children.length) article.append(footer);
  observer.observe(video);
  return article;
}

try {
  const response = await fetch("banners.json");
  if (!response.ok) throw new Error(String(response.status));
  const levels = await response.json();
  const available = levels.filter(level => level.files.length);
  available.sort((a,b) => b.files.length - a.files.length || b.downloads - a.downloads);
  gallery.append(...available.map(card));
  if (!gallery.querySelector(".banner")) status.textContent = "no banners available yet";
} catch {
  status.textContent = "couldn't load banners";
}

