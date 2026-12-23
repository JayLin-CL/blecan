// database page: dragging over the bits of a message (mouse and touch), and the space bar of the signal finder

// tells .NET the bit where the drag began and the bit under the pointer, while the grid has data-editing="1"
export function bits(el, ref) {
  if (el._bits) return;
  el._bits = true;
  let from = -1, last = -1;
  const at = e => {
    const c = document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-bit]');
    return c && el.contains(c) ? +c.dataset.bit : -1;
  };
  el.addEventListener('pointerdown', e => {
    if (el.dataset.editing !== '1' || e.button > 0) return;
    const b = at(e);
    if (b < 0) return;
    from = last = b;
    el.setPointerCapture(e.pointerId);
    e.preventDefault();
    ref.invokeMethodAsync('Picked', from, b);
  });
  el.addEventListener('pointermove', e => {
    if (from < 0) return;
    const b = at(e);
    if (b < 0 || b === last) return;
    last = b;
    ref.invokeMethodAsync('Picked', from, b);
  });
  const end = () => { from = -1; };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
}

// space or Enter outside a text field: the big button of the signal finder (once per press)
export function keys(el, ref) {
  if (el._keys) return;
  el._keys = true;
  el.addEventListener('keydown', e => {
    if (e.key !== ' ' && e.key !== 'Enter') return;
    const t = e.target.tagName;
    if (t === 'INPUT' && e.target.type !== 'checkbox' || t === 'TEXTAREA' || t === 'SELECT') return;
    e.preventDefault();
    if (!e.repeat) ref.invokeMethodAsync('Space');
  });
}

export function focus(el) { el?.focus({ preventScroll: true }); }
