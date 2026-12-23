// Log files and reports in the browser version: the computer's fonts for the PDF report (Local Font Access), and
// scrolling the trace to a row (condition search).

let fonts = null;

// the fonts of the computer: { error: '' | 'unsupported' | 'denied' | message, fonts: [{ i, family, style, ps }] }.
// The browser asks for permission the first time (needs the click that started it).
export async function fontList() {
  if (!('queryLocalFonts' in window)) return { error: 'unsupported', fonts: [] };
  try { fonts = await window.queryLocalFonts(); }
  catch (e) { fonts = null; return { error: e && (e.name === 'NotAllowedError' || e.name === 'SecurityError') ? 'denied' : String(e && e.message || e), fonts: [] }; }
  if (!fonts.length) return { error: 'denied', fonts: [] };     // a denied permission may also give an empty list
  return { error: '', fonts: fonts.map((f, i) => ({ i, family: f.family, style: f.style, ps: f.postscriptName })) };
}

// the file of one font of fontList (a collection: the whole .ttc)
export async function fontBytes(i) {
  const blob = await fonts[i].blob();
  return new Uint8Array(await blob.arrayBuffer());
}

// a row of a virtual list in the middle of the view
export function scrollRow(el, top) { if (el) el.scrollTop = Math.max(0, top); }
