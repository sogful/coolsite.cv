const gallery = document.querySelector(".gallery");
const cards = [...gallery.querySelectorAll(".banner")];
const media = location.hostname === "coolsite.cv" || location.hostname === "www.coolsite.cv"
  ? "https://media.githubusercontent.com/media/sogful/coolsite.cv/refs/heads/main/gd/banners/files/"
  : "files/";
const preset = new URLSearchParams({
  width: 680, height: 240, limit: 9.9, fps: 24, adaptive: 1, autolimit: 1, loop: 1,
});
document.querySelector(".generate").href = "/tools/gif/?" + preset;

for (const card of cards) {
  const {level,account,player,folder,prefix = ""} = card.dataset;
  const directory = media + folder + "/";
  const asset = directory + prefix;
  const video = card.querySelector(".banner-preview");
  video.poster = asset + "preview.webp";
  video.dataset.src = asset + "preview.mp4";

  card.querySelector(".levellink").href = "https://gdbrowser.com/" + level;
  const creator = card.querySelector(".creator");
  if (creator) creator.href = "https://gdbrowser.com/" + (account ? "u/" + account : "search/" + player + "?user");
  const macro = card.querySelector(".macrolink");
  if (macro) macro.href = directory + "macro." + (macro.dataset.format || "gdr2");

  for (const button of card.querySelectorAll(".downloads .gdbutton")) {
    const [rate,size] = button.querySelectorAll("gold");
    const fps = parseInt(rate.textContent,10);
    const small = size.textContent.trim() === "120p";
    button.href = asset + fps + (small ? "small" : "") + ".gif";
  }
}

/*//////////////////////////////////////////////////////////////////////*/

const ranked = cards.map(card => ({
  card,
  variations: card.querySelectorAll(".downloads .gdbutton").length,
  downloads: Number(card.dataset.downloads) || 0,
})).sort((a,b) => b.variations - a.variations || b.downloads - a.downloads);

if (ranked.some(({card},i) => card !== cards[i])) {
  gallery.append(...ranked.map(({card}) => card));
}

/*//////////////////////////////////////////////////////////////////////*/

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

const previews = gallery.querySelectorAll(".banner-preview");
for (const video of previews) observer.observe(video);

document.addEventListener("visibilitychange", () => {
  for (const video of previews) {
    if (document.hidden) video.pause();
    else {
      observer.unobserve(video);
      observer.observe(video);
    }
  }
});
