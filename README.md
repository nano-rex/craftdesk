# Craftdesk

A static, browser-only workspace combining four local tools:

- **Project planner**: Gantt timeline creation, dependencies, JSON, PNG, and PDF export.
- **File converter**: browser-native image, CSV, JSON, text, and HTML conversions.
- **PDF editor**: view, annotate, fill, merge, rearrange, and save PDFs with vendored PDF.js and pdf-lib.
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
  **Export PNG** or **Export PDF**; **Save** writes the plan back to JSON:

  ```json
  {"project": {"name": "Site works", "start": "2026-02-23"},
   "tasks": [{"id": 1, "name": "Piling", "start": "2026-03-23", "finish": "2026-05-04",
              "duration": 43, "progress": 0, "color": "#26a269", "deps": []},
             {"id": 2, "name": "Underground Pipe", "start": "2026-03-29", "finish": "2026-05-17",
              "duration": 50, "progress": 0, "color": "#26a269", "deps": [1]}]}
  ```

- **Convert files** — *File converter* → drop `photos/*.png` → choose **webp** →
  **Convert** → **Download All**. Native routes: PNG↔JPEG, PNG/JPEG↔WebP, BMP→PNG,
  CSV↔JSON, TXT↔HTML, TXT↔JSON.
- **Fill and sign a PDF** — *PDF editor* → **Open** a form, type into its fields, place a
  signature image, **Save** → `<name>-edited.pdf`.
- **Weather report** — *Weather report* → pick a weather type and paint the days of the
  month on the wheel → **Export PDF** (or **Export JSON** to keep it, **Import JSON** to
  continue later).

## GitHub Pages

Craftdesk is deployed automatically to GitHub Pages by the workflow in `.github/workflows/pages.yml` whenever `main` changes. After the first workflow run, it is available at:

`https://nano-rex.github.io/craftdesk/`

In the repository settings, set **Pages > Build and deployment > Source** to **GitHub Actions** if GitHub has not selected it automatically.

The converter's server-only document and media routes are intentionally unavailable in this distribution; browser-native routes are marked `native` in its format matrix.

## Structure

- `index.html`, `shell.css`, `shell.js`: unified launcher
- `apps/gantt`: Gantt planner
- `apps/converter`: offline converter frontend
- `apps/min-doc`: web PDF viewer/editor and vendored libraries
- `apps/weather`: monthly weather wheel and report exporter

The original project licenses are preserved in each app directory.
