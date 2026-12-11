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
      layout: $("layout").value, hr: clamp(Math.round(val("hr")) || 1, 1, 20), hc: clamp(Math.round(val("hc")) || 1, 1, 20), fs: Math.round(val("fs")) || 2, fpos: $("fpos").value,
      lbl: { src: $("lblSrc").value, pos: $("lblPos").value, font: $("lblFont").value, custom: $("lblCustom").value.trim().replace(/["\\]/g, ""), size: clamp(val("lblSize"), 6, 400),
        align: $("lblAlign").value, bold: $("lblBold").value, italic: $("lblItalic").checked, upper: $("lblUpper").checked, color: $("lblColor").value,
        bg: $("lblBg").value, bgOp: val("lblBgOp") / 100, lines: clamp(Math.round(val("lblLines")) || 1, 1, 6), pad: val("lblPad"), text: $("lblText").value.split("\n") },
      bg: $("bg").value, transparent: $("transparent").checked,
    };
  }

  // A cell is a rectangle given in units: pixel x = pad + x*cw + gx*gap, y = pad + y*ch + yw*cw + gy*gap,
  // w = w*cw + gw*gap, h = h*ch + hw*cw + gh*gap. Grid cells use whole units; justified/masonry use fractions.
  const gc = (c, r, sc, sr) => ({ x: c, gx: c, w: sc, gw: sc - 1, y: r, yw: 0, gy: r, h: sr, hw: 0, gh: sr - 1 });
  const baseIdx = (i, s) => !items.length ? -1 : i < items.length ? i : s.fill === "repeat" ? i % items.length : -1;
  const aspect = (i, s) => { const it = items[baseIdx(i, s)]; return it ? it.w / it.h : 1; };

  function geom(s) {
    const { cols, rows, hr, hc } = s, cells = [], L = s.layout;
    const block = (c0, r0, nc, nr) => { for (let r = 0; r < nr; r++) for (let c = 0; c < nc; c++) cells.push(gc(c0 + c, r0 + r, 1, 1)); };
    if (L === "heroTop") { cells.push(gc(0, 0, cols, hr)); block(0, hr, cols, rows); }
    else if (L === "heroBottom") { block(0, 0, cols, rows); cells.push(gc(0, rows, cols, hr)); }
    else if (L === "heroBoth") { cells.push(gc(0, 0, cols, hr)); block(0, hr, cols, rows); cells.push(gc(0, hr + rows, cols, hr)); }
    else if (L === "twoTop") {
      const a = Math.ceil(cols / 2); cells.push(gc(0, 0, a, hr)); if (cols - a > 0) cells.push(gc(a, 0, cols - a, hr)); block(0, hr, cols, rows);
    }
    else if (L === "heroLeft") { cells.push(gc(0, 0, hc, rows)); block(hc, 0, cols, rows); }
    else if (L === "heroRight") { block(0, 0, cols, rows); cells.push(gc(cols, 0, hc, rows)); }
    else if (L === "feature") {
      const f = clamp(s.fs, 1, Math.min(cols, rows)), pos = s.fpos;
      const c0 = pos === "center" ? Math.floor((cols - f) / 2) : pos.endsWith("r") ? cols - f : 0;
      const r0 = pos.startsWith("b") ? rows - f : pos === "center" ? Math.floor((rows - f) / 2) : 0;
      cells.push(gc(c0, r0, f, f));
      for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) if (!(c >= c0 && c < c0 + f && r >= r0 && r < r0 + f)) cells.push(gc(c, r, 1, 1));
    }
    else if (L === "justified") {   // every row is as wide as the collage; widths follow aspect ratios
      for (let r = 0; r < rows; r++) {
        const as = []; for (let c = 0; c < cols; c++) as.push(aspect(r * cols + c, s));
        const sum = as.reduce((p, q) => p + q, 0); let acc = 0;
        as.forEach((a, c) => { const cell = gc(c, r, 1, 1); cell.x = acc / sum * cols; cell.w = a / sum * cols; cell.gw = 0; acc += a; cells.push(cell); });
      }
    }
    else if (L === "masonry") {     // columns of equal width; each image keeps its own aspect ratio
      const hs = new Array(cols).fill(0), ns = new Array(cols).fill(0);
      for (let i = 0; i < cols * rows; i++) {
        const c = hs.indexOf(Math.min(...hs)), hw = 1 / aspect(i, s);
        cells.push({ x: c, gx: c, w: 1, gw: 0, y: 0, yw: hs[c], gy: ns[c], h: 0, hw, gh: 0 });
        hs[c] += hw; ns[c]++;
      }
    }
    else block(0, 0, cols, rows);
    return { cells };
  }

  const rectOf = (k, s, cw, ch) => ({
    x: s.pad + k.x * cw + k.gx * s.gap, y: s.pad + k.y * ch + k.yw * cw + k.gy * s.gap,
    w: k.w * cw + k.gw * s.gap, h: k.h * ch + k.hw * cw + k.gh * s.gap,
  });
  function extent(g, s, cw, ch) {
    let W = 0, H = 0;
    for (const k of g.cells) { const r = rectOf(k, s, cw, ch); W = Math.max(W, r.x + r.w); H = Math.max(H, r.y + r.h); }
    return { W: W + s.pad, H: H + s.pad };
  }

  function cellSize(s, g) {
    if (s.mode === "total") {
      // Extents are linear in cw/ch, so measure the coefficients at a reference size and solve.
      const e0 = extent(g, s, 0, 0), e1 = extent(g, s, 100, 0), e2 = extent(g, s, 0, 100), e3 = extent(g, s, 100, 100);
      const kw = (e1.W - e0.W) / 100, kh = (e2.H - e0.H) / 100, kcw = (e1.H - e0.H) / 100;
      const cw = Math.max(1, (val("totW") - e0.W) / (kw || 1));
      const ch = kh > 0 ? Math.max(1, (val("totH") - e0.H - kcw * cw) / kh) : cw;
      void e3; return { cw, ch };
    }
    if (s.mode === "image" && items.length) {
      const m = $("imgSize").value;
      let w, h;
      if (m === "first") ({ w, h } = items[0]);
      else if (m === "average") { w = items.reduce((a, i) => a + i.w, 0) / items.length; h = items.reduce((a, i) => a + i.h, 0) / items.length; }
      else { const big = m === "largest"; ({ w, h } = items.reduce((b, i) => ((i.w * i.h > b.w * b.h) === big && i.w * i.h !== b.w * b.h ? i : b))); }
      return { cw: Math.round(w), ch: Math.round(h) };
    }
    return { cw: val("cellW") || 400, ch: val("cellH") || 400 };
  }

  function layout() {
    const s = settings(), g = geom(s), { cw, ch } = cellSize(s, g), e = extent(g, s, cw, ch);
    const W = Math.max(1, Math.round(e.W)), H = Math.max(1, Math.round(e.H));
    let k = 1;
    if (W > MAX_SIDE || H > MAX_SIDE) k = Math.min(MAX_SIDE / W, MAX_SIDE / H);
    if (W * H * k * k > MAX_AREA) k = Math.min(k, Math.sqrt(MAX_AREA / (W * H)));
    return { s, g, cw, ch, W, H, k };
  }

  function assignCells(s, g = geom(s)) {
    const n = g.cells.length;
    if (!manual || manual.length !== n) manual = null;
    const base = [];
    for (let i = 0; i < n; i++) base.push(baseIdx(i, s));
    order = manual || base;
  }

  function roundRect(c, x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    c.beginPath();
    if (r <= 0) { c.rect(x, y, w, h); return; }
    c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r);
    c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath();
  }

  // ---- labels ----
  const FONTS = { sans: 'system-ui, "Segoe UI", Arial, sans-serif', serif: 'Georgia, "Times New Roman", serif', mono: '"Courier New", ui-monospace, monospace',
    rounded: '"Trebuchet MS", "Comic Sans MS", sans-serif', script: '"Brush Script MT", "Segoe Script", cursive', impact: 'Impact, "Arial Black", sans-serif' };
  const fontStr = (lb, bold, size) => `${lb.italic ? "italic " : ""}${bold ? 700 : 400} ${size}px ${lb.custom ? `"${lb.custom}", ` : ""}${FONTS[lb.font]}`;

  function labelFor(n, it, lb) {
    if (lb.src === "file") return it.name.replace(/\.[^.]+$/, "");
    if (lb.src === "number") return String(n + 1);
    return lb.text[n] || "";
  }

  // Split a label into words, each flagged bold or not, according to the "bold" setting.
  function labelWords(text, lb) {
    const words = [];
    if (lb.bold === "marked") {
      let on = false;
      text.split("**").forEach((part, i) => { if (i) on = !on; part.split(/\s+/).filter(Boolean).forEach(w => words.push({ t: w, b: on })); });
    } else {
      text.split(/\s+/).filter(Boolean).forEach(w => words.push({ t: w, b: lb.bold === "all" }));
      if (lb.bold === "first" && words.length) words[0].b = true;
      if (lb.bold === "last" && words.length) words[words.length - 1].b = true;
    }
    if (lb.upper) words.forEach(w => { w.t = w.t.toUpperCase(); });
    return words;
  }

  function wrapLabel(c, text, lb, size, maxW, maxLines) {
    const words = labelWords(text, lb), lines = [];
    let cur = { runs: [], w: 0 };
    const measure = (str, bold) => { c.font = fontStr(lb, bold, size); return c.measureText(str).width; };
    for (const wd of words) {
      const ww = measure(wd.t, wd.b), sp = cur.runs.length ? measure(" ", wd.b) : 0;
      if (cur.runs.length && cur.w + sp + ww > maxW) { lines.push(cur); cur = { runs: [], w: 0 }; }
      const lead = cur.runs.length ? measure(" ", wd.b) : 0;
      cur.runs.push({ t: (lead ? " " : "") + wd.t, b: wd.b, w: lead + ww }); cur.w += lead + ww;
    }
    if (cur.runs.length) lines.push(cur);
    if (lines.length > maxLines) {          // too long: keep the allowed lines and end with an ellipsis
      lines.length = maxLines;
      const last = lines[lines.length - 1], r = last.runs[last.runs.length - 1];
      let tx = r.t; while (tx.length > 1 && last.w - r.w + measure(tx + "…", r.b) > maxW) tx = tx.slice(0, -1);
      last.w += measure(tx + "…", r.b) - r.w; r.t = tx + "…"; r.w = measure(r.t, r.b);
    }
    return lines;
  }

  function drawLines(c, lines, lb, x, w, y, lh, size) {
    c.fillStyle = lb.color; c.textBaseline = "middle"; c.textAlign = "left";
    lines.forEach((ln, i) => {
      let px = lb.align === "center" ? x + (w - ln.w) / 2 : lb.align === "right" ? x + w - ln.w : x;
      for (const r of ln.runs) { c.font = fontStr(lb, r.b, size); c.fillText(r.t, px, y + lh * i + lh / 2); px += r.w; }
    });
  }

  // Draw the whole collage on `canvas` at scale `sc` (relative to the nominal size).
  function draw(canvas, L, sc) {
    const { s, cw, ch } = L;
    const W = Math.max(1, Math.round(L.W * sc)), H = Math.max(1, Math.round(L.H * sc));
    canvas.width = W; canvas.height = H;
    const c = canvas.getContext("2d");
    c.imageSmoothingQuality = "high";
    if (!s.transparent) { c.fillStyle = s.bg; c.fillRect(0, 0, W, H); }
    L.g.cells.forEach((cell, n) => {
      const idx = order[n];
      const R = rectOf(cell, s, cw, ch), x = R.x * sc, y = R.y * sc, w = R.w * sc, h = R.h * sc;
      if (idx < 0 || !items[idx]) { c.fillStyle = "rgba(128,128,128,.12)"; roundRect(c, x, y, w, h, s.rad * sc); c.fill(); return; }
      const it = items[idx], lb = s.lbl;
      const text = lb.src === "none" ? null : labelFor(n, it, lb);
      const size = lb.size * sc, pad = lb.pad * sc, lh = size * 1.25, outside = lb.pos === "above" || lb.pos === "below";
      const lines = text === null ? [] : wrapLabel(c, text, lb, size, w - 2 * pad, outside ? lb.lines : 4);
      const band = outside && text !== null ? Math.min(lb.lines * lh + 2 * pad, h * 0.6) : 0;
      const iy = y + (lb.pos === "above" ? band : 0), ih = h - band;
      c.save(); roundRect(c, x, y, w, h, s.rad * sc); c.clip();
      c.save(); c.beginPath(); c.rect(x, iy, w, ih); c.clip();
      if (s.fit === "stretch") c.drawImage(it.img, x, iy, w, ih);
      else {
        const k = s.fit === "cover" ? Math.max(w / it.w, ih / it.h) : Math.min(w / it.w, ih / it.h);
        const dw = it.w * k, dh = it.h * k;
        c.drawImage(it.img, x + (w - dw) * s.fx, iy + (ih - dh) * s.fy, dw, dh);
      }
      c.restore();
      if (text !== null && (lines.length || outside)) {
        const blockH = lines.length * lh, boxH = outside ? band : blockH + 2 * pad;
        const by = lb.pos === "above" ? y : lb.pos === "below" ? y + h - band : lb.pos === "top" ? y : lb.pos === "bottom" ? y + h - boxH : y + (h - boxH) / 2;
        if (lb.bgOp > 0) { c.globalAlpha = lb.bgOp; c.fillStyle = lb.bg; c.fillRect(x, by, w, boxH); c.globalAlpha = 1; }
        drawLines(c, lines, lb, x + pad, w - 2 * pad, by + (boxH - blockH) / 2, lh, size);
      }
      c.restore();
    });
  }

  function render() {
    const L = layout(), { s } = L;
    assignCells(s, L.g);
    const maxW = Math.max(200, wrap.clientWidth - 40), maxH = Math.max(200, wrap.clientHeight - 40);
    const sc = Math.min(maxW / L.W, maxH / L.H, 1);
    draw(preview, L, sc);
    preview.dataset.sc = sc;
    const outW = Math.round(L.W * L.k), outH = Math.round(L.H * L.k);
    const n = L.g.cells.length;
    $("cellInfo").textContent = `${n} images (${L.W} × ${L.H} px nominal)` + (items.length > n ? ` · ${items.length - n} extra image(s) not used` : "");
    $("optHr").hidden = !["heroTop", "heroBottom", "heroBoth", "twoTop"].includes(s.layout);
    $("optHc").hidden = !["heroLeft", "heroRight"].includes(s.layout);
    $("optFs").hidden = $("optFp").hidden = s.layout !== "feature";
    $("layoutNote").hidden = !["justified", "masonry"].includes(s.layout);
    $("sizeInfo").textContent = `Output ${outW} × ${outH} px` + (L.k < 1 ? ` (reduced from ${L.W} × ${L.H} to fit browser limits)` : "") + ` · cells ${Math.round(L.cw * L.k)} × ${Math.round(L.ch * L.k)}`;
    $("status").textContent = items.length ? `${items.length} image(s) loaded` : "Add some images to begin.";
    $("imgCount").textContent = items.length;
    $("download").disabled = !items.length;
    for (const [o, i, f] of [["gapOut", "gap", v => v + " px"], ["padOut", "pad", v => v + " px"], ["radOut", "rad", v => v + " px"],
      ["fxOut", "fx", v => v + "%"], ["fyOut", "fy", v => v + "%"], ["qOut", "quality", v => v + "%"]]) $(o).textContent = f($(i).value);
    $("optCell").hidden = s.mode !== "cell"; $("optImage").hidden = s.mode !== "image"; $("optTotal").hidden = s.mode !== "total";
    $("optFocus").hidden = s.fit === "stretch";
    $("lblOpts").hidden = s.lbl.src === "none"; $("lblTextWrap").hidden = s.lbl.src !== "custom";
    $("lblBandLines").hidden = !["above", "below"].includes(s.lbl.pos);
    $("lblSizeOut").textContent = $("lblSize").value + " px"; $("lblBgOpOut").textContent = $("lblBgOp").value + "%"; $("lblPadOut").textContent = $("lblPad").value + " px";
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
  document.querySelectorAll("input,select").forEach(el => { if (el.id !== "files") el.addEventListener("input", () => { if (["cols", "rows", "fill", "layout", "hr", "hc", "fs", "fpos"].includes(el.id)) manual = null; render(); }); });
  $("files").onchange = e => { addFiles(e.target.files); e.target.value = ""; };
  $("clear").onclick = () => { items.forEach(i => URL.revokeObjectURL(i.url)); items = []; manual = null; renderThumbs(); render(); };
  $("shuffle").onclick = () => {
    const s = settings(); assignCells(s, geom(s));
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
    const { s, cw, ch } = L;
    return L.g.cells.findIndex(k => {
      const r = rectOf(k, s, cw, ch);
      return px >= r.x && px < r.x + r.w && py >= r.y && py < r.y + r.h;
    });  }
  preview.addEventListener("pointerdown", e => { from = cellAt(e); });
  window.addEventListener("pointerup", e => {
    if (from < 0) return;
    const to = e.target === preview ? cellAt(e) : -1;
    if (to >= 0 && to !== from) { manual = order.slice(); [manual[from], manual[to]] = [manual[to], manual[from]]; render(); }
    from = -1;
  });

  $("download").onclick = () => {
    const L = layout(); assignCells(L.s, L.g);
    const c = document.createElement("canvas");
    const fmt = $("format").value;
    if (fmt === "jpeg" && L.s.transparent) { /* JPEG has no alpha: paint background */ L.s = { ...L.s, transparent: false }; }
    draw(c, L, L.k);
    c.toBlob(b => {
      if (!b) { alert("The browser could not create an image this large. Try a smaller size."); return; }
      const a = document.createElement("a"); a.href = URL.createObjectURL(b);
      a.download = `collage-${L.s.layout}-${L.g.cells.length}.${fmt === "jpeg" ? "jpg" : fmt}`; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    }, "image/" + fmt, val("quality") / 100);
  };

  render();
})();
