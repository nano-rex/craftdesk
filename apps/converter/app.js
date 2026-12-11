"use strict";

const IMAGE_IN = ["png", "jpeg", "webp", "bmp", "gif", "svg"];
const IMAGE_OUT = ["png", "jpeg", "webp", "bmp"];
const AUDIO_IN = ["mp3", "ogg", "flac", "wav", "m4a", "aac"];
const MIME = {
  png: "image/png", jpeg: "image/jpeg", webp: "image/webp", bmp: "image/bmp",
  pdf: "application/pdf", txt: "text/plain;charset=utf-8", html: "text/html;charset=utf-8",
  json: "application/json", csv: "text/csv;charset=utf-8", wav: "audio/wav", md: "text/markdown;charset=utf-8"
};

// Each route converts one source format to one or more targets. run() returns
// [{ name, blob }] where name is a suffix appended to the source file's stem.
const routes = [
  { from: IMAGE_IN, to: IMAGE_OUT, note: "Re-encodes the image in the browser.", run: imageToImage },
  { from: IMAGE_IN, to: ["pdf"], note: "One page per image; tick Combine for a single PDF.", run: imageToPdf },
  { from: ["pdf"], to: ["png", "jpeg", "webp"], note: "Renders each page at the chosen resolution.", run: pdfToImages },
  { from: ["pdf"], to: ["txt"], note: "Extracts the text layer, page by page.", run: pdfToTxt },
  { from: ["pdf"], to: ["md"], note: "Text with headings detected from font size.", run: pdfToMarkdown },
  { from: ["pdf"], to: ["html"], note: "Text with headings and paragraphs.", run: pdfToHtml },
  { from: ["pdf"], to: ["docx"], note: "Editable Word text: headings, paragraphs and page breaks.", run: pdfToDocx },
  { from: ["pdf"], to: ["xlsx"], note: "One sheet per page; text split into columns at wide gaps.", run: pdfToXlsx },
  { from: ["pdf"], to: ["csv"], note: "Rows and columns from the text positions.", run: pdfToCsv },
  { from: ["pdf"], to: ["json"], note: "Lines per page with font sizes.", run: pdfToJson },
  { from: ["pdf"], to: ["pptx"], note: "One slide per page, as a picture of the page.", run: pdfToPptx },
  { from: ["pdf"], to: ["pdf"], note: "Extracts the page range; tick Combine to merge PDFs.", run: pdfToPdf },
  { from: ["docx"], to: ["txt"], note: "Paragraph text from the Word document.", run: async file => [text("txt", docxText(await readDocx(file)))] },
  { from: ["docx"], to: ["html"], note: "Paragraphs and headings as HTML.", run: async file => [text("html", blocksToHtml(await readDocx(file), stem(file.name)))] },
  { from: ["docx"], to: ["pdf"], note: "Re-typesets the document text as a PDF.", run: async file => [{ name: ".pdf", blob: await CraftPdf.textToPdf(await readDocx(file), stem(file.name)) }] },
  { from: ["pptx"], to: ["txt"], note: "Text of every slide.", run: pptxToTxt },
  { from: ["xlsx"], to: ["csv"], note: "One CSV per sheet.", run: xlsxToCsv },
  { from: ["xlsx"], to: ["json"], note: "Rows as objects keyed by the header row.", run: xlsxToJson },
  { from: ["xlsx"], to: ["html"], note: "Each sheet as an HTML table.", run: xlsxToHtml },
  { from: ["csv"], to: ["json"], note: "Rows as objects keyed by the header row.", run: async file => [text("json", JSON.stringify(rowsToObjects(parseCsv(await file.text())), null, 2))] },
  { from: ["csv"], to: ["xlsx"], note: "Numbers become numeric cells.", run: async file => [{ name: ".xlsx", blob: CraftOffice.writeXlsx([{ name: stem(file.name), rows: parseCsv(await file.text()) }]) }] },
  { from: ["csv"], to: ["html"], note: "An HTML table.", run: async file => [text("html", tablesToHtml([{ name: stem(file.name), rows: parseCsv(await file.text()) }], stem(file.name)))] },
  { from: ["json"], to: ["csv"], note: "Array of objects or arrays to rows.", run: async file => [text("csv", "﻿" + toCsv(jsonRows(await readJson(file))))] },
  { from: ["json"], to: ["xlsx"], note: "Array of objects or arrays to a sheet.", run: async file => [{ name: ".xlsx", blob: CraftOffice.writeXlsx([{ name: stem(file.name), rows: jsonRows(await readJson(file)) }]) }] },
  { from: ["json"], to: ["txt"], note: "Pretty-printed JSON.", run: async file => [text("txt", JSON.stringify(await readJson(file), null, 2))] },
  { from: ["txt", "md"], to: ["html"], note: "Plain text in a simple HTML page.", run: async file => [text("html", textToHtml(await file.text(), stem(file.name)))] },
  { from: ["txt", "md"], to: ["pdf"], note: "A4 pages; other scripts (e.g. CJK) are drawn with the system font.", run: async file => [{ name: ".pdf", blob: await CraftPdf.textToPdf(plainBlocks(await file.text()), stem(file.name)) }] },
  { from: ["txt", "md"], to: ["docx"], note: "One Word paragraph per line.", run: async file => [{ name: ".docx", blob: CraftOffice.writeDocx(plainBlocks(await file.text())) }] },
  { from: ["txt"], to: ["json"], note: "Wraps the text in a JSON document.", run: async file => [text("json", JSON.stringify({ text: await file.text() }, null, 2))] },
  { from: ["html"], to: ["txt"], note: "Readable text from the markup.", run: async file => [text("txt", htmlToText(await file.text()))] },
  { from: ["html"], to: ["pdf"], note: "The page text as a PDF (no styling).", run: async file => [{ name: ".pdf", blob: await CraftPdf.textToPdf(htmlBlocks(await file.text()), stem(file.name)) }] },
  { from: ["html"], to: ["docx"], note: "Headings and paragraphs as Word text.", run: async file => [{ name: ".docx", blob: CraftOffice.writeDocx(htmlBlocks(await file.text())) }] },
  { from: AUDIO_IN, to: ["wav"], note: "Decodes the audio with the browser's codecs.", run: audioToWav }
];

