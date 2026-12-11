# Craftdesk

A static, browser-only workspace combining four local tools:

- **Project planner**: Gantt timeline with dependencies, undo/redo, autosave, JSON, PNG, and PDF export.
- **File converter**: PDF to text/Markdown/HTML/DOCX/XLSX/CSV/JSON/PPTX/images, images to PDF, DOCX/XLSX/PPTX reading, CSV/JSON/XLSX, text to PDF/DOCX, audio to WAV.
- **PDF editor**: view, annotate, fill, merge, rearrange, and save PDFs with vendored PDF.js and pdf-lib.
- **Image collage**: arrange images in an X × Y grid (e.g. 4 × 8 = 32) or in layouts with a wide image on top/bottom, a tall image left/right, a large featured image (any corner or centred), two wide images on top, justified rows, or masonry columns with margin, border and corner-radius sliders, crop/fit/stretch, size from cell, image or total, PNG/JPEG/WebP export.
- **Weather report**: paint daily observations and export PNG, PDF, or JSON.

No backend server, account, CDN, upload, or network request is required at runtime. Open `index.html` directly or serve this directory with any static file server.

## Run locally

There is nothing to build or install. Any static file server works; serving over HTTP
(rather than opening the file directly) lets the PDF editor load its CJK font maps:

```bash
git clone https://github.com/nano-rex/craftdesk.git
cd craftdesk
python3 -m http.server 8000      # then open http://localhost:8000
```

## Examples

- **Plan a project** — *Project planner* → **Open JSON** → pick `apps/gantt/gantt.json`
  (a sample construction schedule: "Piling", "Underground Pipe", …, with dependencies).
  **Add Task** / **Edit Task** to change dates or progress, **Zoom In/Out**, then
  **Export PNG** or **Export PDF**; **Save** writes the plan back to JSON.
  Moving or resizing a task moves the tasks that depend on it by the same number of days
  (untick **Move dependent tasks along** to turn this off); links that would form a loop are
  refused. **Undo**/**Redo** (Ctrl+Z / Ctrl+Y) cover every change, the plan is autosaved in
  the browser, **Fit** shows the whole project, **Today** scrolls to today, double-click a bar
  to edit it, and the JSON box can be edited and applied with **Apply JSON**:

  ```json
  {"project": {"name": "Site works", "start": "2026-02-23"},
   "tasks": [{"id": 1, "name": "Piling", "start": "2026-03-23", "finish": "2026-05-04",
              "duration": 43, "progress": 0, "color": "#26a269", "deps": []},
             {"id": 2, "name": "Underground Pipe", "start": "2026-03-29", "finish": "2026-05-17",
              "duration": 50, "progress": 0, "color": "#26a269", "deps": [1]}]}
  ```

- **Convert files** — *File converter* → drop files (the format is detected from the
  file's contents) → pick an output format → **Convert** → **Download All** (several
  outputs come as one ZIP). For PDFs, **Pages** limits the range (`1-3, 5`) and
  **Resolution** sets the DPI of page images. Click any card in the format list to select
  that conversion. Routes:
  - PDF → TXT, MD, HTML, DOCX (headings and paragraphs), XLSX/CSV (text split into
    columns), JSON, PPTX (one picture slide per page), PNG/JPEG/WebP, PDF (page extract;
    **Combine** merges several PDFs). Scanned PDFs without a text layer can only become images.
  - Images (PNG, JPEG, WebP, BMP, GIF, SVG) → PNG/JPEG/WebP/BMP or PDF (**Combine** makes
    one PDF from all images).
  - DOCX → TXT/HTML/PDF, PPTX → TXT, XLSX → CSV/JSON/HTML, CSV ↔ JSON/XLSX, JSON → TXT,
    TXT/MD → HTML/PDF/DOCX, HTML → TXT/PDF/DOCX, MP3/OGG/FLAC/M4A → WAV.
  - Not possible offline: legacy DOC/XLS/PPT, video, MP3 encoding.
- **Fill and sign a PDF** — *PDF editor* → **Open** a form, type into its fields, place a
  signature image, **Save** → `<name>-edited.pdf`.
- **Make a collage** — *Image collage* → drop images → pick a **Layout** (grid, wide image on top/bottom/both, tall image left/right, a featured 2×2 image, two wide images on top, justified rows, or masonry columns that keep each image's shape) → set **Columns × Rows** (4 × 8 = 32 cells; the wide/tall image is sized in grid rows/columns) →
  drag the **Margin** slider; **Collage size** picks each cell's size, the images' own size, or a total
  size; **Place each image** crops to fill, fits whole, or stretches; **Labels** adds a caption to every image (file name, number, or your own text, one per line)
  inside the cell (top/centre/bottom) or outside it (above/beneath), with font, size, alignment,
  colour, background and bold options (whole label, first/last word, or words wrapped in `**…**`);
  **click any cell, or its ⋯ button,** to open its settings menu on the preview: image (fit, crop focus, zoom, rotate,
  replace the image, empty the cell) and label (text, position, font, size, alignment, bold,
  colours, or hide it), so each cell can differ from the global style; these
  settings travel with their image when swapped. Zoom with Ctrl+wheel or a pinch (or **− / + / Fit / 100%**,
  keys `+` `-` `0`), drag anywhere on the page (or scroll / two-finger swipe) to pan in any direction; a click without
  dragging opens the cell menu; drag the lines between cells to make columns wider or rows taller (while dragging, dashed guides suggest 1/2, 1/3, 1/4… splits, the default size and sizes matching
  other columns/rows; the line snaps to a guide, hold Alt to move freely, and a tip shows the pixel sizes;
  double-click a line, or use
  **Reset dragged column/row sizes**, to undo; not available for justified/masonry); swap two cells by dragging a cell's **✥** grip (or Shift+drag the cell) onto another;
  **Download collage**.
- **Weather report** — *Weather report* → pick a weather type and paint the days of the
  month on the wheel → **Export PDF** (or **Export JSON** to keep it, **Import JSON** to
  continue later).

## GitHub Pages

Craftdesk is deployed automatically to GitHub Pages by the workflow in `.github/workflows/pages.yml` whenever `main` changes. After the first workflow run, it is available at:

`https://nano-rex.github.io/craftdesk/`

In the repository settings, set **Pages > Build and deployment > Source** to **GitHub Actions** if GitHub has not selected it automatically.

The converter reuses the PDF editor's vendored PDF.js and pdf-lib (`apps/min-doc/vendor`), so it also runs fully offline.

## Structure

- `index.html`, `shell.css`, `shell.js`: unified launcher
- `apps/gantt`: Gantt planner
- `apps/converter`: offline converter frontend
- `apps/min-doc`: web PDF viewer/editor and vendored libraries
- `apps/weather`: monthly weather wheel and report exporter

The original project licenses are preserved in each app directory.
