const fs = require('fs');
const path = require('path');
const { BrowserWindow } = require('electron');

// Same bundled font as .product-name-ta in styles.css (see that file for why
// it's bundled rather than relying on the OS). Loaded once and cached — read
// from disk on first use only.
// Default only. receiptFormatter passes its own, larger sizes per slip, because
// counter staff found 22px too small to read; a row keeps these when a caller
// passes none.
const TAMIL_FONT_SIZE_PX = 22;
// Numeric cells sit beside the Tamil name in the same image. A monospace face
// at this size advances close to 12px per digit, which is exactly ESC/POS Font
// A's cell width, so the figures inside the image look like the figures the
// printer draws itself on the header and totals lines.
const NUMERIC_FONT_SIZE_PX = 20;
// Shrink-to-fit stops here. On the current 204-item menu only 4 names need any
// shrinking at all and the widest fits at 17.5px, so this floor is never
// actually reached — it exists so a pathological name degrades predictably.
const MIN_FONT_SIZE_PX = 16;
// Blank pixels guaranteed above and below the ink, on every row, on every
// machine. This is what the previous screenshot-based renderer could not
// promise: it sized the bitmap from the CSS line box, which excludes the Tamil
// vowel signs painted outside it, and left only 3-4px of accidental slack.
const ROW_PADDING_PX = 2;
// A name that fills its column would otherwise touch the quantity beside it, so
// a Tamil cell is fitted this far short of its right edge.
const NAME_GUTTER_PX = 8;
// node-thermal-printer turns the bitmap into dots with a hard cut at
// grayscale < 128 (lib/types/epson.js). Anti-aliased Tamil strokes land either
// side of that line depending on how the machine rasterises, so binarise here
// at a slightly more generous level instead: a thin stroke then survives as
// solid black rather than disappearing on one PC and not another.
const INK_THRESHOLD = 176;

let cachedFontBase64 = null;
function getTamilFontBase64() {
  if (cachedFontBase64 === null) {
    const fontPath = path.join(__dirname, '..', '..', '..', 'assets', 'fonts', 'NotoSansTamil-Regular.woff2');
    cachedFontBase64 = fs.readFileSync(fontPath).toString('base64');
  }
  return cachedFontBase64;
}

/** Width field of a PNG's IHDR chunk — 4 bytes big-endian at offset 16. */
function readPngWidth(buffer) {
  return buffer.readUInt32BE(16);
}

/**
 * Thermal printers can't render Tamil script as text (no ESC/POS printer
 * firmware or codepage supports it - see receiptFormatter.js) so a Tamil item
 * name is drawn to a bitmap and printed as an ESC/POS raster image.
 *
 * An ESC/POS raster owns its whole line, so nothing can share it. That is why
 * this draws the WHOLE ROW - name and numeric columns together - rather than
 * just the name: printing a name image and then a separate text row for the
 * numbers cost two lines per item, on a menu where every item has a Tamil name.
 * renderRow() lays the columns out on the same dots-per-character grid the text
 * rows use, so the printed result lines up with the header and totals lines.
 *
 * It draws onto a CANVAS rather than screenshotting a window. The window was
 * measured with document.body.scrollHeight, resized to that, then captured -
 * and capturePage() only captures the visible viewport, so any shortfall in
 * that single measurement silently sliced the bottom off the row, taking the
 * Tamil descenders and the quantity digits with it. It also made the output
 * depend on OS display scaling. A canvas is exactly the size we ask for, and
 * measureText() reports real ink extents (actualBoundingBoxAscent/Descent)
 * rather than CSS line boxes, so the row is sized from what is actually drawn.
 *
 * One hidden BrowserWindow is created per print job (not per item) and reused
 * for every row in that job, then destroyed with close(). It is never resized
 * and never captured - it exists only to host the canvas and the font.
 */