// Shown in the matrix so people know what is not possible offline.
const unavailable = [
  ["doc", "Legacy Word .doc is a binary format: save it as DOCX first."],
  ["xls", "Legacy Excel .xls is a binary format: save it as XLSX first."],
  ["ppt", "Legacy PowerPoint .ppt is a binary format: save it as PPTX first."],
  ["mp4 / webm / mkv / mov", "Video transcoding needs a desktop tool such as FFmpeg."],
  ["wav to mp3", "Browsers have no MP3 encoder; use a desktop tool."]
];

const sources = [...new Set(routes.flatMap(r => r.from))];
const targets = [...new Set(routes.flatMap(r => r.to))];

const state = { files: [], outputs: [], busy: false };

const $ = selector => document.querySelector(selector);
const els = {
  fileInput: $("#fileInput"), pickButton: $("#pickButton"), dropzone: $("#dropzone"),
  fromFormat: $("#fromFormat"), toFormat: $("#toFormat"), swapButton: $("#swapButton"),
  convertForm: $("#convertForm"), convertButton: $("#convertButton"), clearButton: $("#clearButton"),
  downloadAllButton: $("#downloadAllButton"), fileList: $("#fileList"), resultList: $("#resultList"),
  fileTemplate: $("#fileTemplate"), resultTemplate: $("#resultTemplate"), matrixGrid: $("#matrixGrid"),
  searchInput: $("#searchInput"), engineStatus: $("#engineStatus"),
  pagesOption: $("#pagesOption"), pagesInput: $("#pagesInput"),
  dpiOption: $("#dpiOption"), dpiSelect: $("#dpiSelect"),
  qualityOption: $("#qualityOption"), qualityInput: $("#qualityInput"),
  combineOption: $("#combineOption"), combineInput: $("#combineInput")
};

init();

function init() {
  els.fromFormat.append(new Option("Auto-detect", "auto"));
  for (const fmt of sources) els.fromFormat.append(new Option(fmt.toUpperCase(), fmt));
  refreshTargets();
  renderMatrix();
  renderResults();
  bindEvents();
}

