function setgoldtext(label, content) {
  label.dataset.text = content;
  const face = document.createElement("span");
  face.className = "gdgoldface";
  for (const text of content.match(/[\p{Ll} ]+|[^\p{Ll} ]+/gu) || []) {
    const run = document.createElement("span");
    run.className = /^[\p{Ll} ]/u.test(text) ? "gdgoldrun gdgoldsmall" : "gdgoldrun";
    run.textContent = text;
    face.append(run);
  }
  const outline = face.cloneNode(false);
  outline.className = "gdgoldoutline";
  outline.setAttribute("aria-hidden", "true");
  for (const run of face.children) {
    const copy = run.cloneNode(false);
    copy.dataset.text = run.textContent;
    outline.append(copy);
  }
  label.replaceChildren(outline, face);
}

/*//////////////////////////////////////////////////////////////////////*/

(() => {
  document.querySelectorAll("gold").forEach(label => label.classList.add("gdgold"));
  document.querySelectorAll("oxygene").forEach(label => label.classList.add("gdlogo"));

  for (const label of document.querySelectorAll(".gdgold")) setgoldtext(label, label.textContent);

  /*//////////////////////////////////////////////////////////////////////*/

  const logos = document.querySelectorAll(".gdlogo");
  for (const label of logos) {
    const face = document.createElement("span");
    face.className = "gdlogoface";
    face.append(...label.childNodes);
    label.append(face);
    label.dataset.text = label.textContent;
  }
})();

/*//////////////////////////////////////////////////////////////////////*/

(() => {
  const selector = "pusab, .gdpusab, .gdgold";
  const known = new WeakMap();
  const em = 96;
  const pad = 12;

  function render(label) {
    const text = label.textContent.trim();
    const css = getComputedStyle(label);
    const size = parseFloat(css.fontSize);
    const gold = label.matches(".gdgold");
    if (!text || !size || !label.clientWidth || !label.clientHeight) {
      label.querySelector(".gdink")?.remove();
      label.classList.remove("gdprinted");
      return;
    }
    if (gold && !label.querySelector(".gdgoldface")) setgoldtext(label,text);
    if (!gold && Array.from(label.children).some(child => !child.matches(".gdink"))) {
      label.querySelector(".gdink")?.remove();
      label.classList.remove("gdprinted");
      return;
    }
    const key = [text, size, label.clientWidth, label.clientHeight, devicePixelRatio, css.color, css.textAlign, css.direction].join("|");
    if (known.get(label) === key && label.querySelector(".gdink")) return;
    const ink = label.querySelector(".gdink") || document.createElement("canvas");
    const ctx = ink.getContext("2d");
    ctx.font = em + "px pusab";
    const width = ctx.measureText(text).width;
    if (width * size / em > label.clientWidth + Math.max(2, size * .12) || width > 4000) {
      ink.remove();
      label.classList.remove("gdprinted");
      return;
    }
    known.set(label, key);
    ink.width = Math.ceil(width + 2 * pad);
    ink.height = em + 2 * pad;
    ctx.font = em + "px pusab";
    const metrics = ctx.measureText(text);
    const baseline = pad + (em + metrics.fontBoundingBoxAscent - metrics.fontBoundingBoxDescent) / 2 - 1;
    ctx.lineJoin = "round";
    ctx.lineWidth = em * (gold ? .072 : .043);
    ctx.strokeStyle = "#000";
    ctx.shadowColor = gold ? "#0005" : "#0008";
    ctx.shadowOffsetX = em * .025;
    ctx.shadowOffsetY = em * .04;
    ctx.strokeText(text, pad, baseline);
    ctx.shadowColor = "transparent";
    if (gold) {
      let x = pad;
      for (const run of label.querySelectorAll(".gdgoldface .gdgoldrun")) {
        const chars = run.textContent;
        const m = ctx.measureText(chars);
        const small = run.classList.contains("gdgoldsmall");
        const top = baseline - em * (small ? .59 : .69);
        const gradient = ctx.createLinearGradient(0,top,0,top + em * (small ? .50 : .607));
        gradient.addColorStop(0,"#ffae00");
        gradient.addColorStop(.36,small ? "#ffc933" : "#ffc228");
        gradient.addColorStop(.71,"#ffdc4b");
        gradient.addColorStop(1,"#ffe659");
        ctx.fillStyle = gradient;
        ctx.fillText(chars,x,baseline);
        x += m.width;
      }
    } else {
      ctx.fillStyle = css.color;
      ctx.fillText(text,pad,baseline);
      ctx.strokeText(text,pad,baseline);
    }
    ink.className = "gdink";
    ink.setAttribute("aria-hidden","true");
    const align = css.textAlign;
    const right = align === "right" || (align === "start" && css.direction === "rtl") || (align === "end" && css.direction === "ltr");
    const offset = width * size / em / 2;
    ink.style.left = align === "center" ? "50%" : right ? "calc(100% - " + offset + "px)" : offset + "px";
    ink.style.width = ink.width / em + "em";
    ink.style.height = ink.height / em + "em";
    const ratio = size * devicePixelRatio / em;
    if (ratio < 1) {
      const sample = document.createElement("canvas");
      sample.width = Math.max(1, Math.round(ink.width * ratio));
      sample.height = Math.max(1, Math.round(ink.height * ratio));
      const filtered = sample.getContext("2d");
      filtered.imageSmoothingQuality = "high";
      filtered.drawImage(ink,0,0,sample.width,sample.height);
      ink.width = sample.width;
      ink.height = sample.height;
      ctx.drawImage(sample,0,0);
    }
    if (!ink.parentElement) label.append(ink);
    label.classList.add("gdprinted");
  }

  const sizes = new ResizeObserver(entries => {
    for (const entry of entries) render(entry.target);
  });
  function watch(node) {
    if (node.nodeType !== Node.ELEMENT_NODE || node.matches(".gdink")) return;
    if (node.matches(selector)) {
      sizes.observe(node);
      render(node);
    }
    for (const label of node.querySelectorAll(selector)) {
      sizes.observe(label);
      render(label);
    }
  }
  document.fonts.load(em + "px pusab").then(fonts => {
    if (!fonts.length) return;
    watch(document.body);
    new MutationObserver(changes => {
      const labels = new Set();
      for (const change of changes) {
        const parent = change.target.nodeType === Node.ELEMENT_NODE ? change.target : change.target.parentElement;
        const label = parent?.closest(selector);
        if (label) labels.add(label);
        for (const node of change.addedNodes) watch(node);
      }
      for (const label of labels) render(label);
    }).observe(document.body,{subtree:true,childList:true,characterData:true});
  });
})();
