# SiteMark — Next-Stage Roadmap

## Smart Work Log Photo Sizing & Aspect-Ratio Normalization

### Problem Statement
- **Work Log cards:** In `src/index.css`, `.water img` (`max-height: 280px`) overrides `.thumb` (`max-width: 240px; max-height: 180px`) due to higher selector specificity. Tall portrait photos and phone screenshots stretch cards vertically and squeeze the watermark overlay into 4+ wrapped lines.
- **Capture & import compression:** `src/lib/media.js` caps images at `1600px` longest edge (`JPEG 0.8`) with no target byte-size ceiling, no Settings preset, and no EXIF orientation normalization.
- **PDF export layout:** `src/lib/pdf/pdfReport.js` embeds full stored image bytes one per row up to `maxH = 190pt`, inflating multi-photo PDF file sizes and producing uneven page density when mixing landscape and portrait shots.

### Planned Scope

1. **Standardized Work Log Card Frame (Non-Destructive UI)**
   - Render entry photos in `src/components/RecordCard.jsx` and `src/index.css` inside a consistent **`4:3` work-log card frame** (`width: 100%; aspect-ratio: 4 / 3; max-height: 190px; object-fit: cover;`), resolving the `.water img` specificity override so every card has predictable height and clean 1–2 line watermark placement.
   - Keep full uncropped originals (`object-fit: contain`) in the **Editor** and **Gallery Lightbox**, preserving SiteMark's "originals preserved" rule so serial numbers and gauge readings are never lost.

2. **Smarter Capture & Import Downscaling (`src/lib/media.js`)**
   - Downscale large camera and imported photos to a field-optimal default (**`1280px` longest edge**) with adaptive JPEG quality targeting **`<= 350 KB`** per photo.
   - Normalize EXIF orientation using `createImageBitmap` with `imageOrientation: 'from-image'` fallback so mobile portrait shots render upright.
   - Add an optional **Settings** preference for photo size/quality:
     - `Compact (1024px)` — lowest storage & fastest sync
     - `Standard (1280px)` — default for work logs
     - `High (1600px)` — extra detail for nameplate closeups
   - Guard extreme aspect ratios (such as tall scrolling screenshots) cleanly inside preview frames without distorting the stored image.

3. **Uniform PDF & Print Evidence Layout (`src/lib/pdf/pdfReport.js`)**
   - Fit photos into standardized **`4:3` bounded cells** (2-up grid on A4 when an equipment group has multiple photos, or a clean bounded single framed image) using `contain` so portrait photos never consume half a page.
   - Re-scale embedded PDF images to print-optimal resolution (**`~1000px` max edge**) to keep multi-photo PDF generation fast and lightweight offline.
   - Align watermark caption bars cleanly with the rendered frame width.

### Acceptance Criteria
- Work Log cards display portrait, landscape, and screenshot images in a uniform `4:3` (`<= 190px` tall) preview without stretching cards or wrapping watermarks excessively.
- Tapping any photo in Work Log or Gallery opens the full uncropped original image.
- Large photos (`>= 5 MB` camera JPEG) downscale cleanly to `<= 1280px` / `<= 350 KB` by default with proper orientation.
- Multi-photo PDF reports render even `4:3` evidence grids and remain compact offline.
- `npm test` (including `zh`/`en` i18n parity for any new Settings labels) and `npm run build` pass.