function bindEvents() {
  els.pickButton.addEventListener("click", () => els.fileInput.click());
  els.fileInput.addEventListener("change", event => { addFiles(event.target.files); event.target.value = ""; });
  els.clearButton.addEventListener("click", clearAll);
  els.swapButton.addEventListener("click", swapFormats);
  els.fromFormat.addEventListener("change", () => refreshTargets());
  els.toFormat.addEventListener("change", refreshOptions);
  els.convertForm.addEventListener("submit", event => { event.preventDefault(); convertQueuedFiles(); });
  els.downloadAllButton.addEventListener("click", downloadAll);
  els.searchInput.addEventListener("input", () => renderMatrix(els.searchInput.value));
  els.fileList.addEventListener("click", event => {
    const button = event.target.closest("[data-remove]");
    if (!button) return;
    state.files.splice(Number(button.dataset.remove), 1);
    renderFiles();
    refreshTargets();
  });
  els.matrixGrid.addEventListener("click", event => {
    const card = event.target.closest("[data-from]");
    if (!card) return;
    els.fromFormat.value = card.dataset.from;
    refreshTargets(card.dataset.to);
    els.convertForm.scrollIntoView({ behavior: "smooth", block: "center" });
  });

  for (const name of ["dragenter", "dragover"]) {
    els.dropzone.addEventListener(name, event => { event.preventDefault(); els.dropzone.classList.add("active"); });
  }
  for (const name of ["dragleave", "drop"]) {
    els.dropzone.addEventListener(name, event => { event.preventDefault(); els.dropzone.classList.remove("active"); });
  }
  els.dropzone.addEventListener("drop", event => addFiles(event.dataTransfer.files));
}

async function addFiles(fileList) {
  const incoming = [...fileList];
  if (!incoming.length) return;
  for (const file of incoming) state.files.push({ file, format: await detectFormat(file) });
  els.fromFormat.value = "auto";
  renderFiles();
  refreshTargets();
  setStatus(`${state.files.length} file${state.files.length === 1 ? "" : "s"} ready`);
}

function clearAll() {
  state.files = [];
  state.outputs.forEach(output => output.url && URL.revokeObjectURL(output.url));
  state.outputs = [];
  renderFiles();
  renderResults();
  refreshTargets();
  setStatus("Browser engines ready");
}

function swapFormats() {
  const from = activeSources()[0];
  const to = els.toFormat.value;
  if (!sources.includes(to)) { setStatus(`${to.toUpperCase()} cannot be an input`); return; }
  els.fromFormat.value = to;
  refreshTargets(from);
}

function activeSources() {
  if (els.fromFormat.value !== "auto") return [els.fromFormat.value];
  return [...new Set(state.files.map(f => f.format))];
}

function targetsFor(source) {
  return [...new Set(routes.filter(r => r.from.includes(source)).flatMap(r => r.to))];
}

// The output list only offers targets that every queued input can reach.
function refreshTargets(preferred) {
  const current = preferred || els.toFormat.value;
  const active = activeSources();
  let allowed = active.length ? targetsFor(active[0]) : targets;
  for (const source of active.slice(1)) allowed = allowed.filter(t => targetsFor(source).includes(t));
  els.toFormat.replaceChildren();
  for (const fmt of targets) {
    const option = new Option(fmt.toUpperCase(), fmt);
    option.disabled = !allowed.includes(fmt);
    els.toFormat.append(option);
  }
  // Keep the chosen target when it still works; otherwise pick the first one that changes format.
  const keep = allowed.includes(current) && (preferred || !(active.length === 1 && active[0] === current));
  els.toFormat.value = keep ? current : (allowed.find(t => !active.includes(t)) || allowed[0] || targets[0]);
  els.convertButton.disabled = !allowed.length;
  if (active.length && !allowed.length) setStatus("These files have no common output format");
  refreshOptions();
}

function refreshOptions() {
  const active = activeSources();
  const inputs = active.length ? active : [els.fromFormat.value];
  const target = els.toFormat.value;
  const fromPdf = inputs.includes("pdf");
  els.pagesOption.hidden = !fromPdf;
  els.dpiOption.hidden = !(fromPdf && ["png", "jpeg", "webp", "pptx"].includes(target));
  els.qualityOption.hidden = !["jpeg", "webp"].includes(target);
  els.combineOption.hidden = !(target === "pdf" && inputs.every(s => s === "pdf" || IMAGE_IN.includes(s)));
}

function renderFiles() {
  els.fileList.replaceChildren();
  state.files.forEach(({ file, format }, index) => {
    const node = els.fileTemplate.content.cloneNode(true);
    node.querySelector(".file-icon").textContent = (format || "?").toUpperCase().slice(0, 4);
    node.querySelector(".file-name").textContent = file.name;
    node.querySelector(".file-meta").textContent = `${readableSize(file.size)} • ${format ? format.toUpperCase() : "unsupported format"}`;
    node.querySelector(".remove-file").dataset.remove = index;
    els.fileList.append(node);
  });
}

function renderResults() {
  els.resultList.replaceChildren();
  for (const output of state.outputs) {
    const node = els.resultTemplate.content.cloneNode(true);
    const row = node.querySelector(".result-row");
    node.querySelector(".result-name").textContent = output.name;
    const link = node.querySelector(".download-link");
    if (output.error) {
      row.classList.add("error");
      node.querySelector(".result-meta").textContent = output.error;
      link.remove();
    } else {
      node.querySelector(".result-meta").textContent = readableSize(output.blob.size);
      link.href = output.url;
      link.download = output.name;
    }
    els.resultList.append(node);
  }
  els.downloadAllButton.disabled = !state.outputs.some(o => !o.error);
}

