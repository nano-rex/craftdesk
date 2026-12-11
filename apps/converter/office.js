// Minimal ZIP + Office Open XML (DOCX, XLSX, PPTX) readers and writers.
// Everything runs in the browser: ZIP entries are inflated with DecompressionStream and
// written uncompressed ("stored"), which every Office suite accepts.
(function () {
  "use strict";

  const encoder = new TextEncoder();
  const decoder = new TextDecoder();

  // ---------- ZIP ----------

  const CRC_TABLE = (() => {
    const table = new Uint32Array(256);
    for (let n = 0; n < 256; n += 1) {
      let c = n;
      for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[n] = c >>> 0;
    }
    return table;
  })();

  function crc32(bytes) {
    let crc = 0xffffffff;
    for (let i = 0; i < bytes.length; i += 1) crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
    return (crc ^ 0xffffffff) >>> 0;
  }

  async function inflateRaw(bytes) {
    if (typeof DecompressionStream === "undefined") {
      throw new Error("This browser cannot unpack compressed Office files (DecompressionStream is missing).");
    }
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  async function readZip(buffer) {
    const bytes = new Uint8Array(buffer);
    const view = new DataView(buffer);
    let eocd = -1;
    for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i -= 1) {
      if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error("Not a valid Office file (ZIP directory not found).");
    const count = view.getUint16(eocd + 10, true);
    let pos = view.getUint32(eocd + 16, true);
    const entries = new Map();
    for (let n = 0; n < count; n += 1) {
      if (view.getUint32(pos, true) !== 0x02014b50) break;
      const method = view.getUint16(pos + 10, true);
      const compSize = view.getUint32(pos + 20, true);
      const nameLen = view.getUint16(pos + 28, true);
      const extraLen = view.getUint16(pos + 30, true);
      const commentLen = view.getUint16(pos + 32, true);
      const local = view.getUint32(pos + 42, true);
      const name = decoder.decode(bytes.subarray(pos + 46, pos + 46 + nameLen));
      const dataStart = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
      entries.set(name, { method, data: bytes.subarray(dataStart, dataStart + compSize) });
      pos += 46 + nameLen + extraLen + commentLen;
    }
    return {
      names: [...entries.keys()],
      has: name => entries.has(name),
      async bytes(name) {
        const entry = entries.get(name);
        if (!entry) throw new Error(`Missing part ${name}.`);
        if (entry.method === 0) return entry.data;
        if (entry.method === 8) return inflateRaw(entry.data);
        throw new Error(`Unsupported ZIP compression method ${entry.method}.`);
      },
      async text(name) {
        return decoder.decode(await this.bytes(name));
      },
      async xml(name) {
        return parseXml(await this.text(name));
      }
    };
  }

  // files: [{ name, data: string | Uint8Array }]
  function writeZip(files, mime = "application/zip") {
    const chunks = [];
    const central = [];
    let offset = 0;
    const now = new Date();
    const dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
    const dosDate = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
    for (const file of files) {
      const name = encoder.encode(file.name);
      const data = typeof file.data === "string" ? encoder.encode(file.data) : file.data;
      const crc = crc32(data);
      const local = new DataView(new ArrayBuffer(30));
      local.setUint32(0, 0x04034b50, true);
      local.setUint16(4, 20, true);
      local.setUint16(6, 0x0800, true);
      local.setUint16(8, 0, true);
      local.setUint16(10, dosTime, true);
      local.setUint16(12, dosDate, true);
      local.setUint32(14, crc, true);
      local.setUint32(18, data.length, true);
      local.setUint32(22, data.length, true);
      local.setUint16(26, name.length, true);
      chunks.push(new Uint8Array(local.buffer), name, data);

      const dir = new DataView(new ArrayBuffer(46));
      dir.setUint32(0, 0x02014b50, true);
      dir.setUint16(4, 20, true);
      dir.setUint16(6, 20, true);
      dir.setUint16(8, 0x0800, true);
      dir.setUint16(12, dosTime, true);
      dir.setUint16(14, dosDate, true);
      dir.setUint32(16, crc, true);
      dir.setUint32(20, data.length, true);
      dir.setUint32(24, data.length, true);
      dir.setUint16(28, name.length, true);
      dir.setUint32(42, offset, true);
      central.push(new Uint8Array(dir.buffer), name);
      offset += 30 + name.length + data.length;
    }
    const centralSize = central.reduce((sum, part) => sum + part.length, 0);
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, files.length, true);
    end.setUint16(10, files.length, true);
    end.setUint32(12, centralSize, true);
    end.setUint32(16, offset, true);
    return new Blob([...chunks, ...central, new Uint8Array(end.buffer)], { type: mime });
  }

  // ---------- XML helpers ----------

  function parseXml(text) {
    const doc = new DOMParser().parseFromString(text, "application/xml");
    if (doc.getElementsByTagName("parsererror").length) throw new Error("The file contains malformed XML.");
    return doc;
  }

  function byTag(node, local) {
    return [...node.getElementsByTagNameNS("*", local)];
  }

  function esc(value) {
    return String(value)
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g, "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll("\"", "&quot;");
  }

  const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
  const REL_NS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const PKG_REL_NS = "http://schemas.openxmlformats.org/package/2006/relationships";

  function relsXml(rels) {
    return XML_HEAD + `<Relationships xmlns="${PKG_REL_NS}">` +
      rels.map(([id, type, target]) => `<Relationship Id="${id}" Type="${REL_NS}/${type}" Target="${target}"/>`).join("") +
      "</Relationships>";
  }

  function resolveTarget(base, target) {
    if (target.startsWith("/")) return target.slice(1);
    const parts = base.split("/").slice(0, -1);
    for (const piece of target.split("/")) {
      if (piece === "..") parts.pop();
      else if (piece !== ".") parts.push(piece);
    }
    return parts.join("/");
  }

  async function readRels(zip, partName) {
    const slash = partName.lastIndexOf("/");
    const relsName = `${partName.slice(0, slash + 1)}_rels/${partName.slice(slash + 1)}.rels`;
    const map = new Map();
    if (!zip.has(relsName)) return map;
    for (const rel of byTag(await zip.xml(relsName), "Relationship")) {
      map.set(rel.getAttribute("Id"), resolveTarget(partName, rel.getAttribute("Target")));
    }
    return map;
  }

  // ---------- DOCX ----------

  // Returns [{ text, heading: 0..3 }]
  async function readDocx(buffer) {
    const zip = await readZip(buffer);
    if (!zip.has("word/document.xml")) throw new Error("This ZIP file is not a Word document.");
    const doc = await zip.xml("word/document.xml");
    const body = byTag(doc, "body")[0] || doc.documentElement;
    const paragraphs = [];
    for (const p of byTag(body, "p")) {
      let text = "";
      const walk = node => {
        for (const child of node.childNodes) {
          if (child.nodeType !== 1) continue;
          const name = child.localName;
          if (name === "t") text += child.textContent;
          else if (name === "tab") text += "\t";
          else if (name === "br" || name === "cr") text += "\n";
          else if (name === "p" || name === "pPr" || name === "rPr" || name === "instrText" || name === "delText") continue;
          else walk(child);
        }
      };
      walk(p);
      const style = byTag(p, "pStyle")[0]?.getAttribute("w:val") || "";
      const level = /heading\s*([1-3])|^([1-3])$/i.exec(style.replace(/^Heading/i, "heading "));
      const heading = /title/i.test(style) ? 1 : level ? Number(level[1] || level[2]) : 0;
      paragraphs.push({ text, heading });
    }
    return paragraphs;
  }

  // paragraphs: [{ text, heading?, pageBreakBefore? }]
  function writeDocx(paragraphs) {
    const sizes = { 1: 40, 2: 32, 3: 28 };
    const body = paragraphs.map(par => {
      const pPr = [];
      if (par.pageBreakBefore) pPr.push("<w:pageBreakBefore/>");
      pPr.push(`<w:spacing w:after="${par.heading ? 120 : 160}"/>`);
      const rPr = par.heading ? `<w:rPr><w:b/><w:sz w:val="${sizes[par.heading] || 28}"/></w:rPr>` : "";
      const runs = String(par.text).split("\n").map((line, i) => {
        const pieces = line.split("\t").map((piece, j) => (j ? "<w:tab/>" : "") + (piece ? `<w:t xml:space="preserve">${esc(piece)}</w:t>` : "")).join("");
        return (i ? "<w:br/>" : "") + pieces;
      }).join("");
      return `<w:p><w:pPr>${pPr.join("")}</w:pPr><w:r>${rPr}${runs}</w:r></w:p>`;
    }).join("");
    const document = XML_HEAD +
      '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' + body +
      '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr>' +
      "</w:body></w:document>";
    return writeZip([
      { name: "[Content_Types].xml", data: XML_HEAD + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>' },
      { name: "_rels/.rels", data: relsXml([["rId1", "officeDocument", "word/document.xml"]]) },
      { name: "word/document.xml", data: document }
    ], "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
  }

  // ---------- XLSX ----------

  function columnIndex(ref) {
    let n = 0;
    for (const ch of ref.replace(/[^A-Z]/gi, "").toUpperCase()) n = n * 26 + ch.charCodeAt(0) - 64;
    return n - 1;
  }

  function columnName(index) {
    let name = "";
    for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
    return name;
  }

  // Returns [{ name, rows: string[][] }]
  async function readXlsx(buffer) {
    const zip = await readZip(buffer);
    if (!zip.has("xl/workbook.xml")) throw new Error("This ZIP file is not an Excel workbook.");
    const shared = [];
    if (zip.has("xl/sharedStrings.xml")) {
      for (const si of byTag(await zip.xml("xl/sharedStrings.xml"), "si")) {
        shared.push(byTag(si, "t").filter(t => t.parentNode.localName !== "rPh").map(t => t.textContent).join(""));
      }
    }
    const rels = await readRels(zip, "xl/workbook.xml");
    const workbook = await zip.xml("xl/workbook.xml");
    const sheets = [];
    for (const sheet of byTag(workbook, "sheet")) {
      const rid = sheet.getAttributeNS(REL_NS, "id") || sheet.getAttribute("r:id");
      const path = rels.get(rid);
      if (!path || !zip.has(path)) continue;
      const rows = [];
      for (const row of byTag(await zip.xml(path), "row")) {
        const rowIndex = Number(row.getAttribute("r") || rows.length + 1) - 1;
        const cells = [];
        let next = 0;
        for (const c of byTag(row, "c")) {
          const ref = c.getAttribute("r");
          const col = ref ? columnIndex(ref) : next;
          next = col + 1;
          const type = c.getAttribute("t");
          const v = byTag(c, "v")[0]?.textContent ?? "";
          let value;
          if (type === "s") value = shared[Number(v)] ?? "";
          else if (type === "inlineStr") value = byTag(c, "t").map(t => t.textContent).join("");
          else if (type === "b") value = v === "1" ? "TRUE" : "FALSE";
          else if (type === "str" || type === "e" || v === "" || !Number.isFinite(Number(v))) value = v;
          else value = Number(v);
          cells[col] = value;
        }
        rows[rowIndex] = Array.from(cells, cell => cell ?? "");
      }
      sheets.push({ name: sheet.getAttribute("name") || `Sheet${sheets.length + 1}`, rows: Array.from(rows, row => row ?? []) });
    }
    if (!sheets.length) throw new Error("The workbook has no readable sheets.");
    return sheets;
  }

  // sheets: [{ name, rows: (string|number)[][] }]
  function writeXlsx(sheets) {
    const used = new Set();
    const names = sheets.map((sheet, i) => {
      let base = String(sheet.name || `Sheet${i + 1}`).replace(/[\\/?*[\]:]/g, " ").trim().slice(0, 31) || `Sheet${i + 1}`;
      let name = base;
      for (let n = 2; used.has(name.toLowerCase()); n += 1) name = `${base.slice(0, 28)} ${n}`;
      used.add(name.toLowerCase());
      return name;
    });
    const files = [
      { name: "[Content_Types].xml", data: XML_HEAD + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
        sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("") + "</Types>" },
      { name: "_rels/.rels", data: relsXml([["rId1", "officeDocument", "xl/workbook.xml"]]) },
      { name: "xl/workbook.xml", data: XML_HEAD + `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${REL_NS}"><sheets>` +
        names.map((name, i) => `<sheet name="${esc(name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("") + "</sheets></workbook>" },
      { name: "xl/_rels/workbook.xml.rels", data: relsXml(sheets.map((_, i) => [`rId${i + 1}`, "worksheet", `worksheets/sheet${i + 1}.xml`])) }
    ];
    sheets.forEach((sheet, i) => {
      const rows = sheet.rows.map((row, r) => `<row r="${r + 1}">` + row.map((value, c) => {
        if (value === "" || value == null) return "";
        const ref = columnName(c) + (r + 1);
        const text = String(value).trim();
        const numeric = typeof value === "number"
          ? Number.isFinite(value)
          : /^-?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(text) && text.length < 16 && !/^-?0\d/.test(text);
        if (numeric) return `<c r="${ref}"><v>${Number(text)}</v></c>`;
        return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${esc(String(value))}</t></is></c>`;
      }).join("") + "</row>").join("");
      files.push({ name: `xl/worksheets/sheet${i + 1}.xml`, data: XML_HEAD + `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rows}</sheetData></worksheet>` });
    });
    return writeZip(files, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  }

  // ---------- PPTX ----------

  // Returns [{ number, lines: string[] }]
  async function readPptx(buffer) {
    const zip = await readZip(buffer);
    if (!zip.has("ppt/presentation.xml")) throw new Error("This ZIP file is not a PowerPoint presentation.");
    const rels = await readRels(zip, "ppt/presentation.xml");
    const pres = await zip.xml("ppt/presentation.xml");
    const slides = [];
    for (const id of byTag(pres, "sldId")) {
      const path = rels.get(id.getAttributeNS(REL_NS, "id") || id.getAttribute("r:id"));
      if (!path || !zip.has(path)) continue;
      const lines = byTag(await zip.xml(path), "p")
        .filter(p => p.namespaceURI?.includes("drawingml"))
        .map(p => byTag(p, "t").map(t => t.textContent).join(""))
        .filter(line => line.trim());
      slides.push({ number: slides.length + 1, lines });
    }
    return slides;
  }

  const THEME = XML_HEAD + '<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Craftdesk"><a:themeElements>' +
    '<a:clrScheme name="Craftdesk"><a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1><a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="1F2937"/></a:dk2><a:lt2><a:srgbClr val="F3F4F6"/></a:lt2>' +
    '<a:accent1><a:srgbClr val="087F7A"/></a:accent1><a:accent2><a:srgbClr val="D95C3A"/></a:accent2><a:accent3><a:srgbClr val="3157A4"/></a:accent3><a:accent4><a:srgbClr val="B7791F"/></a:accent4><a:accent5><a:srgbClr val="23754A"/></a:accent5><a:accent6><a:srgbClr val="7C3AED"/></a:accent6>' +
    '<a:hlink><a:srgbClr val="0563C1"/></a:hlink><a:folHlink><a:srgbClr val="954F72"/></a:folHlink></a:clrScheme>' +
    '<a:fontScheme name="Craftdesk"><a:majorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme>' +
    '<a:fmtScheme name="Craftdesk"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst>' +
    '<a:lnStyleLst><a:ln w="6350"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="12700"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="19050"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst>' +
    '<a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst>' +
    '<a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst></a:fmtScheme>' +
    "</a:themeElements></a:theme>";

  const P_NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
  const EMPTY_TREE = '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>';

  // slides: [{ png: Uint8Array, width, height }] – one full-bleed picture per slide.
  function writePptx(slides) {
    // The slide takes the first page's shape with its longer side at 10 inches, which keeps
    // it inside PowerPoint's allowed slide sizes whatever the PDF page size is.
    const first = slides[0];
    const EMU = 9144000 / Math.max(first.width, first.height);
    const slideW = Math.max(914400, Math.round(first.width * EMU));
    const slideH = Math.max(914400, Math.round(first.height * EMU));
    const files = [
      { name: "[Content_Types].xml", data: XML_HEAD + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/>' +
        '<Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/><Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/><Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/><Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>' +
        '<Override PartName="/ppt/presProps.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presProps+xml"/><Override PartName="/ppt/viewProps.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.viewProps+xml"/><Override PartName="/ppt/tableStyles.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.tableStyles+xml"/>' +
        slides.map((_, i) => `<Override PartName="/ppt/slides/slide${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`).join("") + "</Types>" },
      { name: "_rels/.rels", data: relsXml([["rId1", "officeDocument", "ppt/presentation.xml"]]) },
      { name: "ppt/presentation.xml", data: XML_HEAD + `<p:presentation ${P_NS}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst>` +
        slides.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 2}"/>`).join("") +
        `</p:sldIdLst><p:sldSz cx="${slideW}" cy="${slideH}"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>` },
      { name: "ppt/_rels/presentation.xml.rels", data: relsXml([["rId1", "slideMaster", "slideMasters/slideMaster1.xml"], ...slides.map((_, i) => [`rId${i + 2}`, "slide", `slides/slide${i + 1}.xml`]), [`rId${slides.length + 2}`, "theme", "theme/theme1.xml"], [`rId${slides.length + 3}`, "presProps", "presProps.xml"], [`rId${slides.length + 4}`, "viewProps", "viewProps.xml"], [`rId${slides.length + 5}`, "tableStyles", "tableStyles.xml"]]) },
      { name: "ppt/presProps.xml", data: XML_HEAD + `<p:presentationPr ${P_NS}/>` },
      { name: "ppt/viewProps.xml", data: XML_HEAD + `<p:viewPr ${P_NS}/>` },
      { name: "ppt/tableStyles.xml", data: XML_HEAD + '<a:tblStyleLst xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" def="{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}"/>' },
      { name: "ppt/theme/theme1.xml", data: THEME },
      { name: "ppt/slideMasters/slideMaster1.xml", data: XML_HEAD + `<p:sldMaster ${P_NS}><p:cSld><p:spTree>${EMPTY_TREE}</p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst><p:txStyles><p:titleStyle><a:lvl1pPr><a:defRPr sz="4400"/></a:lvl1pPr></p:titleStyle><p:bodyStyle><a:lvl1pPr><a:defRPr sz="1800"/></a:lvl1pPr></p:bodyStyle><p:otherStyle><a:lvl1pPr><a:defRPr sz="1800"/></a:lvl1pPr></p:otherStyle></p:txStyles></p:sldMaster>` },
      { name: "ppt/slideMasters/_rels/slideMaster1.xml.rels", data: relsXml([["rId1", "slideLayout", "../slideLayouts/slideLayout1.xml"], ["rId2", "theme", "../theme/theme1.xml"]]) },
      { name: "ppt/slideLayouts/slideLayout1.xml", data: XML_HEAD + `<p:sldLayout ${P_NS} type="blank" preserve="1"><p:cSld name="Blank"><p:spTree>${EMPTY_TREE}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>` },
      { name: "ppt/slideLayouts/_rels/slideLayout1.xml.rels", data: relsXml([["rId1", "slideMaster", "../slideMasters/slideMaster1.xml"]]) }
    ];
    slides.forEach((slide, i) => {
      // Fit each page inside the slide, centred, keeping its aspect ratio.
      const scale = Math.min(slideW / (slide.width * EMU), slideH / (slide.height * EMU));
      const cx = Math.round(slide.width * EMU * scale);
      const cy = Math.round(slide.height * EMU * scale);
      const x = Math.round((slideW - cx) / 2);
      const y = Math.round((slideH - cy) / 2);
      files.push({ name: `ppt/slides/slide${i + 1}.xml`, data: XML_HEAD + `<p:sld ${P_NS}><p:cSld><p:spTree>${EMPTY_TREE}` +
        `<p:pic><p:nvPicPr><p:cNvPr id="2" name="Page ${i + 1}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="rId2"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>` +
        `<p:spPr><a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>` +
        "</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>" });
      files.push({ name: `ppt/slides/_rels/slide${i + 1}.xml.rels`, data: relsXml([["rId1", "slideLayout", "../slideLayouts/slideLayout1.xml"], ["rId2", "image", `../media/page${i + 1}.png`]]) });
      files.push({ name: `ppt/media/page${i + 1}.png`, data: slide.png });
    });
    return writeZip(files, "application/vnd.openxmlformats-officedocument.presentationml.presentation");
  }

  window.CraftOffice = { readZip, writeZip, readDocx, writeDocx, readXlsx, writeXlsx, readPptx, writePptx };
}());
