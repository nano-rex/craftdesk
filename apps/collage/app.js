(() => {
  const $ = id => document.getElementById(id);
  const MAX_SIDE = 16000, MAX_AREA = 120e6;
  let items = [];          // {img, name, url, w, h}
  let order = [];          // cell index -> item index (or -1), may be user-swapped
  let manual = null;       // manual cell overrides after swaps
  const preview = $("preview"), wrap = $("wrap");

  const val = id => Number($(id).value);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  function settings() {
    return {
      cols: clamp(Math.round(val("cols")) || 1, 1, 50), rows: clamp(Math.round(val("rows")) || 1, 1, 50),
      gap: val("gap"), pad: val("pad"), rad: val("rad"),
      mode: $("sizeMode").value, fit: $("fit").value, fill: $("fill").value,
      fx: val("fx") / 100, fy: val("fy") / 100,
      bg: $("bg").value, transparent: $("transparent").checked,
    };
  }

  function cellSize(s) {
    const gaps = { w: (s.cols - 1) * s.gap + 2 * s.pad, h: (s.rows - 1) * s.gap + 2 * s.pad };
    if (s.mode === "total") {
      return { cw: Math.max(1, (val("totW") - gaps.w) / s.cols), ch: Math.max(1, (val("totH") - gaps.h) / s.rows), gaps };
    }
    if (s.mode === "image" && items.length) {
      const m = $("imgSize").value;
      let w, h;
      if (m === "first") ({ w, h } = items[0]);
      else if (m === "average") { w = items.reduce((a, i) => a + i.w, 0) / items.length; h = items.reduce((a, i) => a + i.h, 0) / items.length; }
      else { const big = m === "largest"; ({ w, h } = items.reduce((b, i) => ((i.w * i.h > b.w * b.h) === big && i.w * i.h !== b.w * b.h ? i : b))); }
      return { cw: Math.round(w), ch: Math.round(h), gaps };
    }
    return { cw: val("cellW") || 400, ch: val("cellH") || 400, gaps };
  }

  function layout() {
    const s = settings(), { cw, ch, gaps } = cellSize(s);
    let W = Math.round(cw * s.cols + gaps.w), H = Math.round(ch * s.rows + gaps.h);
    let k = 1;
    if (W > MAX_SIDE || H > MAX_SIDE) k = Math.min(MAX_SIDE / W, MAX_SIDE / H);
    if (W * H * k * k > MAX_AREA) k = Math.min(k, Math.sqrt(MAX_AREA / (W * H)));
    return { s, cw, ch, W, H, k };
  }

  function assignCells(s) {
    const n = s.cols * s.rows;
    if (!manual || manual.length !== n) manual = null;
    const base = [];
    for (let i = 0; i < n; i++) base.push(!items.length ? -1 : i < items.length ? i : s.fill === "repeat" ? i % items.length : -1);
    order = manual || base;
  }

  function roundRect(c, x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    c.beginPath();
    if (r <= 0) { c.rect(x, y, w, h); return; }
    c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r);
    c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath();
  }

  // Draw the whole collage on `canvas` at scale `sc` (relative to the nominal size).
  function draw(canvas, L, sc) {
    const { s, cw, ch } = L;
    const W = Math.max(1, Math.round(L.W * sc)), H = Math.max(1, Math.round(L.H * sc));
    canvas.width = W; canvas.height = H;
    const c = canvas.getContext("2d");
    c.imageSmoothingQuality = "high";
    if (!s.transparent) { c.fillStyle = s.bg; c.fillRect(0, 0, W, H); }
    for (let r = 0; r < s.rows; r++) for (let q = 0; q < s.cols; q++) {
      const idx = order[r * s.cols + q];
      const x = (s.pad + q * (cw + s.gap)) * sc, y = (s.pad + r * (ch + s.gap)) * sc, w = cw * sc, h = ch * sc;
      if (idx < 0 || !items[idx]) { c.fillStyle = "rgba(128,128,128,.12)"; roundRect(c, x, y, w, h, s.rad * sc); c.fill(); continue; }
      const it = items[idx];
      c.save(); roundRect(c, x, y, w, h, s.rad * sc); c.clip();
      if (s.fit === "stretch") c.drawImage(it.img, x, y, w, h);
      else {
        const k = s.fit === "cover" ? Math.max(w / it.w, h / it.h) : Math.min(w / it.w, h / it.h);
        const dw = it.w * k, dh = it.h * k;
        c.drawImage(it.img, x + (w - dw) * s.fx, y + (h - dh) * s.fy, dw, dh);
      }
      c.restore();
    }
  }

  function render() {
    const L = layout(), { s } = L;
    assignCells(s);
    const maxW = Math.max(200, wrap.clientWidth - 40), maxH = Math.max(200, wrap.clientHeight - 40);
    const sc = Math.min(maxW / L.W, maxH / L.H, 1);
    draw(preview, L, sc);
    preview.dataset.sc = sc;
    const outW = Math.round(L.W * L.k), outH = Math.round(L.H * L.k);
    $("cellInfo").textContent = `${s.cols} × ${s.rows} = ${s.cols * s.rows} images`
      + (items.length > s.cols * s.rows ? ` (${items.length - s.cols * s.rows} extra image(s) not used)` : "");
    $("sizeInfo").textContent = `Output ${outW} × ${outH} px` + (L.k < 1 ? ` (reduced from ${L.W} × ${L.H} to fit browser limits)` : "") + ` · cells ${Math.round(L.cw * L.k)} × ${Math.round(L.ch * L.k)}`;
    $("status").textContent = items.length ? `${items.length} image(s) loaded` : "Add some images to begin.";
    $("imgCount").textContent = items.length;
    $("download").disabled = !items.length;
    for (const [o, i, f] of [["gapOut", "gap", v => v + " px"], ["padOut", "pad", v => v + " px"], ["radOut", "rad", v => v + " px"],
      ["fxOut", "fx", v => v + "%"], ["fyOut", "fy", v => v + "%"], ["qOut", "quality", v => v + "%"]]) $(o).textContent = f($(i).value);
    $("optCell").hidden = s.mode !== "cell"; $("optImage").hidden = s.mode !== "image"; $("optTotal").hidden = s.mode !== "total";
    $("optFocus").hidden = s.fit === "stretch";
    $("quality").disabled = $("format").value === "png";
  }

  function renderThumbs() {
    const t = $("thumbs"); t.textContent = "";
    items.forEach((it, i) => {
      const d = document.createElement("div"); d.style.backgroundImage = `url(${it.url})`; d.title = it.name;
      const b = document.createElement("button"); b.textContent = "×"; b.title = "Remove";
      b.onclick = () => { URL.revokeObjectURL(it.url); items.splice(i, 1); manual = null; renderThumbs(); render(); };
      d.appendChild(b); t.appendChild(d);
    });
  }

  function addFiles(list) {
    const files = [...list].filter(f => f.type.startsWith("image/"));
    Promise.all(files.map(f => new Promise(res => {
      const url = URL.createObjectURL(f), img = new Image();
      img.onload = () => res({ img, name: f.name, url, w: img.naturalWidth, h: img.naturalHeight });
      img.onerror = () => { URL.revokeObjectURL(url); res(null); };
      img.src = url;
    }))).then(r => {
      items.push(...r.filter(Boolean).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })));
      manual = null; renderThumbs(); render();
    });
  }

  // controls
  document.querySelectorAll("input,select").forEach(el => { if (el.id !== "files") el.addEventListener("input", () => { if (["cols", "rows", "fill"].includes(el.id)) manual = null; render(); }); });
  $("files").onchange = e => { addFiles(e.target.files); e.target.value = ""; };
  $("clear").onclick = () => { items.forEach(i => URL.revokeObjectURL(i.url)); items = []; manual = null; renderThumbs(); render(); };
  $("shuffle").onclick = () => {
    const s = settings(); assignCells(s);
    const a = order.slice();
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    manual = a; render();
  };
  const drop = $("drop");
  ["dragenter", "dragover"].forEach(ev => document.addEventListener(ev, e => { e.preventDefault(); drop.classList.add("over"); }));
  ["dragleave", "drop"].forEach(ev => document.addEventListener(ev, e => { e.preventDefault(); if (ev === "drop" || !e.relatedTarget) drop.classList.remove("over"); }));
  document.addEventListener("drop", e => { if (e.dataTransfer && e.dataTransfer.files.length) addFiles(e.dataTransfer.files); });
  window.addEventListener("resize", render);

  // drag a cell onto another to swap
  let from = -1;
  function cellAt(e) {
    const L = layout(), sc = Number(preview.dataset.sc) || 1, r = preview.getBoundingClientRect();
    const px = (e.clientX - r.left) * (preview.width / r.width) / sc, py = (e.clientY - r.top) * (preview.height / r.height) / sc;
    const q = Math.floor((px - L.s.pad + L.s.gap / 2) / (L.cw + L.s.gap)), row = Math.floor((py - L.s.pad + L.s.gap / 2) / (L.ch + L.s.gap));
    return q < 0 || row < 0 || q >= L.s.cols || row >= L.s.rows ? -1 : row * L.s.cols + q;
  }
  preview.addEventListener("pointerdown", e => { from = cellAt(e); });
  window.addEventListener("pointerup", e => {
    if (from < 0) return;
    const to = e.target === preview ? cellAt(e) : -1;
    if (to >= 0 && to !== from) { manual = order.slice(); [manual[from], manual[to]] = [manual[to], manual[from]]; render(); }
    from = -1;
  });

  $("download").onclick = () => {
    const L = layout(); assignCells(L.s);
    const c = document.createElement("canvas");
    const fmt = $("format").value;
    if (fmt === "jpeg" && L.s.transparent) { /* JPEG has no alpha: paint background */ L.s = { ...L.s, transparent: false }; }
    draw(c, L, L.k);
    c.toBlob(b => {
      if (!b) { alert("The browser could not create an image this large. Try a smaller size."); return; }
      const a = document.createElement("a"); a.href = URL.createObjectURL(b);
      a.download = `collage-${L.s.cols}x${L.s.rows}.${fmt === "jpeg" ? "jpg" : fmt}`; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    }, "image/" + fmt, val("quality") / 100);
  };

  render();
})();