function renderMatrix(term = "") {
  const needle = term.trim().toLowerCase();
  els.matrixGrid.replaceChildren();
  for (const route of routes) {
    for (const from of route.from) {
      for (const to of route.to) {
        if (from === to && to !== "pdf") continue;
        const label = `${from} to ${to}`;
        if (needle && !`${label} ${route.note}`.toLowerCase().includes(needle)) continue;
        const item = document.createElement("button");
        item.type = "button";
        item.className = "conversion native";
        item.dataset.from = from;
        item.dataset.to = to;
        item.innerHTML = `<strong>${escapeHtml(label.toUpperCase())}</strong><span>offline</span><p>${escapeHtml(route.note)}</p>`;
        els.matrixGrid.append(item);
      }
    }
  }
  for (const [label, note] of unavailable) {
    if (needle && !`${label} ${note}`.toLowerCase().includes(needle)) continue;
    const item = document.createElement("article");
    item.className = "conversion planned";
    item.innerHTML = `<strong>${escapeHtml(label.toUpperCase())}</strong><span>not offline</span><p>${escapeHtml(note)}</p>`;
    els.matrixGrid.append(item);
  }
}

// ---------- conversion driver ----------

async function convertQueuedFiles() {
  if (state.busy) return;
  if (!state.files.length) { setStatus("Add files first"); return; }
  const target = els.toFormat.value;
  const options = {
    pages: els.pagesInput.value,
    dpi: Number(els.dpiSelect.value) || 150,
    quality: Math.min(1, Math.max(0.3, Number(els.qualityInput.value) / 100 || 0.92)),
    combine: !els.combineOption.hidden && els.combineInput.checked
  };
  state.busy = true;
  els.convertButton.disabled = true;
  let ok = 0;
  let failed = 0;
  try {
    const jobs = state.files.map(({ file, format }) => ({ file, source: els.fromFormat.value === "auto" ? format : els.fromFormat.value }));
    if (options.combine && jobs.length > 1) {
      const name = `${stem(jobs[0].file.name)}-combined.pdf`;
      setStatus(`Combining ${jobs.length} files`);
      try {
        pushOutput(name, await combineToPdf(jobs, options));
        ok += 1;
      } catch (error) {
        console.error(error);
        pushError(name, error);
        failed += 1;
      }
    } else {
      for (const [index, { file, source }] of jobs.entries()) {
        const prefix = `Converting ${index + 1}/${jobs.length}: ${file.name}`;
        setStatus(prefix);
        try {
          const route = source && routes.find(r => r.from.includes(source) && r.to.includes(target));
          if (!route) throw new Error(source ? `${source.toUpperCase()} to ${target.toUpperCase()} is not supported offline.` : "The file format was not recognised.");
          const ctx = { source, target, options, progress: message => setStatus(`${prefix} — ${message}`) };
          for (const result of await route.run(file, ctx)) pushOutput(stem(file.name) + result.name, result.blob);
          ok += 1;
        } catch (error) {
          console.error(error);
          pushError(file.name, error);
          failed += 1;
        }
        renderResults();
      }
    }
  } finally {
    state.busy = false;
    els.convertButton.disabled = false;
    renderResults();
  }
  setStatus(failed ? `Done: ${ok} converted, ${failed} failed` : `Done: ${ok} converted`);
}

function pushOutput(name, blob) {
  const taken = new Set(state.outputs.map(o => o.name));
  let unique = name;
  for (let n = 2; taken.has(unique); n += 1) unique = name.replace(/(\.[^.]+)?$/, ` (${n})$1`);
  state.outputs.push({ name: unique, blob, url: URL.createObjectURL(blob) });
}

function pushError(name, error) {
  state.outputs.push({ name, error: error?.message || String(error) });
}

async function combineToPdf(jobs, options) {
  if (jobs.every(j => j.source === "pdf")) return CraftPdf.mergePdfs(jobs.map(j => j.file));
  // Mixed images and PDFs: turn everything into page images, in queue order.
  const pages = [];
  for (const [i, { file, source }] of jobs.entries()) {
    setStatus(`Combining ${i + 1}/${jobs.length}: ${file.name}`);
    if (source === "pdf") {
      const { pages: rendered } = await CraftPdf.renderPages(file, { pages: options.pages, dpi: options.dpi, mime: "image/jpeg", quality: 0.9 });
      for (const page of rendered) pages.push({ bytes: await page.blob.arrayBuffer(), type: "jpeg", width: page.width / 0.75, height: page.height / 0.75 });
    } else if (IMAGE_IN.includes(source)) {
      pages.push(await imageForPdf(file, source));
    } else {
      throw new Error(`${file.name} is not an image or PDF.`);
    }
  }
  return CraftPdf.imagesToPdf(pages);
}

