// Photos and PDFs give one row of text for each line on the page, so a sentence
// is cut wherever the page ran out. This joins those back up, and leaves
// headings, lists and table rows on lines of their own.
//
// A row is { text, left, right, top, height }, measured in anything as long as
// it's the same for all of them, with `top` going down the page.

const ITEM = /^(?:[•*·‣▪–—-]|\d{1,2}[.)])\s/;
const DAY = /^(?:(?:mon|tues?|wed(?:nes)?|thu(?:rs?)?|fri|sat(?:ur)?|sun)(?:day)?s?\b|\d{1,2}(?:st|nd|rd|th)?\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)|\d{1,2}[/.]\d{1,2}\b)/i;

const MONTH = /^(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/i;

export function reflow(rows) {
  const list = rows.map((r) => ({ ...r, text: r.text.replace(/\s+/g, ' ').trim().replace(/^[«»¢©®°¥e]\s+(?=[A-Z0-9])/, '- ') })).filter((r) => r.text); // bullets a camera misread
  const edge = Math.max(...list.map((r) => r.right));
  let out = ''; let last = null;
  for (const r of list) {
    if (last) {
      const near = r.top - last.top < Math.max(last.height, r.height) * 1.9;
      // Would this line's first word have fitted on the line above? If so, starting a new line was on purpose.
      const word = ((r.right - r.left) / r.text.length) * (r.text.split(' ')[0].length + 1);
      const full = last.right + word > edge * 0.99;
      const ended = /[.!?:;]$/.test(last.text);
      // "on Tuesday 5th" then "January", or a line that stops at "at the": narrow chat bubbles do this.
      const cut = (/\b\d{1,2}(?:st|nd|rd|th)?$/.test(last.text) && MONTH.test(r.text)) || /\s(?:on|at|the|from|to|and|of|in|by|for|with|a|is)$/.test(last.text);
      if (near && cut && !ITEM.test(r.text)) out += ' ';
      else if (near && full && !ITEM.test(r.text) && !(DAY.test(r.text) && (ended || /^.{3,30}?\s?[:–-]\s/.test(r.text)))) out += /\p{Ll}-$/u.test(out) && /^\p{Ll}/u.test(r.text) ? '' : ' ';
      else out += near ? '\n' : '\n\n';
    }
    out += r.text; last = r;
  }
  return out;
}

// PDFs hold scraps of text with positions. Scraps at the same height are one row.
export function rowsFrom(items) {
  const rows = [];
  for (const it of items) {
    if (!it.str?.trim()) continue;
    const [x, y, h] = [it.transform[4], it.transform[5], it.height || 10];
    const bit = { x, end: x + it.width, s: it.str, h };
    const row = rows.findLast((r) => Math.abs(r.y - y) < h * 0.5);
    if (row) row.bits.push(bit); else rows.push({ y, h, bits: [bit] });
  }
  return rows.sort((a, b) => b.y - a.y).map(({ y, h, bits }) => {
    bits.sort((a, b) => a.x - b.x);
    return {
      text: bits.reduce((s, b, i) => s + (i && b.x - bits[i - 1].end > b.h * 0.15 && !/\s$/.test(s) ? ' ' : '') + b.s, ''),
      left: bits[0].x, right: Math.max(...bits.map((b) => b.end)), top: -y, height: h,
    };
  });
}
