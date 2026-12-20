// Tiny DOM helper: h('button', { class: 'x', onclick: fn }, 'text', childNode). Text is always set as text (never as HTML).
export function h(tag, attrs = {}, ...children) {
  const doc = globalThis.document;
  const el = doc.createElement(tag);
  for (const [key, value] of Object.entries(attrs ?? {})) {
    if (value === undefined || value === null || value === false) continue;
    if (key.startsWith('on') && typeof value === 'function') el.addEventListener(key.slice(2), value);
    else if (key === 'class') el.className = value;
    else if (key === 'value') el.value = value;
    else if (key === 'checked' || key === 'disabled') el[key] = Boolean(value);
    else el.setAttribute(key, value === true ? '' : String(value));
  }
  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue;
    el.append(child instanceof globalThis.Node ? child : doc.createTextNode(String(child)));
  }
  return el;
}

/** Replace everything inside `root` with the given nodes. */
export function mount(root, ...nodes) {
  root.replaceChildren(...nodes.flat().filter(Boolean));
}