// ---------- route implementations ----------

function text(ext, content) {
  return { name: `.${ext}`, blob: new Blob([content], { type: MIME[ext] || "text/plain" }) };
}

async function loadImage(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    try {
      await img.decode();
    } catch {
      throw new Error("The image could not be decoded by this browser.");
    }
    // SVGs without width/height report 0; give them a usable size.
    const width = img.naturalWidth || 1024;
    const height = img.naturalHeight || 1024;
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    canvas.getContext("2d").drawImage(img, 0, 0, width, height);
    return canvas;
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function imageToImage(file, { target, options }) {
  let canvas = await loadImage(file);
  if (target === "jpeg" || target === "bmp") canvas = flatten(canvas);
  if (target === "bmp") return [{ name: ".bmp", blob: canvasToBmp(canvas) }];
  return [{ name: `.${target === "jpeg" ? "jpg" : target}`, blob: await canvasToBlob(canvas, MIME[target], options.quality) }];
}

// JPEG and BMP have no alpha channel: paint transparent areas white instead of black.
function flatten(canvas) {
  const out = document.createElement("canvas");
  out.width = canvas.width;
  out.height = canvas.height;
  const ctx = out.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.drawImage(canvas, 0, 0);
  return out;
}

function canvasToBmp(canvas) {
  const { width, height } = canvas;
  const pixels = canvas.getContext("2d").getImageData(0, 0, width, height).data;
  const stride = Math.ceil((width * 3) / 4) * 4;
  const buffer = new ArrayBuffer(54 + stride * height);
  const view = new DataView(buffer);
  view.setUint16(0, 0x4d42, true);
  view.setUint32(2, buffer.byteLength, true);
  view.setUint32(10, 54, true);
  view.setUint32(14, 40, true);
  view.setInt32(18, width, true);
  view.setInt32(22, height, true);
  view.setUint16(26, 1, true);
  view.setUint16(28, 24, true);
  view.setUint32(34, stride * height, true);
  const bytes = new Uint8Array(buffer);
  for (let y = 0; y < height; y += 1) {
    const row = 54 + (height - 1 - y) * stride;
    for (let x = 0; x < width; x += 1) {
      const src = (y * width + x) * 4;
      bytes[row + x * 3] = pixels[src + 2];
      bytes[row + x * 3 + 1] = pixels[src + 1];
      bytes[row + x * 3 + 2] = pixels[src];
    }
  }
  return new Blob([buffer], { type: "image/bmp" });
}

async function imageForPdf(file, source) {
  const canvas = await loadImage(file);
  if (source === "jpeg") return { bytes: await file.arrayBuffer(), type: "jpeg", width: canvas.width, height: canvas.height };
  const blob = await canvasToBlob(canvas, "image/png");
  return { bytes: await blob.arrayBuffer(), type: "png", width: canvas.width, height: canvas.height };
}

async function imageToPdf(file, { source }) {
  return [{ name: ".pdf", blob: await CraftPdf.imagesToPdf([await imageForPdf(file, source)]) }];
}

async function pdfToImages(file, { target, options, progress }) {
  const { pages, count } = await CraftPdf.renderPages(file, { pages: options.pages, dpi: options.dpi, mime: MIME[target], quality: options.quality, onProgress: progress });
  const ext = target === "jpeg" ? "jpg" : target;
  if (count === 1) return [{ name: `.${ext}`, blob: pages[0].blob }];
  const digits = String(count).length;
  return pages.map(page => ({ name: `-p${String(page.number).padStart(digits, "0")}.${ext}`, blob: page.blob }));
}

async function pdfText(file, { options, progress }) {
  return CraftPdf.readText(file, { pages: options.pages, onProgress: progress });
}

async function pdfToTxt(file, ctx) {
  const pages = await pdfText(file, ctx);
  return [text("txt", pages.map(p => p.lines.map(l => l.text).join("\n")).join("\n\n"))];
}

async function pdfToMarkdown(file, ctx) {
  const blocks = CraftPdf.paragraphs(await pdfText(file, ctx));
  return [text("md", blocks.map(b => (b.heading ? `${"#".repeat(b.heading)} ` : "") + b.text).join("\n\n") + "\n")];
}

async function pdfToHtml(file, ctx) {
  return [text("html", blocksToHtml(CraftPdf.paragraphs(await pdfText(file, ctx)), stem(file.name)))];
}

async function pdfToDocx(file, ctx) {
  return [{ name: ".docx", blob: CraftOffice.writeDocx(CraftPdf.paragraphs(await pdfText(file, ctx))) }];
}

async function pdfToXlsx(file, ctx) {
  const pages = await pdfText(file, ctx);
  return [{ name: ".xlsx", blob: CraftOffice.writeXlsx(pages.map(p => ({ name: `Page ${p.number}`, rows: p.rows }))) }];
}

async function pdfToCsv(file, ctx) {
  const pages = await pdfText(file, ctx);
  return [text("csv", "﻿" + toCsv(pages.flatMap(p => p.rows)))];
}

async function pdfToJson(file, ctx) {
  const pages = await pdfText(file, ctx);
  const data = { file: file.name, pages: pages.map(p => ({ page: p.number, lines: p.lines.map(l => ({ text: l.text, size: Math.round(l.size * 10) / 10 })) })) };
  return [text("json", JSON.stringify(data, null, 2))];
}

async function pdfToPptx(file, { options, progress }) {
  const { pages } = await CraftPdf.renderPages(file, { pages: options.pages, dpi: options.dpi, mime: "image/png", onProgress: progress });
  const slides = [];
  for (const page of pages) slides.push({ png: new Uint8Array(await page.blob.arrayBuffer()), width: page.width, height: page.height });
  return [{ name: ".pptx", blob: CraftOffice.writePptx(slides) }];
}

async function pdfToPdf(file, { options }) {
  const { PDFDocument } = window.PDFLib;
  const src = await PDFDocument.load(await file.arrayBuffer(), { ignoreEncryption: true });
  const numbers = CraftPdf.parsePageRange(options.pages, src.getPageCount());
  const doc = await PDFDocument.create();
  for (const page of await doc.copyPages(src, numbers.map(n => n - 1))) doc.addPage(page);
  const range = options.pages.trim();
  const suffix = range ? `-pages-${range.replace(/[^\d-]+/g, "_")}` : "-copy";
  return [{ name: `${suffix}.pdf`, blob: new Blob([await doc.save()], { type: "application/pdf" }) }];
}

async function readDocx(file) {
  return CraftOffice.readDocx(await file.arrayBuffer());
}

function docxText(paragraphs) {
  return paragraphs.map(p => p.text).join("\n");
}

async function pptxToTxt(file) {
  const slides = await CraftOffice.readPptx(await file.arrayBuffer());
  return [text("txt", slides.map(s => `--- Slide ${s.number} ---\n${s.lines.join("\n")}`).join("\n\n"))];
}

async function xlsxToCsv(file) {
  const sheets = await CraftOffice.readXlsx(await file.arrayBuffer());
  if (sheets.length === 1) return [text("csv", "﻿" + toCsv(sheets[0].rows))];
  return sheets.map(sheet => ({ ...text("csv", "﻿" + toCsv(sheet.rows)), name: `-${safeName(sheet.name)}.csv` }));
}

async function xlsxToJson(file) {
  const sheets = await CraftOffice.readXlsx(await file.arrayBuffer());
  const data = sheets.length === 1 ? rowsToObjects(sheets[0].rows) : Object.fromEntries(sheets.map(s => [s.name, rowsToObjects(s.rows)]));
  return [text("json", JSON.stringify(data, null, 2))];
}

async function xlsxToHtml(file) {
  return [text("html", tablesToHtml(await CraftOffice.readXlsx(await file.arrayBuffer()), stem(file.name)))];
}

async function audioToWav(file, { progress }) {
  progress("decoding audio");
  const ctx = new OfflineAudioContext(1, 1, 44100);
  let audio;
  try {
    audio = await ctx.decodeAudioData(await file.arrayBuffer());
  } catch {
    throw new Error("This browser cannot decode that audio file.");
  }
  const channels = audio.numberOfChannels;
  const frames = audio.length;
  const dataSize = frames * channels * 2;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);
  const writeStr = (offset, s) => [...s].forEach((ch, i) => view.setUint8(offset + i, ch.charCodeAt(0)));
  writeStr(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, audio.sampleRate, true);
  view.setUint32(28, audio.sampleRate * channels * 2, true);
  view.setUint16(32, channels * 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, dataSize, true);
  const data = Array.from({ length: channels }, (_, c) => audio.getChannelData(c));
  let offset = 44;
  for (let i = 0; i < frames; i += 1) {
    for (let c = 0; c < channels; c += 1) {
      const sample = Math.max(-1, Math.min(1, data[c][i]));
      view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
      offset += 2;
    }
  }
  return [{ name: ".wav", blob: new Blob([buffer], { type: "audio/wav" }) }];
}