function createTamilRenderer(dotWidth, charWidth) {
  // The text rows are laid out in whole characters; this is the conversion
  // between that grid and the pixels of the image, and is what keeps the two
  // kinds of row aligned. 80mm: 576/48 = 12 dots per character.
  const dotsPerChar = charWidth > 0 ? dotWidth / charWidth : 12;

  const win = new BrowserWindow({ show: false, width: 400, height: 200 });

  // Boot once per job: register the font, then install the draw function.
  let booted = null;
  function boot() {
    if (!booted) {
      const html =
        '<!doctype html><meta charset="utf-8"><body style="margin:0"></body>' +
        '<script>window.__rbFontB64=' + JSON.stringify(getTamilFontBase64()) + ';<\/script>';
      booted = win
        .loadURL('data:text/html;charset=utf-8;base64,' + Buffer.from(html, 'utf8').toString('base64'))
        .then(() => win.webContents.executeJavaScript(PAGE_SCRIPT));
    }
    return booted;
  }

  /**
   * Renders one receipt row to a PNG buffer exactly `dotWidth` px wide
   * (node-thermal-printer does not auto-scale images to the printer width).
   *
   * `cells` mirrors the shape tableCustom() takes, so a caller can hand the
   * same column definition to either path:
   *   [{ text, align: 'LEFT'|'CENTER'|'RIGHT', cols, tamil?: boolean }]
   *
   * `sizes` ({ name, numeric }, px) overrides the default font sizes. Either may
   * be omitted. The name still shrinks to fit its column if it would overflow.
   */
  async function renderRow(cells, sizes = {}) {
    await boot();
    const spec = {
      cells,
      dotWidth,
      dotsPerChar,
      nameSize: sizes.name || TAMIL_FONT_SIZE_PX,
      numSize: sizes.numeric || NUMERIC_FONT_SIZE_PX,
    };
    const dataUrl = await win.webContents.executeJavaScript(
      'window.__rbRenderRow(' + JSON.stringify(spec) + ')'
    );
    const buffer = Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64');

    // A raster of the wrong width is worse than falling back to the English
    // name: the printer would wrap every line of it. Callers treat a throw as
    // "use the text row instead".
    const actualWidth = readPngWidth(buffer);
    if (actualWidth !== dotWidth) {
      throw new Error(`Row image is ${actualWidth}px wide, expected ${dotWidth}px`);
    }
    return buffer;
  }

  function close() {
    if (!win.isDestroyed()) win.destroy();
  }

  return { renderRow, close };
}

/**
 * Runs inside the hidden window. Deliberately written without template
 * literals so it can live in a template literal here without escaping games.
 */
