// Reads the words out of a photo or a PDF, for "Add from a letter".
//
// It all happens on the phone: the picture isn't sent anywhere. The code that
// does the reading (vendor/reader) is only downloaded the first time it's needed.

import { reflow, rowsFrom } from './shared/reflow.js';

const FOLDER = new URL('../vendor/reader/', import.meta.url).href;
const PAGES = 12;     // more than any school letter
const EDGE = 2400;    // the longest side of a photo, in pixels: plenty to read, light on memory

// `files` from a file box. Calls say(message) as it goes. Gives back { text, lines }:
// the text has its sentences joined back up, and the lines are as they lay on the page.
export async function readFiles(files, say = () => {}) {
  const parts = []; const lines = [];
  let eyes = null; // starting it is the slow part, so one does every page
  const look = async (canvas) => { eyes ??= await start(say); return seen((await eyes.recognize(canvas, { rotateAuto: true }, { blocks: true })).data.blocks); };
  try {
    for (const [i, f] of files.entries()) {
      const which = files.length > 1 ? ` ${i + 1} of ${files.length}` : '';
      if (f.type === 'application/pdf' || /\.pdf$/i.test(f.name)) parts.push(await readPdf(f, look, say));
      else if (/^text\//.test(f.type) || /\.(?:txt|eml)$/i.test(f.name)) parts.push(await f.text());
      else {
        say(`Reading the photo${which}…`);
        const rows = await look(await photo(f));
        // The clock, signal and battery along the top of a screenshot.
        if (/^\d{1,2}[:.]\d{2}(?!.*\p{L}{4})/u.test(rows[0]?.text || '') && !/\d[:.]\d{2}.*\d[:.]\d{2}/.test(rows[0].text) && /%|\dG|\b(?:LTE|EE|O2)\b|^\d{1,2}[:.]\d{2}\W*\d{0,3}\W*$/.test(rows[0].text)) rows.shift();
        parts.push(reflow(rows)); lines.push(rows.map((r) => r.text.trim()).join('\n'));
      }
    }
  } finally { eyes?.terminate(); }
  return { text: parts.join('\n\n').trim(), lines: lines.length === files.length ? lines.join('\n') : null };
}

// The lines it saw, leaving out specks and shadows it took for letters.
const seen = (blocks) => (blocks || []).flatMap((b) => b.paragraphs.flatMap((p) => p.lines)).filter((l) => l.confidence > 30)
  .map((l) => ({ text: l.text, left: l.bbox.x0, right: l.bbox.x1, top: l.bbox.y0, height: l.bbox.y1 - l.bbox.y0 }));

async function start(say) {
  say('Getting ready to read. The first time takes a little longer…');
  const { default: T } = await import(`${FOLDER}tesseract.esm.min.js`);
  const worker = await T.createWorker('eng', 1, {
    workerPath: `${FOLDER}worker.min.js`, corePath: `${FOLDER}core.wasm.js`, langPath: FOLDER.replace(/\/$/, ''), workerBlobURL: false, cacheMethod: 'none',
  });
  say('Reading…');
  return worker;
}

// Turned the right way up, not too big, in greys with a bit more contrast.
async function photo(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode().catch(() => { throw new Error('That picture couldn’t be opened. Try taking a photo of it instead.'); });
    const scale = Math.min(EDGE / Math.max(img.naturalWidth, img.naturalHeight), 2);
    const c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * scale); c.height = Math.round(img.naturalHeight * scale);
    const g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    if ('filter' in g) g.filter = 'grayscale(1) contrast(1.25)';
    g.drawImage(img, 0, 0, c.width, c.height);
    return c;
  } finally { URL.revokeObjectURL(url); }
}

async function readPdf(file, look, say) {
  say('Opening the PDF…');
  const pdf = await import(`${FOLDER}pdf.min.mjs`);
  pdf.GlobalWorkerOptions.workerSrc = `${FOLDER}pdf.worker.min.mjs`;
  const task = pdf.getDocument({ data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false });
  const doc = await task.promise.catch((e) => { throw new Error(e?.name === 'PasswordException' ? 'That PDF has a password on it.' : 'That PDF couldn’t be opened.'); });
  const pages = [];
  try {
    for (let n = 1; n <= Math.min(doc.numPages, PAGES); n++) {
      say(doc.numPages > 1 ? `Reading page ${n} of ${doc.numPages}…` : 'Reading…');
      const page = await doc.getPage(n);
      let rows = rowsFrom((await page.getTextContent()).items);
      if (rows.reduce((n, r) => n + r.text.length, 0) < 25) { // a scan: a picture of a page
        const size = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: Math.min(EDGE / Math.max(size.width, size.height), 3) });
        const canvas = document.createElement('canvas');
        canvas.width = viewport.width; canvas.height = viewport.height;
        await page.render({ canvas, viewport }).promise;
        rows = await look(canvas);
      }
      pages.push(reflow(rows));
    }
  } finally { task.destroy(); }
  return pages.join('\n\n');
}
