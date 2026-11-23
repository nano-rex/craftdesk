// PDF reading (PDF.js) and writing (pdf-lib) for the converter, using the libraries vendored
// with the PDF editor so the converter stays offline.
(function () {
  "use strict";

  const VENDOR = "../min-doc/vendor/";

  if (window.pdfjsLib) {
    pdfjsLib.GlobalWorkerOptions.workerSrc = `${VENDOR}pdfjs/pdf.worker.min.js`;
  }

  function requireLibs() {
    if (!window.pdfjsLib) throw new Error("PDF.js failed to load (apps/min-doc/vendor/pdfjs).");
  }

  async function openPdf(file) {
    requireLibs();
    const data = new Uint8Array(await file.arrayBuffer());
    const task = pdfjsLib.getDocument({
      data,
      cMapUrl: `${VENDOR}pdfjs/cmaps/`,
      cMapPacked: true,
      standardFontDataUrl: `${VENDOR}pdfjs/standard_fonts/`,
      isEvalSupported: false
    });
    task.onPassword = (supply, reason) => {
      const again = reason === pdfjsLib.PasswordResponses.INCORRECT_PASSWORD;
      const password = prompt(`${file.name} is password protected.${again ? " That password was wrong." : ""} Enter its password:`);
      if (password === null) task.destroy();
      else supply(password);
    };
    try {
      return await task.promise;
    } catch (error) {
      if (error?.name === "PasswordException") throw new Error("The PDF is password protected and no password was given.");
      if (error?.name === "InvalidPDFException") throw new Error("The file is not a valid PDF or is damaged.");
      throw error;
    }
  }

  // "1-3, 5" -> [1,2,3,5]; empty -> all pages.
  function parsePageRange(spec, count) {
    const text = String(spec || "").trim();
    if (!text) return Array.from({ length: count }, (_, i) => i + 1);
    const pages = [];
    for (const part of text.split(/[,;\s]+/).filter(Boolean)) {
      const match = /^(\d*)\s*-\s*(\d*)$/.exec(part);
      let from;
      let to;
      if (match) {
        from = match[1] ? Number(match[1]) : 1;
        to = match[2] ? Number(match[2]) : count;
      } else if (/^\d+$/.test(part)) {
        from = to = Number(part);
      } else {
        throw new Error(`Page range "${part}" is not understood. Use e.g. 1-3, 5.`);
      }
      for (let n = Math.max(1, from); n <= Math.min(count, to); n += 1) if (!pages.includes(n)) pages.push(n);
    }
    if (!pages.length) throw new Error(`The page range selects no pages (the PDF has ${count}).`);
    return pages;
  }

  function toRuns(items) {
    const runs = [];
    for (const item of items) {
      if (typeof item.str !== "string") continue;
      const [a, b, c, d, x, y] = item.transform;
      const size = Math.hypot(c, d) || Math.hypot(a, b) || item.height || 10;
      runs.push({ str: item.str, x, y, w: item.width || 0, size, eol: item.hasEOL });
    }
    return runs;
  }

  function joinRun(line, run) {
    const gap = run.x - line.end;
    if (line.text && gap > run.size * 0.18 && !/\s$/.test(line.text) && !/^\s/.test(run.str)) {
      line.text += gap > run.size * 2 ? "    " : " ";
    }
    line.text += run.str;
    line.end = run.x + run.w;
  }

  // Lines in content-stream order: follows the PDF's own reading order, which keeps
  // multi-column layouts readable.
  function flowLines(items) {
    const lines = [];
    let line = null;
    for (const run of toRuns(items)) {
      const sameLine = line && Math.abs(run.y - line.y) <= Math.max(1.5, Math.min(line.size, run.size) * 0.45);
      if (!sameLine) {
        if (!run.str.trim()) continue;
        line = { text: "", y: run.y, x: run.x, size: run.size, end: run.x };
        lines.push(line);
      }
      if (run.str.trim()) line.size = Math.max(line.size, run.size);
      joinRun(line, run);
    }
    return lines.map(l => ({ text: l.text.replace(/\s+$/, ""), y: l.y, x: l.x, end: l.end, size: l.size })).filter(l => l.text.trim());
  }

  // Rows grouped by position and split into cells at wide gaps: suited to tables.
  function tableRows(items) {
    const runs = toRuns(items).filter(r => r.str.trim());
    runs.sort((p, q) => q.y - p.y || p.x - q.x);
    const rows = [];
    for (const run of runs) {
      const row = rows[rows.length - 1];
      if (row && Math.abs(row.y - run.y) <= Math.max(1.5, Math.min(row.size, run.size) * 0.45)) row.runs.push(run);
      else rows.push({ y: run.y, size: run.size, runs: [run] });
    }
    const cellRows = rows.map(row => {
      row.runs.sort((p, q) => p.x - q.x);
      const cells = [];
      let cell = null;
      for (const run of row.runs) {
        // Word spaces are ~0.25em (up to ~0.6em when justified); table gutters are wider.
        if (!cell || run.x - cell.end > run.size * 0.75) {
          cell = { x: run.x, text: "", end: run.x };
          cells.push(cell);
        }
        joinRun(cell, run);
      }
      return cells;
    });
    // Column bands: merge the horizontal extents of cells from rows that have several
    // cells, so left-, right- and centre-aligned values of one column share a band.
    const all = cellRows.flat();
    const left = Math.min(...all.map(c => c.x));
    const span = Math.max(...all.map(c => c.end)) - left || 1;
    const bands = [];
    cellRows.filter(cells => cells.length > 1).flat()
      .filter(c => c.end - c.x < span * 0.45)
      .sort((p, q) => p.x - q.x)
      .forEach(c => {
        const band = bands[bands.length - 1];
        if (band && c.x <= band.end + 1) band.end = Math.max(band.end, c.end);
        else bands.push({ x: c.x, end: c.end });
      });
    return cellRows.map(cells => {
      if (cells.length === 1 || !bands.length) return cells.map(c => c.text.trim());
      const out = [];
      for (const c of cells) {
        let best = 0;
        let bestScore = -Infinity;
        bands.forEach((band, i) => {
          const overlap = Math.min(band.end, c.end) - Math.max(band.x, c.x);
          const score = overlap > 0 ? overlap : -Math.abs(band.x - c.x);
          if (score > bestScore) { bestScore = score; best = i; }
        });
        while (out[best] !== undefined) best += 1;
        out[best] = c.text.trim();
      }
      return Array.from(out, v => v ?? "");
    });
  }

  async function readText(file, { pages: spec, onProgress } = {}) {
    const pdf = await openPdf(file);
    try {
      const numbers = parsePageRange(spec, pdf.numPages);
      const pages = [];
      for (const [i, n] of numbers.entries()) {
        onProgress?.(`page ${i + 1}/${numbers.length}`);
        const page = await pdf.getPage(n);
        const content = await page.getTextContent();
        pages.push({ number: n, lines: flowLines(content.items), rows: tableRows(content.items) });
        page.cleanup();
      }
      if (!pages.some(p => p.lines.length)) {
        throw new Error("This PDF has no text layer (it is probably scanned images). Convert it to PNG or JPEG instead, or run OCR first.");
      }
      return pages;
    } finally {
      pdf.destroy();
    }
  }

  // Groups lines into paragraphs and marks headings by font size.
  function paragraphs(pages) {
    const sizes = pages.flatMap(p => p.lines.map(l => Math.round(l.size)));
    const counts = new Map();
    sizes.forEach(s => counts.set(s, (counts.get(s) || 0) + 1));
    const body = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || 11;
    const out = [];
    pages.forEach((page, pageIdx) => {
      let current = null;
      let prev = null;
      const left = Math.min(...page.lines.map(l => l.x));
      const widest = Math.max(...page.lines.map(l => l.end - left));
      for (const line of page.lines) {
        const heading = line.size >= body * 1.6 ? 1 : line.size >= body * 1.3 ? 2 : line.size >= body * 1.12 && line.text.length < 90 ? 3 : 0;
        const gap = prev ? prev.y - line.y : 0;
        const breakHere = !current || heading || current.heading ||
          gap > Math.max(line.size, prev.size) * 1.75 || gap < -line.size ||
          Math.abs(line.size - prev.size) > 1.5 ||
          // Only lines that ran to (nearly) the right edge were wrapped mid-paragraph.
          prev.end - left < widest * 0.75 ||
          /[.:!?]$/.test(prev.text) && line.x > prev.x + line.size;
        if (breakHere) {
          current = { text: line.text.trim(), heading, pageBreakBefore: pageIdx > 0 && !out.some(p => p.page === pageIdx), page: pageIdx };
          out.push(current);
        } else if (/[A-Za-z]-$/.test(current.text) && /^[a-z]/.test(line.text.trim())) {
          current.text = current.text.slice(0, -1) + line.text.trim();
        } else {
          current.text += ` ${line.text.trim()}`;
        }
        prev = line;
      }
    });
    return out;
  }

  async function renderPages(file, { pages: spec, dpi = 150, mime = "image/png", quality = 0.92, onProgress } = {}) {
    const pdf = await openPdf(file);
    try {
      const numbers = parsePageRange(spec, pdf.numPages);
      const out = [];
      for (const [i, n] of numbers.entries()) {
        onProgress?.(`page ${i + 1}/${numbers.length}`);
        const page = await pdf.getPage(n);
        const base = page.getViewport({ scale: 1 });
        // Keep huge pages under ~40 megapixels so the canvas does not fail silently.
        const scale = Math.min(dpi / 72, Math.sqrt(40e6 / (base.width * base.height)));
        const viewport = page.getViewport({ scale });
        const canvas = document.createElement("canvas");
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        const ctx = canvas.getContext("2d");
        ctx.fillStyle = "#fff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvasContext: ctx, viewport, annotationMode: pdfjsLib.AnnotationMode.ENABLE_FORMS }).promise;
        const blob = await new Promise((resolve, reject) => canvas.toBlob(b => b ? resolve(b) : reject(new Error("The page image could not be encoded (too large?).")), mime, quality));
        out.push({ number: n, blob, width: base.width, height: base.height });
        canvas.width = canvas.height = 0;
        page.cleanup();
      }
      return { pages: out, count: pdf.numPages };
    } finally {
      pdf.destroy();
    }
  }

  // ---------- writing ----------

  function requirePdfLib() {
    if (!window.PDFLib) throw new Error("pdf-lib failed to load (apps/min-doc/vendor/pdf-lib).");
    return window.PDFLib;
  }

  const A4 = [595.28, 841.89];

  // blocks: [{ text, heading? }]. Uses Helvetica when the text fits its character set and
  // falls back to rendering the pages with the system font for other scripts (CJK etc.).
  async function textToPdf(blocks, title = "") {
    const { PDFDocument, StandardFonts, rgb } = requirePdfLib();
    const doc = await PDFDocument.create();
    if (title) doc.setTitle(title);
    const regular = await doc.embedFont(StandardFonts.Helvetica);
    const bold = await doc.embedFont(StandardFonts.HelveticaBold);
    // Helvetica only covers WinAnsi; line breaks are handled by wrap(), not the font.
    const all = blocks.map(b => b.text).join(" ").replace(/[\r\n\t]/g, " ");
    let encodable = true;
    try { regular.encodeText(all); bold.encodeText(all); } catch { encodable = false; }
    if (!encodable) return rasterTextPdf(doc, blocks);

    const margin = 56;
    const width = A4[0] - margin * 2;
    let page = null;
    let y = 0;
    const newPage = () => { page = doc.addPage(A4); y = A4[1] - margin; };
    newPage();
    for (const block of blocks) {
      const size = block.heading === 1 ? 20 : block.heading === 2 ? 16 : block.heading === 3 ? 13 : 11;
      const font = block.heading ? bold : regular;
      const leading = size * 1.35;
      if (block.pageBreakBefore && y < A4[1] - margin) newPage();
      for (const line of wrap(String(block.text).replace(/\t/g, "    "), text => font.widthOfTextAtSize(text, size), width)) {
        if (y - leading < margin) newPage();
        y -= leading;
        if (line) page.drawText(line, { x: margin, y, size, font, color: rgb(0.1, 0.1, 0.12) });
      }
      y -= block.heading ? size * 0.5 : size * 0.6;
    }
    return new Blob([await doc.save()], { type: "application/pdf" });
  }

  function wrap(text, measure, width) {
    const out = [];
    for (const raw of text.split(/\r?\n/)) {
      if (!raw.trim()) { out.push(""); continue; }
      let line = "";
      for (const word of raw.split(/(\s+)/)) {
        const next = line + word;
        if (measure(next) <= width || !line.trim()) {
          line = next;
          // A single word longer than the line is split by characters.
          while (measure(line) > width && line.length > 1) {
            let cut = line.length - 1;
            while (cut > 1 && measure(line.slice(0, cut)) > width) cut -= 1;
            out.push(line.slice(0, cut));
            line = line.slice(cut);
          }
        } else {
          out.push(line.trimEnd());
          line = word.trimStart();
        }
      }
      out.push(line.trimEnd());
    }
    return out;
  }

  async function rasterTextPdf(doc, blocks) {
    const scale = 2;
    const margin = 56;
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(A4[0] * scale);
    canvas.height = Math.round(A4[1] * scale);
    const ctx = canvas.getContext("2d");
    const family = 'system-ui, "Noto Sans", "Noto Sans CJK SC", "Microsoft YaHei", "PingFang SC", sans-serif';
    let y = margin;
    const flush = async () => {
      const png = await new Promise(resolve => canvas.toBlob(resolve, "image/png"));
      const image = await doc.embedPng(await png.arrayBuffer());
      doc.addPage(A4).drawImage(image, { x: 0, y: 0, width: A4[0], height: A4[1] });
    };
    const reset = () => { ctx.setTransform(scale, 0, 0, scale, 0, 0); ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, A4[0], A4[1]); ctx.fillStyle = "#1a1a1f"; ctx.textBaseline = "alphabetic"; y = margin; };
    reset();
    let dirty = false;
    for (const block of blocks) {
      const size = block.heading === 1 ? 20 : block.heading === 2 ? 16 : block.heading === 3 ? 13 : 11;
      ctx.font = `${block.heading ? "700 " : ""}${size}px ${family}`;
      const leading = size * 1.4;
      if (block.pageBreakBefore && dirty) { await flush(); reset(); dirty = false; }
      // Wrap by character so scripts without spaces still break.
      for (const line of wrapChars(String(block.text).replace(/\t/g, "    "), t => ctx.measureText(t).width, A4[0] - margin * 2)) {
        if (y + leading > A4[1] - margin) { await flush(); reset(); ctx.font = `${block.heading ? "700 " : ""}${size}px ${family}`; }
        y += leading;
        ctx.fillText(line, margin, y);
        dirty = true;
      }
      y += size * 0.6;
    }
    if (dirty || !doc.getPageCount()) await flush();
    return new Blob([await doc.save()], { type: "application/pdf" });
  }

  function wrapChars(text, measure, width) {
    const out = [];
    for (const raw of text.split(/\r?\n/)) {
      let line = "";
      for (const ch of raw) {
        if (measure(line + ch) > width && line) {
          const space = line.lastIndexOf(" ");
          if (space > line.length * 0.6) { out.push(line.slice(0, space)); line = line.slice(space + 1) + ch; }
          else { out.push(line); line = ch; }
        } else {
          line += ch;
        }
      }
      out.push(line);
    }
    return out;
  }

  // images: [{ bytes: ArrayBuffer, type: "png"|"jpeg", width, height }] (pixel sizes)
  async function imagesToPdf(images) {
    const { PDFDocument } = requirePdfLib();
    const doc = await PDFDocument.create();
    for (const img of images) {
      const embedded = img.type === "jpeg" ? await doc.embedJpg(img.bytes) : await doc.embedPng(img.bytes);
      // 96 px per inch -> points.
      const w = img.width * 0.75;
      const h = img.height * 0.75;
      doc.addPage([w, h]).drawImage(embedded, { x: 0, y: 0, width: w, height: h });
    }
    return new Blob([await doc.save()], { type: "application/pdf" });
  }

  async function mergePdfs(files) {
    const { PDFDocument } = requirePdfLib();
    const doc = await PDFDocument.create();
    for (const file of files) {
      const src = await PDFDocument.load(await file.arrayBuffer(), { ignoreEncryption: true });
      for (const page of await doc.copyPages(src, src.getPageIndices())) doc.addPage(page);
    }
    return new Blob([await doc.save()], { type: "application/pdf" });
  }

  window.CraftPdf = { readText, paragraphs, renderPages, textToPdf, imagesToPdf, mergePdfs, parsePageRange };
}());