const PAGE_SCRIPT = `
(async () => {
  const face = new FontFace('Noto Sans Tamil', 'url(data:font/woff2;base64,' + window.__rbFontB64 + ')');
  await face.load();
  document.fonts.add(face);

  const TAMIL_FAMILY = "'Noto Sans Tamil','Nirmala UI','Segoe UI',sans-serif";
  const MONO_FAMILY = "'Consolas','Courier New',monospace";
  const FLOOR = ${MIN_FONT_SIZE_PX};
  const PAD = ${ROW_PADDING_PX};
  const GUTTER = ${NAME_GUTTER_PX};
  const THRESHOLD = ${INK_THRESHOLD};

  const gauge = document.createElement('canvas').getContext('2d');
  const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

  window.__rbRenderRow = function (spec) {
    const dotWidth = Math.round(spec.dotWidth);
    const TAMIL_SIZE = spec.nameSize;
    const NUM_SIZE = spec.numSize;

    // 1. Column boxes, on the same grid the text rows use.
    let x = 0;
    const laid = spec.cells.map(function (cell) {
      const w = Math.round(cell.cols * spec.dotsPerChar);
      const box = { x: x, w: w };
      x += w;
      return {
        cell: cell,
        box: box,
        family: cell.tamil ? TAMIL_FAMILY : MONO_FAMILY,
        size: cell.tamil ? TAMIL_SIZE : NUM_SIZE,
        text: String(cell.text == null ? '' : cell.text)
      };
    });

    // 2. Guarantee every cell fits its column on one line. Shrink first; only
    //    if that reaches the floor, clip - by grapheme cluster, because Tamil
    //    builds a glyph from a consonant plus combining vowel signs and
    //    slicing between them makes a different character, not a shorter name.
    //    '.' rather than the ellipsis, matching how the text rows truncate.
    laid.forEach(function (it) {
      const fits = function () {
        gauge.font = it.size + 'px ' + it.family;
        return gauge.measureText(it.text).width <= it.box.w - (it.cell.tamil ? GUTTER : 0);
      };
      while (!fits() && it.size > FLOOR) {
        it.size = Math.max(FLOOR, it.size - 0.5);
      }
      while (!fits()) {
        const clusters = [];
        const parts = segmenter.segment(it.text);
        for (const p of parts) clusters.push(p.segment);
        if (clusters.length <= 1) break;
        clusters.splice(-2, 2, '.');
        it.text = clusters.join('');
      }
    });

    // 3. Size the row from INK, not from line boxes. This is the whole fix:
    //    Tamil vowel signs are painted outside their line box and were not
    //    counted by the old measurement, so they fell off the bottom.
    let ascent = 0;
    let descent = 0;
    let sawInk = false;
    laid.forEach(function (it) {
      if (!it.text) return;
      gauge.font = it.size + 'px ' + it.family;
      const m = gauge.measureText(it.text);
      ascent = Math.max(ascent, m.actualBoundingBoxAscent || 0);
      descent = Math.max(descent, m.actualBoundingBoxDescent || 0);
      sawInk = true;
    });
    if (!sawInk) {
      gauge.font = NUM_SIZE + 'px ' + MONO_FAMILY;
      const m = gauge.measureText('0');
      ascent = m.actualBoundingBoxAscent || NUM_SIZE;
      descent = m.actualBoundingBoxDescent || 0;
    }
    const top = Math.ceil(ascent);
    const bottom = Math.ceil(descent);
    const height = PAD + top + bottom + PAD;
    const baseline = PAD + top;

    // 4. Draw.
    const canvas = document.createElement('canvas');
    canvas.width = dotWidth;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, dotWidth, height);
    ctx.fillStyle = '#000';
    ctx.textBaseline = 'alphabetic';
    laid.forEach(function (it) {
      if (!it.text) return;
      ctx.font = it.size + 'px ' + it.family;
      if (it.cell.align === 'RIGHT') {
        ctx.textAlign = 'right';
        ctx.fillText(it.text, it.box.x + it.box.w, baseline);
      } else if (it.cell.align === 'CENTER') {
        ctx.textAlign = 'center';
        ctx.fillText(it.text, it.box.x + it.box.w / 2, baseline);
      } else {
        ctx.textAlign = 'left';
        ctx.fillText(it.text, it.box.x, baseline);
      }
    });

    // 5. Binarise over white, so the printer's own threshold has nothing left
    //    to decide and platform anti-aliasing cannot erase a thin stroke.
    const img = ctx.getImageData(0, 0, dotWidth, height);
    const px = img.data;
    for (let i = 0; i < px.length; i += 4) {
      const a = px[i + 3] / 255;
      const r = px[i] * a + 255 * (1 - a);
      const g = px[i + 1] * a + 255 * (1 - a);
      const b = px[i + 2] * a + 255 * (1 - a);
      const value = (0.2126 * r + 0.7152 * g + 0.0722 * b) < THRESHOLD ? 0 : 255;
      px[i] = value;
      px[i + 1] = value;
      px[i + 2] = value;
      px[i + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);

    return canvas.toDataURL('image/png');
  };

  return true;
})()
`;

module.exports = { createTamilRenderer };
