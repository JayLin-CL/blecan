// The script text of the browser version (Studio's ScriptView editor): Enter keeps the indent, one step further after a line that
// takes in those below; Tab and Shift+Tab move the line. Changes go through the browser's own editing, so Ctrl+Z takes them back.
const opens = line => /^(forever|repeat|when|or|timeout)$/i.test(line.split('#')[0].trim().split(' ')[0]);
const indent = line => line.match(/^\s*/)[0];

function put(ta, from, to, text) {
  ta.focus();
  ta.setSelectionRange(from, to);
  if (!document.execCommand('insertText', false, text)) {
    ta.setRangeText(text, from, to, 'end');
    ta.dispatchEvent(new Event('input', { bubbles: true }));
  }
}

function here(ta) {
  const t = ta.value, caret = ta.selectionStart;
  const from = caret === 0 ? 0 : t.lastIndexOf('\n', caret - 1) + 1;
  let to = t.indexOf('\n', caret);
  if (to < 0) to = t.length;
  return { t, from, to, caret };
}

export function watch(ta) {
  if (ta._watched) return;
  ta._watched = true;
  ta.addEventListener('keydown', e => {
    const jumps = ta.dataset.jumps === '1';
    if ((jumps && e.key !== 'Tab') || ta.selectionStart !== ta.selectionEnd || e.ctrlKey || e.altKey || e.metaKey) return;
    const { t, from, to, caret } = here(ta);
    const line = t.slice(from, to);
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      put(ta, caret, caret, '\n' + (caret === from ? '' : indent(line) + (opens(line) && t.slice(caret, to).trim().length === 0 ? '  ' : '')));
    } else if (e.key === 'Tab') {
      e.preventDefault();
      const have = indent(line).length;
      if (e.shiftKey && have === 0) return;
      const now = e.shiftKey ? line.slice(Math.min(2, have)) : '  ' + line;
      put(ta, from, to, now);
      const at = Math.max(from, caret + now.length - line.length);
      ta.setSelectionRange(at, at);
    }
  });
}

// lines from a button: below the line with the caret, as far right as fits there; a blank line is replaced
export function insert(ta, lines) {
  const { t, from, to } = here(ta);
  const line = t.slice(from, to);
  const blank = line.trim().length === 0;
  const left = indent(line) + (opens(line) ? '  ' : '');
  const text = lines.split('\n').map(l => left + l).join('\n');
  put(ta, blank ? from : to, to, blank ? text : '\n' + text);
}

export function scrollIntoView(el) { el?.scrollIntoView({ block: 'nearest' }); }