// ---------- text helpers ----------

function plainBlocks(content) {
  return content.replace(/^﻿/, "").replace(/\r\n?/g, "\n").split("\n").map(line => {
    const md = /^(#{1,3})\s+(.*)$/.exec(line);
    return md ? { text: md[2], heading: md[1].length } : { text: line, heading: 0 };
  });
}

function htmlBlocks(html) {
  const doc = new DOMParser().parseFromString(html, "text/html");
  doc.querySelectorAll("script, style, noscript, template").forEach(el => el.remove());
  const blocks = [];
  const selector = "h1, h2, h3, h4, h5, h6, p, li, pre, blockquote, td, th, dt, dd, figcaption";
  for (const el of doc.body?.querySelectorAll(selector) || []) {
    if (el.parentElement?.closest(selector)) continue;
    const content = (el.tagName === "PRE" ? el.textContent : el.textContent.replace(/\s+/g, " ")).trim();
    if (!content) continue;
    const level = /^H([1-6])$/.exec(el.tagName);
    blocks.push({ text: el.tagName === "LI" ? `• ${content}` : content, heading: level ? Math.min(3, Number(level[1])) : 0 });
  }
  if (!blocks.length) {
    const fallback = (doc.body?.innerText ?? doc.body?.textContent ?? "").trim();
    blocks.push(...plainBlocks(fallback));
  }
  return blocks;
}

function htmlToText(html) {
  return htmlBlocks(html).map(b => b.text).join("\n\n");
}

function blocksToHtml(blocks, title) {
  const body = blocks.map(b => {
    if (!b.text.trim()) return "";
    const tag = b.heading ? `h${b.heading}` : "p";
    return `${b.pageBreakBefore ? '<hr class="page-break">\n' : ""}<${tag}>${escapeHtml(b.text).replace(/\n/g, "<br>")}</${tag}>`;
  }).filter(Boolean).join("\n");
  return htmlPage(title, body, "body{max-width:46rem;margin:2rem auto;padding:0 1rem;font:16px/1.6 system-ui,sans-serif;color:#222}hr.page-break{border:0;border-top:1px dashed #bbb;margin:2rem 0}");
}

function tablesToHtml(sheets, title) {
  const body = sheets.map(sheet => {
    const rows = sheet.rows.map((row, r) => `<tr>${row.map(cell => `<${r ? "td" : "th"}>${escapeHtml(cell ?? "")}</${r ? "td" : "th"}>`).join("")}</tr>`).join("\n");
    return `<h2>${escapeHtml(sheet.name)}</h2>\n<table>\n${rows}\n</table>`;
  }).join("\n");
  return htmlPage(title, body, "body{margin:2rem;font:14px/1.4 system-ui,sans-serif}table{border-collapse:collapse;margin-bottom:2rem}th,td{border:1px solid #ccc;padding:4px 8px;text-align:left;vertical-align:top}th{background:#f3f4f6}");
}

function textToHtml(content, title) {
  return htmlPage(title, `<pre>${escapeHtml(content)}</pre>`, "body{margin:2rem;font:15px/1.5 system-ui,sans-serif}pre{white-space:pre-wrap;font:inherit}");
}

function htmlPage(title, body, css) {
  return `<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>${escapeHtml(title)}</title>\n<style>${css}</style>\n</head>\n<body>\n${body}\n</body>\n</html>\n`;
}

// RFC 4180 CSV including quoted newlines; detects , ; or tab as the delimiter.
function parseCsv(content) {
  const src = content.replace(/^﻿/, "");
  const newline = src.search(/\r?\n/);
  const firstLine = newline < 0 ? src : src.slice(0, newline);
  const delimiter = [",", ";", "\t"].map(d => [d, firstLine.split(d).length]).sort((a, b) => b[1] - a[1])[0][0];
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    if (quoted) {
      if (ch === "\"" && src[i + 1] === "\"") { field += "\""; i += 1; }
      else if (ch === "\"") quoted = false;
      else field += ch;
    } else if (ch === "\"" && !field) {
      quoted = true;
    } else if (ch === delimiter) {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  return rows;
}

function toCsv(rows) {
  return rows.map(row => row.map(csvEscape).join(",")).join("\r\n") + "\r\n";
}

function csvEscape(value) {
  const str = value == null ? "" : typeof value === "object" ? JSON.stringify(value) : String(value);
  return /[",\n\r]/.test(str) ? `"${str.replaceAll("\"", "\"\"")}"` : str;
}

function rowsToObjects(rows) {
  const [header = [], ...body] = rows.filter(row => row.some(cell => String(cell ?? "").trim()));
  const width = Math.max(header.length, ...body.map(row => row.length));
  const keys = Array.from({ length: width }, (_, i) => String(header[i] ?? "").trim() || `column${i + 1}`);
  return body.map(row => Object.fromEntries(keys.map((key, i) => [key, row[i] ?? ""])));
}

function jsonRows(value) {
  const list = Array.isArray(value) ? value : Array.isArray(value?.data) ? value.data : [value];
  if (list.length && list.every(Array.isArray)) return list;
  const isObj = item => item && typeof item === "object" && !Array.isArray(item);
  const headers = [...new Set(list.flatMap(item => isObj(item) ? Object.keys(item) : ["value"]))];
  return [headers, ...list.map(item => headers.map(h => isObj(item) ? item[h] ?? "" : h === "value" ? item : ""))];
}

async function readJson(file) {
  try {
    return JSON.parse((await file.text()).replace(/^﻿/, ""));
  } catch (error) {
    throw new Error(`Invalid JSON: ${error.message}`);
  }
}

function escapeHtml(value) {
  return String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll("\"", "&quot;").replaceAll("'", "&#39;");
}

// ---------- files ----------

const ALIASES = { jpg: "jpeg", jpe: "jpeg", jfif: "jpeg", htm: "html", xhtml: "html", text: "txt", log: "txt", markdown: "md", tsv: "csv", oga: "ogg", opus: "ogg" };

// Trusts the file's bytes over its name, so a mislabelled PDF or DOCX still converts.
async function detectFormat(file) {
  const ext = file.name.includes(".") ? file.name.split(".").pop().toLowerCase() : "";
  const byExt = ALIASES[ext] || ext;
  const head = new Uint8Array(await file.slice(0, 1024).arrayBuffer());
  const ascii = String.fromCharCode(...head.subarray(0, 16));
  let sniffed = "";
  if (String.fromCharCode(...head).includes("%PDF-")) sniffed = "pdf";
  else if (ascii.startsWith("\x89PNG")) sniffed = "png";
  else if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) sniffed = "jpeg";
  else if (ascii.startsWith("GIF8")) sniffed = "gif";
  else if (ascii.startsWith("RIFF") && ascii.slice(8, 12) === "WEBP") sniffed = "webp";
  else if (ascii.startsWith("PK\x03\x04")) sniffed = await sniffOffice(file);
  if (sniffed) return sniffed;
  if (["doc", "xls", "ppt"].includes(byExt)) return byExt;
  return sources.includes(byExt) ? byExt : "";
}

async function sniffOffice(file) {
  try {
    const zip = await CraftOffice.readZip(await file.arrayBuffer());
    if (zip.has("word/document.xml")) return "docx";
    if (zip.has("xl/workbook.xml")) return "xlsx";
    if (zip.has("ppt/presentation.xml")) return "pptx";
  } catch { /* not a readable zip */ }
  return "";
}

function stem(name) {
  const index = name.lastIndexOf(".");
  return index > 0 ? name.slice(0, index) : name;
}

function safeName(name) {
  return String(name).replace(/[\\/:*?"<>|]+/g, "_").trim() || "sheet";
}

function canvasToBlob(canvas, mime, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("The image could not be encoded.")), mime, quality);
  });
}

function readableSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB"];
  let size = bytes / 1024;
  let unit = 0;
  while (size >= 1024 && unit < units.length - 1) { size /= 1024; unit += 1; }
  return `${size.toFixed(size >= 10 ? 1 : 2)} ${units[unit]}`;
}

function setStatus(message) {
  els.engineStatus.textContent = message;
}

// Browsers block a burst of downloads, so more than one output is packed into a ZIP.
async function downloadAll() {
  const ready = state.outputs.filter(o => !o.error);
  if (!ready.length) return;
  if (ready.length === 1) { triggerDownload(ready[0].url, ready[0].name); return; }
  setStatus("Packing ZIP");
  const files = [];
  for (const output of ready) files.push({ name: output.name, data: new Uint8Array(await output.blob.arrayBuffer()) });
  const url = URL.createObjectURL(CraftOffice.writeZip(files));
  triggerDownload(url, "craftdesk-converted.zip");
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  setStatus(`Zipped ${ready.length} files`);
}

function triggerDownload(url, name) {
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
}
