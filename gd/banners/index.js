const gallery = document.querySelector(".gallery");
const cards = [...gallery.querySelectorAll(".banner")];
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
