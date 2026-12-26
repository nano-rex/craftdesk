(() => {
  const $ = id => document.getElementById(id);
  const MAX_SIDE = 16000, MAX_AREA = 120e6;
  let items = [];          // {img, name, url, w, h}
  let order = [];          // cell index -> item index (or -1), may be user-swapped
  let manual = null;       // manual cell overrides after swaps
  const preview = $("preview"), wrap = $("wrap");
  let cellLbl = {};        // per-cell label overrides, keyed by cell position: {own, hide, pos, font, size, ...}
  let sel = -1;            // selected cell (outlined in the preview only)
  let zoomSc = null;       // null = fit to window, else absolute preview scale
  let colW = [], rowH = [];  // relative column widths / row heights (dragged edges); default 1
  let hand = false;        // left-drag pans instead of swapping
  let showLabels = true;   // preview only: false hides every label except the selected cell's

  const val = id => Number($(id).value);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  function settings() {
    return {
      cols: clamp(Math.round(val("cols")) || 1, 1, 50), rows: clamp(Math.round(val("rows")) || 1, 1, 50),
      gap: val("gap"), pad: val("pad"), rad: val("rad"),
      mode: $("sizeMode").value, fit: $("fit").value, fill: $("fill").value,
      paper: $("paper").value, orient: $("orient").value, dpi: val("dpi") || 150, pscale: clamp((val("pscale") || 100) / 100, 0.1, 1),
      fx: val("fx") / 100, fy: val("fy") / 100,
      layout: $("layout").value, hr: clamp(Math.round(val("hr")) || 1, 1, 20), hc: clamp(Math.round(val("hc")) || 1, 1, 20), fs: Math.round(val("fs")) || 2, fpos: $("fpos").value,
      lbl: { src: $("lblSrc").value, pos: $("lblPos").value, font: $("lblFont").value, custom: $("lblCustom").value.trim().replace(/["\\]/g, ""), size: clamp(val("lblSize"), 6, 400),
        align: $("lblAlign").value, bold: $("lblBold").value, italic: $("lblItalic").checked, upper: $("lblUpper").checked, color: $("lblColor").value,
        bg: $("lblBg").value, bgOp: val("lblBgOp") / 100, lines: clamp(Math.round(val("lblLines")) || 1, 1, 6), pad: val("lblPad"), text: $("lblText").value.split("\n") },
      title: { text: $("ttlText").value.trim(), pos: $("ttlPos").value, out: $("ttlPlace").value === "out" && $("ttlPos").value !== "center",
        font: $("ttlFont").value, custom: $("ttlCustom").value.trim().replace(/["\\]/g, ""), size: clamp(val("ttlSize"), 6, 600), align: $("ttlAlign").value,
        bold: $("ttlBold").value, italic: $("ttlItalic").checked, upper: $("ttlUpper").checked, color: $("ttlColor").value,
        bg: $("ttlBg").value, bgOp: val("ttlBgOp") / 100, pad: val("ttlPad") },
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
    const units = L !== "justified" && L !== "masonry";
    let U = 0, V = 0;
    if (units) {                      // apply the dragged column widths / row heights
      for (const k of cells) { U = Math.max(U, k.x + k.w); V = Math.max(V, k.y + k.h); }
      const pre = (arr, n) => { const o = [0]; for (let i = 0; i < n; i++) o.push(o[i] + (arr[i] !== undefined ? arr[i] : 1)); return o; };
      const pc = pre(s.noDrag ? [] : colW, U), pr = pre(s.noDrag ? [] : rowH, V);
      for (const k of cells) {
        const c = k.x, sc = k.w, r = k.y, sr = k.h;
        k.c = c; k.sc = sc; k.r = r; k.sr = sr;
        k.x = pc[c]; k.w = pc[c + sc] - pc[c]; k.y = pr[r]; k.h = pr[r + sr] - pr[r];
      }
    }
    return { cells, units, U, V };
  }

  const rectOf = (k, s, cw, ch) => ({
    x: (s.ox || 0) + s.pad + k.x * cw + k.gx * s.gap, y: (s.oy || 0) + s.pad + k.y * ch + k.yw * cw + k.gy * s.gap,
    w: k.w * cw + k.gw * s.gap, h: k.h * ch + k.hw * cw + k.gh * s.gap,
  });
  function extent(g, s, cw, ch) {
    let W = 0, H = 0;
    for (const k of g.cells) { const r = rectOf(k, s, cw, ch); W = Math.max(W, r.x + r.w); H = Math.max(H, r.y + r.h); }
    return { W: W + s.pad, H: H + s.pad };
  }

  // Paper sizes in millimetres (portrait, width × height).
  const PAPER = { a3: [297, 420], a4: [210, 297], a5: [148, 210], letter: [215.9, 279.4], legal: [215.9, 355.6], tabloid: [279.4, 431.8] };
  function paperPx(s) {
    const mm = PAPER[s.paper] || PAPER.a4;
    let w = Math.round(mm[0] / 25.4 * s.dpi), h = Math.round(mm[1] / 25.4 * s.dpi);
    if (s.orient === "landscape") [w, h] = [h, w];
    return { w, h };
  }

  // Solve cell width/height so the whole collage fills a target W × H.
  // Extents are linear in cw/ch, so measure the coefficients at a reference size and solve.
  function solveCell(g, s, targetW, targetH) {
    const e0 = extent(g, s, 0, 0), e1 = extent(g, s, 100, 0), e2 = extent(g, s, 0, 100);
    const kw = (e1.W - e0.W) / 100, kh = (e2.H - e0.H) / 100, kcw = (e1.H - e0.H) / 100;
    const cw = Math.max(1, (targetW - e0.W) / (kw || 1));
    const ch = kh > 0 ? Math.max(1, (targetH - e0.H - kcw * cw) / kh) : cw;
    return { cw, ch };
  }

  function cellSize(s, g) {
    if (s.mode === "paper") { const p = paperPx(s); return solveCell(g, s, p.w * s.pscale, p.h * s.pscale); }
    if (s.mode === "total") return solveCell(g, s, val("totW"), val("totH"));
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

  // Title lines: explicit line breaks are kept, each paragraph wraps to the available width.
  const mctx = document.createElement("canvas").getContext("2d");
  function titleLines(c, T, size, maxW) {
    const out = [];
    for (const para of T.text.split("\n")) out.push(...(para.trim() ? wrapLabel(c, para, T, size, Math.max(10, maxW), 50) : [{ runs: [], w: 0 }]));
    return out;
  }
  const titleBand = (T, width, sc = 1) => titleLines(mctx, T, T.size * sc, (width - 2 * T.pad) * sc).length * T.size * 1.25 * sc + 2 * T.pad * sc;

  function layout() {
    const s = settings(), g = geom(s), T = s.title;
    let { cw, ch } = cellSize(s, g), e = extent(g, s, cw, ch), band = 0;
    if (T.text && T.out) {               // an outside title takes a band above/below the images
      band = titleBand(T, e.W);
      if (s.mode === "paper" || s.mode === "total") {   // keep the whole page/total size: shrink the images to make room
        const p = s.mode === "paper" ? paperPx(s) : null;
        const tw = p ? p.w * s.pscale : val("totW"), th = p ? p.h * s.pscale : val("totH");
        ({ cw, ch } = solveCell(g, s, tw, Math.max(20, th - band))); e = extent(g, s, cw, ch);
        band = titleBand(T, e.W);
      }
    }
    let W = Math.max(1, Math.round(e.W)), H = Math.max(1, Math.round(e.H + band));
    // In paper mode the canvas is the full sheet; a scaled-down collage is centred on it with margins.
    if (s.mode === "paper") {
      const p = paperPx(s);
      s.ox = Math.max(0, Math.round((p.w - W) / 2)); s.oy = Math.max(0, Math.round((p.h - H) / 2));
      W = Math.max(W, p.w); H = Math.max(H, p.h);
    } else { s.ox = 0; s.oy = 0; }
    s.collW = e.W; s.collH = e.H; s.band = band;
    s.titleY = s.oy + (T.pos === "bottom" ? e.H : 0);       // where an outside title band starts
    if (band && T.pos === "top") s.oy += band;               // images move down below a top title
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
      text.replace(/\*\*/g, "").split(/\s+/).filter(Boolean).forEach(w => words.push({ t: w, b: lb.bold === "all" }));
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
  function draw(canvas, L, sc, selIdx = -1, hideLabels = false) {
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
      const it = items[idx], ov = cellLbl[n] || {}, lb = { ...s.lbl, ...ov };
      const text = ov.hide ? null : ov.own !== undefined ? ov.own : s.lbl.src === "none" ? null : labelFor(n, it, s.lbl);
      const size = lb.size * sc, pad = lb.pad * sc, lh = size * 1.25, outside = lb.pos === "above" || lb.pos === "below";
      const lines = text === null ? [] : wrapLabel(c, text, lb, size, w - 2 * pad, outside ? lb.lines : 4);
      const band = outside && text !== null ? Math.min(lb.lines * lh + 2 * pad, h * 0.6) : 0;
      const iy = y + (lb.pos === "above" ? band : 0), ih = h - band;
      c.save(); roundRect(c, x, y, w, h, s.rad * sc); c.clip();
      c.save(); c.beginPath(); c.rect(x, iy, w, ih); c.clip();
      const fit = ov.fit || s.fit, fx = ov.fx !== undefined ? ov.fx : s.fx, fy = ov.fy !== undefined ? ov.fy : s.fy, zm = ov.zoom || 1, rot = ((ov.rot || 0) % 4 + 4) % 4;
      const iw = rot % 2 ? it.h : it.w, ih0 = rot % 2 ? it.w : it.h;       // image size after rotation
      let dw, dh, dx, dy;
      if (fit === "stretch") { dw = w * zm; dh = ih * zm; }
      else { const k = (fit === "cover" ? Math.max(w / iw, ih / ih0) : Math.min(w / iw, ih / ih0)) * zm; dw = iw * k; dh = ih0 * k; }
      dx = x + (w - dw) * fx; dy = iy + (ih - dh) * fy;
      c.translate(dx + dw / 2, dy + dh / 2); c.rotate(rot * Math.PI / 2);
      c.drawImage(it.img, -(rot % 2 ? dh : dw) / 2, -(rot % 2 ? dw : dh) / 2, rot % 2 ? dh : dw, rot % 2 ? dw : dh);
      c.restore();
      if (text !== null && (lines.length || outside) && !(hideLabels && n !== selIdx)) {
        const blockH = lines.length * lh, boxH = outside ? band : blockH + 2 * pad;
        const by = lb.pos === "above" ? y : lb.pos === "below" ? y + h - band : lb.pos === "top" ? y : lb.pos === "bottom" ? y + h - boxH : y + (h - boxH) / 2;
        if (lb.bgOp > 0) { c.globalAlpha = lb.bgOp; c.fillStyle = lb.bg; c.fillRect(x, by, w, boxH); c.globalAlpha = 1; }
        drawLines(c, lines, lb, x + pad, w - 2 * pad, by + (boxH - blockH) / 2, lh, size);
      }
      c.restore();
    });
    if (s.title.text) drawTitle(c, s, sc);
    if (selIdx >= 0 && L.g.cells[selIdx]) {
      const R = rectOf(L.g.cells[selIdx], s, cw, ch);
      c.save(); c.lineWidth = 2; c.strokeStyle = "#0e766d"; c.setLineDash([8, 5]); c.strokeRect(R.x * sc + 1, R.y * sc + 1, R.w * sc - 2, R.h * sc - 2);
      c.strokeStyle = "#fff"; c.lineDashOffset = 6.5; c.strokeRect(R.x * sc + 1, R.y * sc + 1, R.w * sc - 2, R.h * sc - 2); c.restore();
    }
  }

  function drawTitle(c, s, sc) {
    const T = s.title, size = T.size * sc, pad = T.pad * sc, lh = size * 1.25;
    const x = (s.ox + s.pad) * sc, w = Math.max(1, (s.collW - 2 * s.pad) * sc);
    const lines = titleLines(c, T, size, w - 2 * pad), blockH = lines.length * lh;
    let by, boxH;
    if (T.out) { by = s.titleY * sc; boxH = s.band * sc; }
    else {
      boxH = blockH + 2 * pad;
      const top = (s.oy + s.pad) * sc, ch = (s.collH - 2 * s.pad) * sc;
      by = T.pos === "top" ? top : T.pos === "bottom" ? top + ch - boxH : top + (ch - boxH) / 2;
    }
    if (T.bgOp > 0) { c.globalAlpha = T.bgOp; c.fillStyle = T.bg; c.fillRect(x, by, w, boxH); c.globalAlpha = 1; }
    drawLines(c, lines, T, x + pad, w - 2 * pad, by + (boxH - blockH) / 2, lh, size);
  }

  function render() {
    const L = layout(), { s } = L;
    assignCells(s, L.g);
    const maxW = Math.max(200, wrap.clientWidth - 40), maxH = Math.max(200, wrap.clientHeight - 40);
    const fit = Math.min(maxW / L.W, maxH / L.H, 1);
    const cap = Math.min(4, 12000 / L.W, 12000 / L.H, Math.sqrt(64e6 / (L.W * L.H)));
    const sc = zoomSc === null ? fit : clamp(zoomSc, Math.min(0.02, fit), Math.max(cap, fit));
    draw(preview, L, sc, sel, !showLabels);
    preview.dataset.sc = sc; preview.dataset.fit = fit; preview.dataset.cap = cap;
    const bx = $("cellBtns"); bx.textContent = "";
    L.g.cells.forEach((cell, n) => {                      // a menu button on every cell (preview only)
      const R = rectOf(cell, s, L.cw, L.ch);
      if (R.w * sc < 44 || R.h * sc < 44) return;
      const b = document.createElement("button");
      b.className = "cell-btn" + (n === sel ? " on" : ""); b.textContent = "⋯"; b.title = `Cell ${n + 1} settings`;
      b.style.left = ((R.x + R.w) * sc - 34) + "px"; b.style.top = (R.y * sc + 6) + "px";
      b.addEventListener("pointerdown", e => e.stopPropagation());
      b.addEventListener("click", e => { e.stopPropagation(); openEditor(n); });
      bx.appendChild(b);
      const g = document.createElement("button");   // grip: drag onto another cell to swap
      g.className = "cell-btn grip"; g.textContent = "✥"; g.title = "Drag onto another cell to swap them";
      g.style.left = ((R.x + R.w) * sc - 68) + "px"; g.style.top = (R.y * sc + 6) + "px";
      g.addEventListener("pointerdown", e => { e.stopPropagation(); e.preventDefault(); startSwap(n); });
      bx.appendChild(g);
    });
    if (L.g.units) {                                   // draggable edges between cells
      const half = s.gap / 2, mk = (cls, left, top, w, h, axis, k) => {
        const d = document.createElement("div"); d.className = "edge " + cls;
        d.style.left = left + "px"; d.style.top = top + "px"; d.style.width = w + "px"; d.style.height = h + "px";
        d.title = "Drag to resize · double-click to reset sizes";
        d.addEventListener("pointerdown", e => { e.stopPropagation(); e.preventDefault(); startResize(axis, k, e, L); });
        d.addEventListener("dblclick", () => { if (axis === "c") colW = []; else rowH = []; render(); });
        bx.appendChild(d);
      };
      for (const cell of L.g.cells) {
        const R = rectOf(cell, s, L.cw, L.ch);
        if (cell.c + cell.sc < L.g.U) mk("v", (R.x + R.w + half) * sc - 6, R.y * sc, 12, R.h * sc, "c", cell.c + cell.sc);
        if (cell.r + cell.sr < L.g.V) mk("h", R.x * sc, (R.y + R.h + half) * sc - 6, R.w * sc, 12, "r", cell.r + cell.sr);
      }
    }
    $("resetSizes").hidden = !(colW.length || rowH.length);
    $("zoomOut").textContent = Math.round(sc * 100) + "%";
    wrap.classList.toggle("hand", hand); wrap.classList.toggle("zoomed", zoomSc !== null);
    if (editing >= 0) positionEditor();
    const outW = Math.round(L.W * L.k), outH = Math.round(L.H * L.k);
    const n = L.g.cells.length;
    $("cellInfo").textContent = `${n} images (${L.W} × ${L.H} px nominal)` + (items.length > n ? ` · ${items.length - n} extra image(s) not used` : "");
    drawThumb($("tplCur"), currentTpl() || {}, 64, 64);
    const ct = currentTpl(); $("tplName").textContent = ct ? ct.name : "Custom · " + $("layout").selectedOptions[0].textContent;
    const lt = $("lblToggle"); lt.textContent = showLabels ? "Labels: shown" : "Labels: hidden"; lt.classList.toggle("on", showLabels);
    $("optHr").hidden = !["heroTop", "heroBottom", "heroBoth", "twoTop"].includes(s.layout);
    $("optHc").hidden = !["heroLeft", "heroRight"].includes(s.layout);
    $("optFs").hidden = $("optFp").hidden = s.layout !== "feature";
    $("layoutNote").hidden = !["justified", "masonry"].includes(s.layout);
    $("sizeInfo").textContent = `Output ${outW} × ${outH} px` + (L.k < 1 ? ` (reduced from ${L.W} × ${L.H} to fit browser limits)` : "") + ` · cells ${Math.round(L.cw * L.k)} × ${Math.round(L.ch * L.k)}`;
    const dups = dupCount();
    $("status").textContent = items.length ? `${items.length} image(s) loaded` : "Add some images to begin.";
    if (dups) { const sp = document.createElement("span"); sp.className = "dup-note"; sp.textContent = ` · ⚠ ${dups} duplicate${dups > 1 ? "s" : ""}`; $("status").appendChild(sp); }
    $("imgCount").textContent = items.length;
    $("download").disabled = !items.length;
    for (const [o, i, f] of [["gapOut", "gap", v => v + " px"], ["padOut", "pad", v => v + " px"], ["radOut", "rad", v => v + " px"],
      ["fxOut", "fx", v => v + "%"], ["fyOut", "fy", v => v + "%"], ["qOut", "quality", v => v + "%"]]) $(o).textContent = f($(i).value);
    $("optCell").hidden = s.mode !== "cell"; $("optImage").hidden = s.mode !== "image"; $("optTotal").hidden = s.mode !== "total"; $("optPaper").hidden = s.mode !== "paper";
    $("pscaleOut").textContent = $("pscale").value + "%";
    $("optFocus").hidden = s.fit === "stretch";
    $("lblOpts").hidden = s.lbl.src === "none"; $("lblTextWrap").hidden = s.lbl.src !== "custom";
    $("lblBandLines").hidden = !["above", "below"].includes(s.lbl.pos);
    $("lblSizeOut").textContent = $("lblSize").value + " px"; $("lblBgOpOut").textContent = $("lblBgOp").value + "%"; $("lblPadOut").textContent = $("lblPad").value + " px";
    $("quality").disabled = $("format").value === "png";
    const ah = $("autoHint"); ah.textContent = "";
    if (items.length) {
      const best = autoOptions(curShape(), items.length)[0];
      if (best && autoOn()) ah.textContent = `${items.length} image${items.length > 1 ? "s" : ""} → ${best.cols} × ${best.rows}` + (best.waste ? ` (${best.waste} spare cell${best.waste > 1 ? "s" : ""})` : "");
      else if (best && (best.cols !== s.cols || best.rows !== s.rows)) {
        ah.textContent = `Suggested for ${items.length} images: ${best.cols} × ${best.rows} `;
        const u = document.createElement("button"); u.className = "ghost mini"; u.textContent = "Use";
        u.onclick = () => { $("autoGrid").checked = true; applyAuto(); render(); }; ah.appendChild(u);
      }
    }
    $("ttlOpts").hidden = !s.title.text;
    $("ttlPlace").disabled = s.title.pos === "center"; $("ttlCenterNote").hidden = s.title.pos !== "center";
    $("ttlSizeOut").textContent = $("ttlSize").value + " px"; $("ttlBgOpOut").textContent = $("ttlBgOp").value + "%"; $("ttlPadOut").textContent = $("ttlPad").value + " px";
  }

  // ---- templates: a preset layout + grid; picked from a popup of live thumbnails ----
  const TEMPLATES = [
    { name: "Grid 2 × 2", layout: "grid", cols: 2, rows: 2 },
    { name: "Grid 3 × 3", layout: "grid", cols: 3, rows: 3 },
    { name: "Grid 4 × 4", layout: "grid", cols: 4, rows: 4 },
    { name: "Grid 2 × 3", layout: "grid", cols: 2, rows: 3 },
    { name: "Grid 3 × 4", layout: "grid", cols: 3, rows: 4 },
    { name: "Grid 4 × 8", layout: "grid", cols: 4, rows: 8 },
    { name: "Side by side", layout: "grid", cols: 2, rows: 1 },
    { name: "Stacked", layout: "grid", cols: 1, rows: 2 },
    { name: "Wide top + 2 × 2", auto: "Short wide top + grid", layout: "heroTop", cols: 2, rows: 2, hr: 1 },
    { name: "Wide top + 3 × 3", auto: "Wide top + grid", layout: "heroTop", cols: 3, rows: 3, hr: 2 },
    { name: "Grid + wide bottom", layout: "heroBottom", cols: 3, rows: 2, hr: 2 },
    { name: "Wide top & bottom", layout: "heroBoth", cols: 3, rows: 2, hr: 1 },
    { name: "Two wide on top", layout: "twoTop", cols: 4, rows: 3, hr: 2 },
    { name: "Tall left + column", auto: "Tall left + grid", layout: "heroLeft", cols: 1, rows: 3, hc: 2 },
    { name: "Tall left + grid", layout: "heroLeft", cols: 2, rows: 3, hc: 2 },
    { name: "Grid + tall right", layout: "heroRight", cols: 2, rows: 3, hc: 2 },
    { name: "Featured top left", layout: "feature", cols: 3, rows: 3, fs: 2, fpos: "tl" },
    { name: "Featured centre", layout: "feature", cols: 4, rows: 4, fs: 2, fpos: "center" },
    { name: "Big feature", layout: "feature", cols: 4, rows: 4, fs: 3, fpos: "tl" },
    { name: "Justified rows", layout: "justified", cols: 3, rows: 3 },
    { name: "Masonry", layout: "masonry", cols: 3, rows: 4 },
  ];
  const TPL_KEYS = ["layout", "cols", "rows", "hr", "hc", "fs", "fpos"];
  function currentTpl() {
    const s = settings();
    return tplList().find(t => TPL_KEYS.every(k => t[k] === undefined || t[k] === s[k]));
  }

  // ---- auto columns × rows from the number of images ----
  const autoOn = () => $("autoGrid").checked;
  // How many images a layout holds, and its size in whole columns/rows (for the shape score).
  function cellsFor(t, c, r) {
    const L = t.layout, hr = t.hr || 1, hc = t.hc || 1;
    if (L === "heroTop" || L === "heroBottom") return { n: c * r + 1, C: c, R: r + hr };
    if (L === "heroBoth") return { n: c * r + 2, C: c, R: r + 2 * hr };
    if (L === "twoTop") return { n: c * r + (c > 1 ? 2 : 1), C: c, R: r + hr };
    if (L === "heroLeft" || L === "heroRight") return { n: c * r + 1, C: c + hc, R: r };
    if (L === "feature") { const f = t.fs || 2; if (c < f || r < f) return null; return { n: c * r - f * f + 1, C: c, R: r }; }
    return { n: c * r, C: c, R: r };
  }
  // Every columns × rows that holds n images, best first: little spare space, and cells shaped like the images
  // (in paper/total mode the page shape is fixed, so the grid decides the cell shape).
  function autoOptions(t, n) {
    const s = settings(), logs = items.map(it => Math.log(it.w / it.h));
    const A = logs.length ? Math.exp(logs.reduce((a, b) => a + b, 0) / logs.length) : 1;
    let P = null;
    if (s.mode === "paper") { const p = paperPx(s); P = p.w / p.h; }
    else if (s.mode === "total") P = (val("totW") || 1) / (val("totH") || 1);
    const k = s.mode === "cell" ? (val("cellW") || 1) / (val("cellH") || 1) : A;
    const all = [];
    for (let c = 1; c <= Math.min(20, n); c++) for (let r = 1; r <= Math.min(50, n); r++) {
      const g = cellsFor(t, c, r); if (!g || g.n < n) continue;
      const waste = g.n - n, shape = P ? Math.abs(Math.log(P * g.R / g.C / A)) : 0.5 * Math.abs(Math.log(g.C * k / g.R));
      all.push({ cols: c, rows: r, n: g.n, waste, ok: waste < c, score: shape + 0.25 * waste });
      if (g.n >= n + c) break;          // more rows only add empty ones
    }
    const ok = all.filter(o => o.ok);
    return (ok.length ? ok : all).sort((a, b) => a.score - b.score);
  }
  const curShape = () => { const s = settings(); return { layout: s.layout, hr: s.hr, hc: s.hc, fs: s.fs }; };
  function applyAuto() {               // returns true if columns/rows changed
    if (!autoOn() || !items.length) return false;
    const best = autoOptions(curShape(), items.length)[0];
    if (!best || (best.cols === val("cols") && best.rows === val("rows"))) return false;
    $("cols").value = best.cols; $("rows").value = best.rows; manual = null; colW = []; rowH = [];
    return true;
  }
  // Templates as shown in the picker: in auto mode, sized to the images (grids = the best few shapes).
  function tplList() {
    if (!autoOn() || !items.length) return TEMPLATES;
    const n = items.length, out = [], seen = new Set();
    const push = t => { const key = TPL_KEYS.map(k => t[k]).join("|"); if (!seen.has(key)) { seen.add(key); out.push(t); } };
    autoOptions({ layout: "grid" }, n).slice(0, 4).forEach((o, i) => push({ name: `Grid ${o.cols} × ${o.rows}`, tag: i ? "" : "Suggested · ", layout: "grid", cols: o.cols, rows: o.rows }));
    for (const t of TEMPLATES) {
      if (t.layout === "grid") continue;
      const o = autoOptions(t, n)[0]; if (!o) continue;
      push({ ...t, name: t.auto || t.name, cols: o.cols, rows: o.rows });
    }
    return out;
  }
  // Small preview of a template, shaped like the real collage (paper / total size) and using the loaded images.
  function drawThumb(canvas, tpl, boxW, boxH) {
    const s = { ...settings(), ...tpl, noDrag: true, gap: 0, pad: 0, ox: 0, oy: 0 };
    const g = geom(s), e1 = extent(g, s, 100, 100);
    let ratio = null;
    if (s.mode === "paper") { const p = paperPx(s); ratio = p.w / p.h; }
    else if (s.mode === "total") ratio = (val("totW") || 1) / (val("totH") || 1);
    if (!ratio) { const cw0 = s.mode === "cell" ? val("cellW") || 1 : 1, ch0 = s.mode === "cell" ? val("cellH") || 1 : 1, e = extent(g, s, cw0, ch0); ratio = e.W / e.H; }
    let tw = boxW, th = boxW / ratio; if (th > boxH) { th = boxH; tw = boxH * ratio; }
    const gap = Math.max(1, Math.min(3, tw / 40)), pad = gap + 1, ts = { ...s, gap, pad };
    const { cw, ch } = solveCell(g, ts, tw, th), e = extent(g, ts, cw, ch);
    const dpr = window.devicePixelRatio || 1, W = Math.max(1, Math.round(e.W)), H = Math.max(1, Math.round(e.H));
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr); canvas.style.width = W + "px"; canvas.style.height = H + "px";
    const c = canvas.getContext("2d"); c.setTransform(dpr, 0, 0, dpr, 0, 0); c.imageSmoothingQuality = "high";
    c.fillStyle = s.transparent ? "#fff" : s.bg; c.fillRect(0, 0, W, H);
    const big = Math.max(...g.cells.map(k => k.w * k.h + k.hw * k.w));
    g.cells.forEach((k, i) => {
      const R = rectOf(k, ts, cw, ch), it = items[baseIdx(i, s)];
      if (R.w <= 0 || R.h <= 0) return;
      if (it) {
        const f = Math.max(R.w / it.w, R.h / it.h), dw = it.w * f, dh = it.h * f;
        c.save(); c.beginPath(); c.rect(R.x, R.y, R.w, R.h); c.clip();
        c.drawImage(it.img, R.x + (R.w - dw) / 2, R.y + (R.h - dh) / 2, dw, dh); c.restore();
      } else { c.fillStyle = k.w * k.h + k.hw * k.w === big && g.cells.length > 1 && s.layout !== "grid" ? "#5fa79c" : "#a9d2ca"; c.fillRect(R.x, R.y, R.w, R.h); }
    });
  }
  function openTemplates() {
    const grid = $("tplGrid"), cur = currentTpl(); grid.textContent = "";
    tplList().forEach(t => {
      const b = document.createElement("button"); b.className = "tpl-card" + (t === cur ? " on" : "");
      const box = document.createElement("span"); box.className = "th"; const cv = document.createElement("canvas"); box.appendChild(cv);
      const g = geom({ ...settings(), ...t, noDrag: true });
      const nm = document.createElement("span"); nm.textContent = t.name;
      const sm = document.createElement("small"); sm.textContent = `${t.tag || ""}${t.cols} × ${t.rows} · ${g.cells.length} image${g.cells.length > 1 ? "s" : ""}`;
      b.append(box, nm, sm); grid.appendChild(b); drawThumb(cv, t, 130, 110);
      b.onclick = () => applyTemplate(t);
    });
    $("tplModal").hidden = false; const on = grid.querySelector(".on") || grid.firstChild; on && on.focus();
  }
  function applyTemplate(t) {
    for (const k of TPL_KEYS) if (t[k] !== undefined) $(k === "fpos" ? "fpos" : k).value = t[k];
    manual = null; colW = []; rowH = []; closeEditor(); sel = -1; closeTemplates(); render();
  }
  const closeTemplates = () => { $("tplModal").hidden = true; };
  $("tplOpen").onclick = openTemplates;
  $("tplClose").onclick = closeTemplates;
  $("tplModal").addEventListener("pointerdown", e => { if (e.target === $("tplModal")) closeTemplates(); });
  $("lblToggle").onclick = () => { showLabels = !showLabels; render(); };

  // A content fingerprint so identical images (same file added twice, under any name) can be flagged.
  async function fingerprint(f) {
    try {
      if (crypto && crypto.subtle) {
        const h = await crypto.subtle.digest("SHA-256", await f.arrayBuffer());
        return [...new Uint8Array(h)].map(b => b.toString(16).padStart(2, "0")).join("");
      }
    } catch { /* fall through */ }
    return `${f.size}:${f.name}:${f.lastModified}`;   // fallback when SubtleCrypto is unavailable
  }
  const firstByHash = () => { const seen = {}; items.forEach((it, i) => { if (it.hash && seen[it.hash] === undefined) seen[it.hash] = i; }); return seen; };
  const dupCount = () => { const seen = new Set(); let d = 0; for (const it of items) { if (!it.hash) continue; seen.has(it.hash) ? d++ : seen.add(it.hash); } return d; };

  function renderThumbs() {
    const t = $("thumbs"); t.textContent = "";
    const first = firstByHash();
    items.forEach((it, i) => {
      const d = document.createElement("div"); d.style.backgroundImage = `url(${it.url})`; d.title = it.name;
      const isDup = it.hash && first[it.hash] !== i;
      if (isDup) {
        d.classList.add("dup");
        d.title = `${it.name} — duplicate of ${items[first[it.hash]].name}`;
        const tag = document.createElement("span"); tag.className = "dup-tag"; tag.textContent = "Duplicate"; d.appendChild(tag);
      }
      const b = document.createElement("button"); b.textContent = "×"; b.title = "Remove";
      b.onclick = () => { URL.revokeObjectURL(it.url); items.splice(i, 1); manual = null; applyAuto(); renderThumbs(); render(); };
      d.appendChild(b); t.appendChild(d);
    });
  }

  function addFiles(list) {
    const files = [...list].filter(f => f.type.startsWith("image/"));
    Promise.all(files.map(async f => {
      const url = URL.createObjectURL(f), hash = await fingerprint(f), img = new Image();
      const ok = await new Promise(r => { img.onload = () => r(true); img.onerror = () => r(false); img.src = url; });
      if (!ok) { URL.revokeObjectURL(url); return null; }
      return { img, name: f.name, url, w: img.naturalWidth, h: img.naturalHeight, hash };
    })).then(r => {
      items.push(...r.filter(Boolean).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })));
      manual = null; applyAuto(); renderThumbs(); render();
    });
  }

  // controls
  const AUTO_TRIGGERS = ["layout", "hr", "hc", "fs", "sizeMode", "paper", "orient", "totW", "totH", "cellW", "cellH"];
  document.querySelectorAll(".panel input, .panel select, .panel textarea").forEach(el => { if (el.id !== "files") el.addEventListener("input", () => {
    if (el.id === "cols" || el.id === "rows") $("autoGrid").checked = false;     // typing a size switches auto off
    if (["cols", "rows", "fill", "layout", "hr", "hc", "fs", "fpos"].includes(el.id)) { manual = null; colW = []; rowH = []; }
    if (el.id === "autoGrid" || AUTO_TRIGGERS.includes(el.id)) applyAuto();
    render();
  }); });
  $("files").onchange = e => { addFiles(e.target.files); e.target.value = ""; };
  $("clear").onclick = () => { items.forEach(i => URL.revokeObjectURL(i.url)); items = []; manual = null; cellLbl = {}; sel = -1; closeEditor(); renderThumbs(); render(); };
  $("shuffle").onclick = () => {
    const s = settings(); assignCells(s, geom(s));
    const p = order.map((_, i) => i);    // permutation of cell positions; labels travel with their image
    for (let i = p.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [p[i], p[j]] = [p[j], p[i]]; }
    const nl = {}; p.forEach((src, i) => { if (cellLbl[src]) nl[i] = cellLbl[src]; });
    manual = p.map(i => order[i]); cellLbl = nl; closeEditor(); render();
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
  let pan = null, space = false, swap = null;
  // Swapping: drag a cell's ✥ grip (or Shift+drag the cell) onto another cell. Any other drag pans.
  function startSwap(n) { swap = { from: n }; sel = n; document.body.classList.add("swapping"); }
  preview.addEventListener("pointerdown", e => { if (e.button === 0 && e.shiftKey) { const n = cellAt(e); if (n >= 0) startSwap(n); } });
  window.addEventListener("pointermove", e => {
    if (!swap) return;
    const n = cellAt(e);
    if (n !== swap.hover) { swap.hover = n; const L = layout(); assignCells(L.s, L.g); draw(preview, L, Number(preview.dataset.sc) || 1, n >= 0 ? n : swap.from, !showLabels); }
  });
  window.addEventListener("pointerup", e => {
    if (!swap) return;
    const from = swap.from, to = cellAt(e); swap = null; document.body.classList.remove("swapping");
    if (to >= 0 && to !== from) {
      manual = order.slice(); [manual[from], manual[to]] = [manual[to], manual[from]];
      const a = cellLbl[from], b = cellLbl[to]; delete cellLbl[from]; delete cellLbl[to];
      if (a) cellLbl[to] = a; if (b) cellLbl[from] = b;
      sel = to; closeEditor();
    }
    render();
  });

  // ---- resize columns / rows by dragging the edge between cells ----
  let resz = null;
  const RZ_MIN = 0.15, SNAP_PX = 8;
  function startResize(axis, k, e, L) {
    // Dragging the edge resizes the column/row left of it (index k-1). Columns/rows to its left stay put;
    // every column/row to its right shares the change proportionally, so the whole collage re-balances
    // and the total size stays the same — not just the single neighbour.
    const n = axis === "c" ? L.g.U : L.g.V, arr = axis === "c" ? colW : rowH, unit = axis === "c" ? L.cw : L.ch;
    for (let i = 0; i < n; i++) if (arr[i] === undefined) arr[i] = 1;
    const sc = Number(preview.dataset.sc) || 1, w0 = arr.slice();
    const T = w0.reduce((p, q) => p + q, 0);               // total units (kept constant)
    const P = w0.slice(0, k - 1).reduce((p, q) => p + q, 0); // fixed columns/rows left of the dragged one
    const nRight = n - k;                                    // how many share the change
    const maxA = Math.max(RZ_MIN, (T - P) - nRight * RZ_MIN);
    const off = axis === "c" ? (L.s.ox || 0) : (L.s.oy || 0), name = axis === "c" ? "column" : "row";
    // Suggested widths for the dragged column/row: fractions of the whole, equal share, default, match another.
    const cands = [], add = (a, label) => {
      if (a < RZ_MIN || a > maxA || cands.some(c => Math.abs(c.a - a) * unit * sc < 6)) return;
      cands.push({ a, label });
    };
    [[1, 2], [1, 3], [2, 3], [1, 4], [3, 4]].forEach(([p, q]) => add(T * p / q, `${p}/${q} of ${axis === "c" ? "width" : "height"}`));
    add(T / n, "equal"); add(1, "default size");
    w0.forEach((w, j) => { if (j !== k - 1) add(w, `= ${name} ${j + 1}`); });
    const pos = a => (off + L.s.pad + (P + a) * unit + (k - 1) * L.s.gap + L.s.gap / 2) * sc;
    const gl = $("guides"); gl.textContent = "";
    cands.forEach(c => {
      const d = document.createElement("div"); d.className = "guide " + (axis === "c" ? "v" : "h");
      d.style[axis === "c" ? "left" : "top"] = pos(c.a) + "px"; d.innerHTML = `<span>${c.label}</span>`; c.el = d; gl.appendChild(d);
    });
    const tip = document.createElement("div"); tip.className = "rz-tip"; gl.appendChild(tip);
    resz = { axis, k, n, p0: axis === "c" ? e.clientX : e.clientY, w0, unit, sc, T, P, maxA, cands, pos, tip, name };
    document.body.classList.add(axis === "c" ? "rz-c" : "rz-r");
  }
  window.addEventListener("pointermove", e => {
    if (!resz) return;
    const { axis, k, n, w0, unit, sc, T, P, maxA, cands, pos, tip, name } = resz;
    let a = clamp(w0[k - 1] + ((axis === "c" ? e.clientX : e.clientY) - resz.p0) / sc / unit, RZ_MIN, maxA), hit = null;
    if (!e.altKey) {                                        // snap to the nearest suggestion (hold Alt to move freely)
      let best = SNAP_PX / (sc * unit);
      for (const c of cands) if (Math.abs(c.a - a) < best) { best = Math.abs(c.a - a); hit = c; }
      if (hit) a = hit.a;
    }
    const arr = w0.slice(); arr[k - 1] = a;
    const restOld = T - P - w0[k - 1], restNew = T - P - a, f = restOld > 1e-9 ? restNew / restOld : 0;
    for (let j = k; j < n; j++) arr[j] = Math.max(RZ_MIN, w0[j] * f);  // every column/row to the right rebalances
    if (axis === "c") colW = arr; else rowH = arr;
    cands.forEach(c => c.el.classList.toggle("on", c === hit));
    tip.textContent = `${name} ${k}: ${Math.round(a * unit)} px · the rest rebalance` + (hit ? ` · ${hit.label}` : "");
    tip.style[axis === "c" ? "left" : "top"] = pos(a) + "px"; tip.className = "rz-tip " + (axis === "c" ? "v" : "h");
    render();
  });
  window.addEventListener("pointerup", () => { if (resz) { resz = null; $("guides").textContent = ""; document.body.classList.remove("rz-c", "rz-r"); } });

  // ---- zoom & pan ----
  function zoomAt(factor, cx, cy) {
    const r = preview.getBoundingClientRect(), cur = Number(preview.dataset.sc) || 1;
    const fx = (cx - r.left) / r.width, fy = (cy - r.top) / r.height;
    const fit = Number(preview.dataset.fit), cap = Number(preview.dataset.cap);
    zoomSc = clamp(cur * factor, Math.min(0.02, fit), Math.max(cap, fit));
    render();
    const n = preview.getBoundingClientRect();
    wrap.scrollLeft += n.left + fx * n.width - cx; wrap.scrollTop += n.top + fy * n.height - cy;
  }
  const centre = () => { const r = wrap.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; };
  // Plain wheel / two-finger scroll pans in every direction (native scrolling); Ctrl/Cmd + wheel or a pinch zooms.
  wrap.addEventListener("wheel", e => { if (e.ctrlKey || e.metaKey) { e.preventDefault(); zoomAt(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)), e.clientX, e.clientY); } }, { passive: false });
  $("resetSizes").onclick = () => { colW = []; rowH = []; render(); };
  $("zoomIn").onclick = () => zoomAt(1.25, ...centre());
  $("zoomMinus").onclick = () => zoomAt(0.8, ...centre());
  $("zoomFit").onclick = () => { zoomSc = null; render(); };
  $("zoom100").onclick = () => { zoomSc = 1; render(); };
  const typing = () => /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement && document.activeElement.tagName);
  window.addEventListener("keydown", e => {
    if (e.code === "Space" && !typing() && $("tplModal").hidden) { space = true; wrap.classList.add("hand"); e.preventDefault(); }
    else if (e.key === "Escape" && !$("tplModal").hidden) closeTemplates();
    else if (e.key === "Escape") { closeEditor(); sel = -1; render(); }
    else if (!typing() && (e.key === "l" || e.key === "L") && !e.ctrlKey && !e.metaKey) $("lblToggle").click();
    else if (!typing() && (e.key === "+" || e.key === "=")) $("zoomIn").click();
    else if (!typing() && e.key === "-") $("zoomMinus").click();
    else if (!typing() && e.key === "0") $("zoomFit").click();
  });
  window.addEventListener("keyup", e => { if (e.code === "Space") { space = false; wrap.classList.toggle("hand", hand); } });
  wrap.addEventListener("pointerdown", e => {
    if (swap || !(e.button === 1 || (e.button === 0 && !e.shiftKey))) return;   // left or middle drag anywhere pans
    e.preventDefault(); pan = { click: e.button === 0 && !space, x: e.clientX, y: e.clientY, l: wrap.scrollLeft, t: wrap.scrollTop }; wrap.setPointerCapture(e.pointerId); wrap.classList.add("panning");
  });
  wrap.addEventListener("pointermove", e => { if (pan) { if (Math.hypot(e.clientX - pan.x, e.clientY - pan.y) > 4) pan.moved = true; wrap.scrollLeft = pan.l - (e.clientX - pan.x); wrap.scrollTop = pan.t - (e.clientY - pan.y); } });
  const endPan = e => { if (pan && !pan.moved && pan.click && e.type === "pointerup") {   // a click (no drag): open the cell's menu, or deselect
      const n = cellAt(e); if (n >= 0) openEditor(n); else { closeEditor(); sel = -1; render(); }
    } pan = null; wrap.classList.remove("panning"); };
  wrap.addEventListener("pointerup", endPan); wrap.addEventListener("pointercancel", endPan);
  wrap.addEventListener("scroll", () => { if (editing >= 0) positionEditor(); });

  // ---- per-cell label editor (double-click a cell) ----
  let editing = -1;
  const ED = { own: "ceText", hide: "ceHide", pos: "cePos", font: "ceFont", size: "ceSize", align: "ceAlign", bold: "ceBold", italic: "ceItalic", upper: "ceUpper", color: "ceColor", bg: "ceBg", bgOp: "ceBgOp", fit: "ceFit", fx: "ceFx", fy: "ceFy", zoom: "ceZoom", rot: "ceRot" };
  function effective(n) {
    const L = layout(); assignCells(L.s, L.g);
    const ov = cellLbl[n] || {}, lb = { ...L.s.lbl, ...ov }, it = items[order[n]];
    const own = ov.own !== undefined ? ov.own : it ? labelFor(n, it, L.s.lbl) : "";
    return { lb, own, hide: !!ov.hide, ov };
  }
  function fillEditor() {
    const { lb, own, hide, ov } = effective(editing);
    $("ceText").value = own; $("ceHide").checked = hide; $("cePos").value = lb.pos; $("ceFont").value = lb.font; $("ceSize").value = lb.size;
    $("ceAlign").value = lb.align; $("ceBold").value = lb.bold; $("ceItalic").checked = lb.italic; $("ceUpper").checked = lb.upper;
    $("ceColor").value = lb.color; $("ceBg").value = lb.bg; $("ceBgOp").value = Math.round(lb.bgOp * 100);
    const fit = ov.fit || "", fxv = ov.fx !== undefined ? ov.fx : layout().s.fx, fyv = ov.fy !== undefined ? ov.fy : layout().s.fy;
    $("ceFit").value = fit; $("ceFx").value = Math.round(fxv * 100); $("ceFy").value = Math.round(fyv * 100); $("ceZoom").value = Math.round((ov.zoom || 1) * 100); $("ceRot").value = String(((ov.rot || 0) % 4 + 4) % 4);
    $("ceZoomOut").textContent = $("ceZoom").value + "%";
    $("ceSizeOut").textContent = lb.size + " px"; $("ceBgOpOut").textContent = Math.round(lb.bgOp * 100) + "%";
    $("ceTitle").textContent = `Cell ${editing + 1}` + (Object.keys(ov).length ? " · custom" : "");
  }
  function positionEditor() {
    const L = layout(), cell = L.g.cells[editing], ed = $("cellEditor");
    if (!cell) return closeEditor();
    const sc = Number(preview.dataset.sc) || 1, pr = preview.getBoundingClientRect(), R = rectOf(cell, L.s, L.cw, L.ch);
    const x0 = pr.left + R.x * sc, x1 = x0 + R.w * sc, y0 = pr.top + R.y * sc, w = ed.offsetWidth || 270, h = ed.offsetHeight || 380;
    let left = x1 + 10; if (left + w > innerWidth - 8) left = x0 - w - 10; if (left < 8) left = clamp(x0 + 10, 8, innerWidth - w - 8);
    ed.style.left = left + "px"; ed.style.top = clamp(y0, 8, Math.max(8, innerHeight - h - 8)) + "px";
  }
  function openEditor(n) { editing = n; sel = n; $("cellEditor").hidden = false; fillEditor(); render(); positionEditor(); $("ceText").focus(); }
  function closeEditor() { editing = -1; $("cellEditor").hidden = true; }
  // replace the image in this cell, or empty it
  $("ceReplace").onclick = () => $("ceFile").click();
  $("ceFile").onchange = e => {
    const f = e.target.files[0]; e.target.value = ""; if (!f || !f.type.startsWith("image/")) return;
    const url = URL.createObjectURL(f), img = new Image(), n = editing;
    img.onload = () => {
      items.push({ img, name: f.name, url, w: img.naturalWidth, h: img.naturalHeight });
      const L = layout(); assignCells(L.s, L.g); manual = order.slice(); manual[n] = items.length - 1;
      if (cellLbl[n] && cellLbl[n].own === undefined) { /* file-name label follows the new image */ }
      renderThumbs(); fillEditor(); render();
    };
    img.src = url;
  };
  $("ceEmpty").onclick = () => { const L = layout(); assignCells(L.s, L.g); manual = order.slice(); manual[editing] = -1; closeEditor(); render(); };
  $("ceClose").onclick = () => { closeEditor(); render(); };
  $("ceReset").onclick = () => { delete cellLbl[editing]; fillEditor(); render(); };
  for (const [key, id] of Object.entries(ED)) $(id).addEventListener("input", () => {
    const el = $(id), ov = cellLbl[editing] || (cellLbl[editing] = {});
    if (key === "fit") { if (el.value) ov.fit = el.value; else delete ov.fit; }
    else ov[key] = el.type === "checkbox" ? el.checked : key === "rot" ? Number(el.value) : el.type === "range" ? (["bgOp", "fx", "fy", "zoom"].includes(key) ? Number(el.value) / 100 : Number(el.value)) : el.value;
    $("ceZoomOut").textContent = $("ceZoom").value + "%";
    $("ceSizeOut").textContent = $("ceSize").value + " px"; $("ceBgOpOut").textContent = $("ceBgOp").value + "%";
    $("ceTitle").textContent = `Cell ${editing + 1} · custom`; render();
  });

  $("download").onclick = () => {
    const L = layout(); assignCells(L.s, L.g);
    const c = document.createElement("canvas");
    const fmt = $("format").value;
    if (fmt === "jpeg" && L.s.transparent) { /* JPEG has no alpha: paint background */ L.s = { ...L.s, transparent: false }; }
    draw(c, L, L.k, -1);
    c.toBlob(b => {
      if (!b) { alert("The browser could not create an image this large. Try a smaller size."); return; }
      const a = document.createElement("a"); a.href = URL.createObjectURL(b);
      a.download = `collage-${L.s.layout}-${L.g.cells.length}.${fmt === "jpeg" ? "jpg" : fmt}`; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    }, "image/" + fmt, val("quality") / 100);
  };

  render();
})();
