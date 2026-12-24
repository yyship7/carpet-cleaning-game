// Tiny dependency-free DOM shim for the headless tests (replaces jsdom).
// Only what src/game.js and test/run_game.js need. Canvas elements are backed by @napi-rs/canvas.
//   const { createWindow } = require('./mini_dom');
//   const win = createWindow({ width: 390, height: 844, dpr: 2, storage: {...} });   // installs itself on globalThis
//   win.advance(ms)  -> runs due timers + one rAF batch on the virtual clock
// media: ['pointer: fine'] makes matchMedia queries containing that text match (default: a phone, nothing matches).
// The scripts run in this realm (vm.runInThisContext), which is far faster than a vm context.
'use strict';
const vm = require('vm');
const fs = require('fs');
const { createCanvas } = require('@napi-rs/canvas');

const VOID = new Set(['br', 'hr', 'img', 'input', 'link', 'meta', 'source', 'area', 'base', 'col', 'embed', 'track', 'wbr']);
const RAW = new Set(['style', 'script', 'textarea', 'title']);
const SVG_NS = 'http://www.w3.org/2000/svg', HTML_NS = 'http://www.w3.org/1999/xhtml';
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', times: '×', middot: '·' };
const decode = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => {
  if (e[0] === '#') return String.fromCodePoint(/^#x/i.test(e) ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
  return ENT[e] !== undefined ? ENT[e] : m;
});
const escText = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escAttr = (s) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
const camel = (s) => s.startsWith('--') ? s : s.replace(/-([a-z])/g, (m, c) => c.toUpperCase());
const kebab = (s) => s.startsWith('--') ? s : s.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase());

// ---------------------------------------------------------------- events
class EventS {
  constructor(type, init) {
    this.type = type; this.bubbles = !!(init && init.bubbles); this.cancelable = !!(init && init.cancelable);
    this.defaultPrevented = false; this.target = null; this.currentTarget = null; this.timeStamp = globalThis.performance ? performance.now() : 0;
    this._stop = false; this._stopNow = false;
  }
  preventDefault() { if (this.cancelable) this.defaultPrevented = true; }
  stopPropagation() { this._stop = true; }
  stopImmediatePropagation() { this._stop = this._stopNow = true; }
}
class MouseEventS extends EventS {
  constructor(type, init) {
    super(type, init); init = init || {};
    for (const k of ['clientX', 'clientY', 'button', 'buttons', 'detail']) this[k] = init[k] || 0;
    for (const k of ['ctrlKey', 'shiftKey', 'altKey', 'metaKey']) this[k] = !!init[k];
    this.pageX = this.clientX; this.pageY = this.clientY; this.x = this.clientX; this.y = this.clientY;
  }
}
class PointerEventS extends MouseEventS {
  constructor(type, init) {
    super(type, init); init = init || {};
    this.pointerId = init.pointerId == null ? 1 : init.pointerId; this.pointerType = init.pointerType || 'touch';
    this.isPrimary = init.isPrimary !== false; this.pressure = init.pressure == null ? 0.5 : init.pressure;
    this._co = init.coalesced || [];
  }
  getCoalescedEvents() { return this._co; }
}
class WheelEventS extends MouseEventS {
  constructor(type, init) { super(type, init); init = init || {}; for (const k of ['deltaX', 'deltaY', 'deltaZ', 'deltaMode']) this[k] = init[k] || 0; }
}
class KeyboardEventS extends EventS {
  constructor(type, init) { super(type, init); init = init || {}; this.key = init.key || ''; this.code = init.code || ''; this.repeat = !!init.repeat; for (const k of ['ctrlKey', 'shiftKey', 'altKey', 'metaKey']) this[k] = !!init[k]; }
}
class CustomEventS extends EventS { constructor(t, i) { super(t, i); this.detail = i && i.detail; } }

const ET = {   // event-target mixin (elements, document, window)
  addEventListener(type, fn, opt) {
    if (!fn) return;
    const L = this._ls || (this._ls = Object.defineProperty({}, 'x', { enumerable: false, value: 0 }));
    const cap = opt === true || !!(opt && opt.capture), a = L[type] || (L[type] = []);
    if (!a.some(l => l.fn === fn && l.cap === cap)) a.push({ fn, cap, once: !!(opt && opt.once) });
  },
  removeEventListener(type, fn, opt) {
    const cap = opt === true || !!(opt && opt.capture), a = this._ls && this._ls[type];
    if (a) this._ls[type] = a.filter(l => !(l.fn === fn && l.cap === cap));
  },
  dispatchEvent(e) {
    // browsers do not deliver clicks to a disabled button (nor through its children)
    if (e.type === 'click') for (let n = this; n && n.nodeType === 1; n = n.parentNode) if (n.localName === 'button' && n.disabled) return true;
    e.target = this;
    const path = [this];
    for (let n = this.parentNode; n; n = n.parentNode) path.push(n);
    if (path[path.length - 1].nodeType === 9) path.push(state.win);
    const fire = (n, phase) => {
      e.currentTarget = n;
      const a = n._ls && n._ls[e.type];
      if (a) for (const l of a.slice()) {
        if ((phase === 1 && !l.cap) || (phase === 3 && l.cap)) continue;
        if (l.once) n.removeEventListener(e.type, l.fn, l.cap);
        try { typeof l.fn === 'function' ? l.fn.call(n, e) : l.fn.handleEvent(e); } catch (err) { state.onError(err, 'listener ' + e.type); }
        if (e._stopNow) return;
      }
      const h = n['on' + e.type];
      if (phase !== 1 && typeof h === 'function') { try { if (h.call(n, e) === false) e.preventDefault(); } catch (err) { state.onError(err, 'on' + e.type); } }
    };
    for (let k = path.length - 1; k > 0 && !e._stop; k--) fire(path[k], 1);
    if (!e._stop) fire(path[0], 2);
    if (e.bubbles) for (let k = 1; k < path.length && !e._stop; k++) fire(path[k], 3);
    e.currentTarget = null;
    return !e.defaultPrevented;
  }
};

// ---------------------------------------------------------------- nodes
class Node {
  constructor(type) { this.nodeType = type; this.parentNode = null; this.childNodes = []; }
  get parentElement() { return this.parentNode && this.parentNode.nodeType === 1 ? this.parentNode : null; }
  get firstChild() { return this.childNodes[0] || null; }
  get lastChild() { return this.childNodes[this.childNodes.length - 1] || null; }
  _sib(d) { const p = this.parentNode; return p ? p.childNodes[p.childNodes.indexOf(this) + d] || null : null; }
  get nextSibling() { return this._sib(1); }
  get previousSibling() { return this._sib(-1); }
  get isConnected() { let n = this; while (n.parentNode) n = n.parentNode; return n.nodeType === 9; }
  get ownerDocument() { return state.doc; }
  hasChildNodes() { return this.childNodes.length > 0; }
  contains(o) { for (; o; o = o.parentNode) if (o === this) return true; return false; }
  insertBefore(n, ref) {
    if (n.nodeType === 11) { for (const c of n.childNodes.slice()) this.insertBefore(c, ref); return n; }
    if (n.contains(this)) throw new Error('HierarchyRequestError');
    if (n.parentNode) n.parentNode.removeChild(n);
    const k = ref ? this.childNodes.indexOf(ref) : this.childNodes.length;
    if (k < 0) throw new Error('NotFoundError: insertBefore');
    this.childNodes.splice(k, 0, n); n.parentNode = this; return n;
  }
  appendChild(n) { return this.insertBefore(n, null); }
  removeChild(n) {
    const k = this.childNodes.indexOf(n); if (k < 0) throw new Error('NotFoundError: removeChild');
    this.childNodes.splice(k, 1); n.parentNode = null; return n;
  }
  replaceChild(n, old) { this.insertBefore(n, old); return this.removeChild(old); }
  remove() { if (this.parentNode) this.parentNode.removeChild(this); }
  get textContent() { return this.childNodes.map(c => c.textContent).join(''); }
  set textContent(v) {
    for (const c of this.childNodes) c.parentNode = null;
    this.childNodes = []; v = v == null ? '' : String(v); if (v) this.appendChild(new Text(v));
  }
}
class Text extends Node {
  constructor(s) { super(3); this.data = String(s); }
  get textContent() { return this.data; } set textContent(v) { this.data = String(v); }
  get nodeValue() { return this.data; } set nodeValue(v) { this.data = String(v); }
}
const nodeOf = (x) => x instanceof Node ? x : new Text(x);
// members shared by Element, Document and DocumentFragment
class Parent extends Node {
  get children() { return this.childNodes.filter(c => c.nodeType === 1); }
  get childElementCount() { return this.children.length; }
  get firstElementChild() { return this.children[0] || null; }
  get lastElementChild() { const c = this.children; return c[c.length - 1] || null; }
  append(...a) { for (const x of a) this.appendChild(nodeOf(x)); }
  prepend(...a) { const f = this.firstChild; for (const x of a) this.insertBefore(nodeOf(x), f); }
  replaceChildren(...a) { this.textContent = ''; this.append(...a); }
  _all(out) { for (const c of this.childNodes) if (c.nodeType === 1) { out.push(c); c._all(out); } return out; }
  querySelectorAll(sel) { const S = parseSel(sel); return this._all([]).filter(e => S.some(s => matchSel(e, s, s.length - 1, this))); }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  getElementsByClassName(c) { return this.querySelectorAll('.' + c.trim().split(/\s+/).join('.')); }
  getElementsByTagName(t) { return t === '*' ? this._all([]) : this.querySelectorAll(t); }
}
class Fragment extends Parent { constructor() { super(11); } }

function makeStyle() {
  const props = {};
  const api = {
    setProperty(k, v) { if (v == null || v === '') delete props[camel(k)]; else props[camel(k)] = String(v); },
    getPropertyValue(k) { return props[camel(k)] || ''; },
    removeProperty(k) { const o = props[camel(k)] || ''; delete props[camel(k)]; return o; }
  };
  return new Proxy(props, {
    get(t, k) {
      if (typeof k !== 'string') return t[k];
      if (k === 'cssText') return Object.keys(t).map(p => kebab(p) + ': ' + t[p] + ';').join(' ');
      return Object.prototype.hasOwnProperty.call(api, k) ? api[k] : (t[camel(k)] !== undefined ? t[camel(k)] : '');
    },
    set(t, k, v) {
      if (k === 'cssText') { for (const p in t) delete t[p]; for (const d of String(v).split(';')) { const c = d.indexOf(':'); if (c > 0) api.setProperty(d.slice(0, c).trim(), d.slice(c + 1).trim()); } }
      else api.setProperty(k, v);
      return true;
    }
  });
}
class ClassList {
  constructor(el) { this.el = el; }
  _g() { return (this.el.getAttribute('class') || '').split(/\s+/).filter(Boolean); }
  _s(a) { this.el.setAttribute('class', a.join(' ')); }
  contains(c) { return this._g().includes(c); }
  add(...cs) { const a = this._g(); for (const c of cs) if (!a.includes(c)) a.push(c); this._s(a); }
  remove(...cs) { this._s(this._g().filter(c => !cs.includes(c))); }
  toggle(c, f) { const on = f === undefined ? !this.contains(c) : !!f; on ? this.add(c) : this.remove(c); return on; }
  replace(a, b) { const had = this.contains(a); if (had) { this.remove(a); this.add(b); } return had; }
  get length() { return this._g().length; } item(k) { return this._g()[k] || null; }
  [Symbol.iterator]() { return this._g()[Symbol.iterator](); }
}
class Element extends Parent {
  constructor(tag, ns) { super(1); this.namespaceURI = ns || HTML_NS; this.localName = ns === SVG_NS ? tag : tag.toLowerCase(); this._at = new Map(); this.scrollTop = 0; this.scrollLeft = 0; }
  get tagName() { return this.namespaceURI === HTML_NS ? this.localName.toUpperCase() : this.localName; }
  get nodeName() { return this.tagName; }
  setAttribute(k, v) { v = String(v); if (k === 'style') this.style.cssText = v; else this._at.set(k, v); }
  setAttributeNS(ns, k, v) { this.setAttribute(k, v); }
  getAttribute(k) { if (k === 'style') return this._style ? this._style.cssText : null; return this._at.has(k) ? this._at.get(k) : null; }
  hasAttribute(k) { return k === 'style' ? !!this._style : this._at.has(k); }
  removeAttribute(k) { if (k === 'style') this._style = null; else this._at.delete(k); }
  toggleAttribute(k, f) { const on = f === undefined ? !this.hasAttribute(k) : !!f; on ? this.setAttribute(k, '') : this.removeAttribute(k); return on; }
  get id() { return this.getAttribute('id') || ''; } set id(v) { this.setAttribute('id', v); }
  get className() { return this.getAttribute('class') || ''; } set className(v) { this.setAttribute('class', v); }
  get classList() { return this._cl || (this._cl = new ClassList(this)); }
  get style() { return this._style || (this._style = makeStyle()); } set style(v) { this.style.cssText = v; }
  get dataset() {
    const el = this;
    return new Proxy({}, { get: (t, k) => { const v = el.getAttribute('data-' + kebab(String(k))); return v == null ? undefined : v; },
      set: (t, k, v) => { el.setAttribute('data-' + kebab(k), v); return true; }, has: (t, k) => el.hasAttribute('data-' + kebab(String(k))) });
  }
  get innerHTML() { return this.childNodes.map(outer).join(''); }
  set innerHTML(v) { this.textContent = ''; parseHTML(String(v == null ? '' : v), this); }
  get outerHTML() { return outer(this); }
  insertAdjacentHTML(pos, html) {
    const f = new Element('div'); f.innerHTML = html; const ns = f.childNodes.slice();
    const [p, r] = pos === 'beforebegin' ? [this.parentNode, this] : pos === 'afterbegin' ? [this, this.firstChild] : pos === 'beforeend' ? [this, null] : [this.parentNode, this.nextSibling];
    for (const n of ns) p.insertBefore(n, r);
  }
  get innerText() { return this.textContent; } set innerText(v) { this.textContent = v; }
  matches(sel) { return parseSel(sel).some(s => matchSel(this, s, s.length - 1, null)); }
  closest(sel) { for (let n = this; n && n.nodeType === 1; n = n.parentNode) if (n.matches(sel)) return n; return null; }
  click() { this.dispatchEvent(new MouseEventS('click', { bubbles: true, cancelable: true })); }
  focus() {} blur() {} animate() { return { cancel() {}, finished: Promise.resolve(), onfinish: null }; }
  setPointerCapture(id) { this._cap = id; } releasePointerCapture() { this._cap = null; } hasPointerCapture(id) { return this._cap === id; }
  // no layout engine: a box is known only when px sizes are set inline (or via el._rect in a test)
  getBoundingClientRect() {
    if (this._rect) return this._rect;
    const px = (k) => { const m = /^(-?[\d.]+)px$/.exec(this._style ? this._style[k] : ''); return m ? +m[1] : 0; };
    const left = px('left'), top = px('top'), width = px('width'), height = px('height');
    return { left, top, x: left, y: top, width, height, right: left + width, bottom: top + height };
  }
  get clientWidth() { return this._fill ? state.win.innerWidth : Math.round(this.getBoundingClientRect().width); }
  get clientHeight() { return this._fill ? state.win.innerHeight : Math.round(this.getBoundingClientRect().height); }
  get offsetWidth() { return this.clientWidth; } get offsetHeight() { return this.clientHeight; }
  get offsetLeft() { return this.getBoundingClientRect().left; } get offsetTop() { return this.getBoundingClientRect().top; }
}
for (const p of ['disabled', 'hidden', 'checked']) Object.defineProperty(Element.prototype, p, { get() { return this.hasAttribute(p); }, set(v) { this.toggleAttribute(p, !!v); } });
for (const p of ['type', 'title', 'value', 'href', 'src']) Object.defineProperty(Element.prototype, p, { get() { return this.getAttribute(p) || ''; }, set(v) { this.setAttribute(p, v); } });

// canvas.muted = true skips the actual painting on that canvas (long simulated washes run much faster)
// @napi-rs/canvas only records what is drawn and keeps a copy of every picture used, until the picture is used somewhere.
// Using it once in a while makes it paint and forget, or a long test needs gigabytes.
const COPIES = new Set(['drawImage', 'putImageData']), FLUSH_BYTES = 24e6;
let sink = null;
function flush(cv) { sink = sink || createCanvas(1, 1).getContext('2d'); sink.drawImage(cv, 0, 0); sink.getImageData(0, 0, 1, 1); }
// a full clear makes everything recorded before it pointless: drop it instead of painting it (setting the width does that, and resets the pen)
const PEN = ['fillStyle', 'strokeStyle', 'lineWidth', 'lineCap', 'lineJoin', 'font', 'textAlign', 'textBaseline', 'globalAlpha', 'globalCompositeOperation', 'imageSmoothingEnabled', 'imageSmoothingQuality'];
function forget(cv, c) { const keep = PEN.map(k => c[k]); cv.width = cv.width; PEN.forEach((k, i) => { c[k] = keep[i]; }); }
const PAINT = new Set(['fill', 'stroke', 'drawImage', 'fillRect', 'strokeRect', 'clearRect', 'fillText', 'strokeText']);
class CanvasEl extends Element {
  constructor() { super('canvas'); this._w = 300; this._h = 150; this._backing = null; this._ctx = null; this._held = 0; this._depth = 0; }
  get width() { return this._w; } set width(v) { this._dim('_w', 'width', v); }
  get height() { return this._h; } set height(v) { this._dim('_h', 'height', v); }
  _dim(a, b, v) { v = Math.max(0, v | 0); this[a] = v; if (this._backing) this._backing[b] = Math.max(1, v); }
  getContext(type) {
    if (type !== '2d') return null;
    if (this._ctx) return this._ctx;
    const el = this, t = backing(this).getContext('2d'), fns = new Map();
    return (this._ctx = new Proxy(t, {
      get(tt, k) {
        if (k === 'canvas') return el;
        const v = tt[k];
        if (typeof v !== 'function') return v;
        let f = fns.get(k);
        if (!f) {
          f = (k === 'drawImage' || k === 'createPattern') ? (img, ...a) => {
            if (img instanceof CanvasEl && (!img._w || !img._h)) throw new Error('InvalidStateError: ' + String(k) + ' with a 0-sized canvas');
            return tt[k](img instanceof CanvasEl ? backing(img) : img, ...a);
          } : v.bind(tt);
          if (PAINT.has(k)) { const g = f; f = (...a) => el.muted ? undefined : g(...a); }
          if (COPIES.has(k)) { const g = f; f = (...a) => { const v = g(...a); if (!el.muted && (el._held += (a[0].width * a[0].height || 0) * 4) > FLUSH_BYTES) { el._held = 0; flush(el._backing); } return v; }; }
          if (k === 'save' || k === 'restore') { const g = f; f = () => { el._depth = Math.max(0, el._depth + (k === 'save' ? 1 : -1)); return g(); }; }
          if (k === 'clearRect') { const g = f; f = (x, y, w, h) => {
            const m = tt.getTransform();
            if (!el.muted && el._held > FLUSH_BYTES / 4 && !el._depth && !x && !y && w >= el._w && h >= el._h && m.a === 1 && m.d === 1 && !m.b && !m.c && !m.e && !m.f) { el._held = 0; forget(el._backing, tt); } else g(x, y, w, h);
          }; }
          fns.set(k, f);
        }
        return f;
      },
      set(tt, k, v) { tt[k] = v; return true; }
    }));
  }
  toDataURL() { return backing(this).toDataURL('image/png'); }
  toBlob(cb) { const b = backing(this).toBuffer('image/png'); state.win.setTimeout(() => cb(b), 0); }
}
function backing(el) { return el._backing || (el._backing = createCanvas(Math.max(1, el._w), Math.max(1, el._h))); }

class Document extends Parent {
  constructor() {
    super(9); this.hidden = false; this.visibilityState = 'visible'; this.readyState = 'complete'; this.title = '';
    this.documentElement = this.appendChild(new Element('html'));
    this.head = this.documentElement.appendChild(new Element('head')); this.body = this.documentElement.appendChild(new Element('body'));
    this.body._fill = this.documentElement._fill = true; this.fonts = { ready: Promise.resolve() }; this.activeElement = this.body;
  }
  createElement(t) { return String(t).toLowerCase() === 'canvas' ? new CanvasEl() : new Element(String(t)); }
  createElementNS(ns, t) { return ns === HTML_NS ? this.createElement(t) : new Element(t, ns); }
  createTextNode(s) { return new Text(s); }
  createDocumentFragment() { return new Fragment(); }
  getElementById(id) { return this._all([]).find(e => e.id === id) || null; }
}
Object.assign(Node.prototype, ET);

// ---------------------------------------------------------------- html
function outer(n) {
  if (n.nodeType === 3) return n.parentNode && RAW.has(n.parentNode.localName) ? n.data : escText(n.data);
  const at = [...n._at].map(([k, v]) => ` ${k}="${escAttr(v)}"`).join('') + (n._style && n._style.cssText ? ` style="${escAttr(n._style.cssText)}"` : '');
  const open = `<${n.localName}${at}>`;
  return VOID.has(n.localName) ? open : open + n.childNodes.map(outer).join('') + `</${n.localName}>`;
}
function parseHTML(html, root) {
  const tok = /<!--[\s\S]*?-->|<!doctype[^>]*>|<\/([a-zA-Z][\w:-]*)\s*>|<([a-zA-Z][\w:-]*)((?:\s+[^\s=>\/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*(\/?)>|[^<]+|</gi;
  let cur = root, m;
  while ((m = tok.exec(html))) {
    if (m[1]) {
      let n = cur; const t = m[1].toLowerCase();
      while (n !== root && n.localName.toLowerCase() !== t) n = n.parentNode;
      if (n !== root) cur = n.parentNode;
    } else if (m[2]) {
      const t = m[2], svg = t.toLowerCase() === 'svg' || cur.namespaceURI === SVG_NS;
      const e = svg ? new Element(t, SVG_NS) : state.doc.createElement(t);
      const ar = /([^\s=\/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s]+)))?/g; let a;
      while ((a = ar.exec(m[3]))) e.setAttribute(a[1], decode(a[2] !== undefined ? a[2] : a[3] !== undefined ? a[3] : a[4] || ''));
      cur.appendChild(e);
      if (RAW.has(e.localName)) {
        const end = html.toLowerCase().indexOf('</' + e.localName, tok.lastIndex), stop = end < 0 ? html.length : end;
        if (stop > tok.lastIndex) e.appendChild(new Text(html.slice(tok.lastIndex, stop)));
        tok.lastIndex = stop; cur = e;
      } else if (!(svg ? m[4] : VOID.has(e.localName))) cur = e;
    } else if (!/^<!/.test(m[0])) cur.appendChild(new Text(decode(m[0])));
  }
}

// ---------------------------------------------------------------- selectors: tag #id .class [a] [a="v"] [a^=v] :not(simple) :first-child :last-child, ' ' '>' '+' '~', ','
const selCache = new Map();
function parseSel(sel) {
  let r = selCache.get(sel); if (r) return r;
  r = splitTop(sel).map(one => {
    const parts = []; let s = one.trim(), comb = '';
    while (s) {
      const c = /^\s*([>+~])\s*|^\s+/.exec(s);
      if (c) { comb = c[1] || ' '; s = s.slice(c[0].length); continue; }
      const m = /^(?:[\w*-]+|#[\w-]+|\.[\w-]+|\[[^\]]*\]|:[\w-]+(?:\([^)]*\))?)+/.exec(s);
      if (!m) throw new SyntaxError('mini_dom: unsupported selector ' + sel);
      const p = { comb: parts.length ? comb || ' ' : '', tests: [] };
      for (const t of m[0].match(/\[[^\]]*\]|:[\w-]+(?:\([^)]*\))?|[#.]?[\w*-]+/g)) p.tests.push(simple(t, sel));
      parts.push(p); s = s.slice(m[0].length); comb = '';
    }
    return parts;
  });
  selCache.set(sel, r); return r;
}
function splitTop(s) { const out = []; let d = 0, c = ''; for (const ch of s) { if (ch === '(' || ch === '[') d++; if (ch === ')' || ch === ']') d--; if (ch === ',' && !d) { out.push(c); c = ''; } else c += ch; } out.push(c); return out; }
function simple(t, sel) {
  if (t === '*') return () => true;
  if (t[0] === '#') return (e) => e.id === t.slice(1);
  if (t[0] === '.') return (e) => e.classList.contains(t.slice(1));
  if (t[0] === '[') {
    const m = /^\[\s*([\w:-]+)\s*(?:([~^$*|]?=)\s*(?:"([^"]*)"|'([^']*)'|([^\]\s]*))\s*)?\]$/.exec(t);
    if (!m) throw new SyntaxError('mini_dom: unsupported selector ' + sel);
    const v = m[3] !== undefined ? m[3] : m[4] !== undefined ? m[4] : m[5];
    return (e) => { const a = e.getAttribute(m[1]); if (a == null) return false;
      switch (m[2]) { case undefined: return true; case '=': return a === v; case '^=': return a.startsWith(v); case '$=': return a.endsWith(v); case '*=': return a.includes(v); case '~=': return a.split(/\s+/).includes(v); default: return a === v || a.startsWith(v + '-'); } };
  }
  if (t[0] === ':') {
    const m = /^:([\w-]+)(?:\((.*)\))?$/.exec(t);
    if (m[1] === 'not') { const s = parseSel(m[2]); return (e) => !s.some(q => matchSel(e, q, q.length - 1, null)); }
    if (m[1] === 'first-child') return (e) => !!e.parentNode && e.parentNode.children[0] === e;
    if (m[1] === 'last-child') return (e) => !!e.parentNode && e.parentNode.lastElementChild === e;
    if (m[1] === 'disabled') return (e) => e.disabled;
    throw new SyntaxError('mini_dom: unsupported selector ' + sel);
  }
  return (e) => e.localName.toLowerCase() === t.toLowerCase();
}
function matchSel(e, parts, k, scope) {
  if (!parts[k].tests.every(f => f(e))) return false;
  if (k === 0) return true;
  const c = parts[k].comb;
  if (c === '>') return !!e.parentElement && matchSel(e.parentElement, parts, k - 1, scope);
  if (c === ' ') { for (let n = e.parentElement; n; n = n.parentElement) if (matchSel(n, parts, k - 1, scope)) return true; return false; }
  const sib = e.parentNode ? e.parentNode.children : [], at = sib.indexOf(e);
  if (c === '+') return at > 0 && matchSel(sib[at - 1], parts, k - 1, scope);
  for (let j = 0; j < at; j++) if (matchSel(sib[j], parts, k - 1, scope)) return true;
  return false;
}

// ---------------------------------------------------------------- window
const state = { win: null, doc: null, onError(e) { throw e; } };
const real = { setTimeout, clearTimeout, setInterval, clearInterval, performance };
class Storage {
  constructor(o) { this._m = new Map(Object.entries(o || {})); }
  getItem(k) { return this._m.has(String(k)) ? this._m.get(String(k)) : null; }
  setItem(k, v) { this._m.set(String(k), String(v)); }
  removeItem(k) { this._m.delete(String(k)); } clear() { this._m.clear(); }
  get length() { return this._m.size; } key(i) { return [...this._m.keys()][i] || null; }
}
// Installs a fresh window/document on globalThis (window === globalThis). Calling it again gives a clean page:
// old listeners, timers and animation frames are gone, so a second game can be started (e.g. with an old save).
function createWindow(opt) {
  opt = Object.assign({ width: 390, height: 844, dpr: 2, storage: null, clock: 'virtual', media: [], html: '<div id="app"></div>', onError: null }, opt || {});
  const G = globalThis, def = (k, v) => Object.defineProperty(G, k, { value: v, configurable: true, writable: true, enumerable: true });
  const c = { now: 0, id: 1, timers: new Map(), raf: [] };
  state.win = G; state.onError = opt.onError || ((e) => { throw e; });
  G._ls = undefined;
  for (const k in ET) def(k, ET[k]);
  state.doc = new Document(); def('document', state.doc);
  def('window', G); def('self', G); def('top', G); def('parent', G);
  state.doc.body.innerHTML = opt.html; for (const e of state.doc.body.children) e._fill = true;
  def('innerWidth', opt.width); def('innerHeight', opt.height); def('devicePixelRatio', opt.dpr);
  def('navigator', { userAgent: 'mini_dom', language: 'zh-CN', languages: ['zh-CN'], maxTouchPoints: 5, vibrations: 0, vibrate() { this.vibrations++; return true; } });
  def('localStorage', new Storage(opt.storage)); def('sessionStorage', new Storage());
  def('location', { href: 'https://localhost/', protocol: 'https:', host: 'localhost', search: '', hash: '' });
  def('Event', EventS); def('MouseEvent', MouseEventS); def('PointerEvent', PointerEventS); def('CustomEvent', CustomEventS); def('WheelEvent', WheelEventS); def('KeyboardEvent', KeyboardEventS);
  def('Node', Node); def('Element', Element); def('HTMLElement', Element); def('HTMLCanvasElement', CanvasEl);
  def('matchMedia', (q) => ({ matches: opt.media.some(m => q.includes(m)),   /* media: ['pointer: fine', ...] = a computer with a mouse */ media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
  def('getComputedStyle', (e) => e.style);
  def('requestAnimationFrame', (f) => { const id = c.id++; c.raf.push({ id, f }); return id; });
  def('cancelAnimationFrame', (id) => { c.raf = c.raf.filter(r => r.id !== id); });
  if (opt.clock === 'virtual') {
    // timers, rAF and performance.now() share one clock that only advance() moves
    const add = (f, ms, rep, a) => { const id = c.id++; c.timers.set(id, { id, f, a, at: c.now + Math.max(0, +ms || 0), rep: rep ? Math.max(1, +ms || 0) : 0 }); return id; };
    def('setTimeout', (f, ms, ...a) => add(f, ms, false, a)); def('setInterval', (f, ms, ...a) => add(f, ms, true, a));
    def('clearTimeout', (id) => { c.timers.delete(id); }); def('clearInterval', (id) => { c.timers.delete(id); });
    def('performance', { now: () => c.now, timeOrigin: 0, mark() {}, measure() {} });
  } else for (const k in real) def(k, real[k]);
  const guard = (f, a, where) => { try { f(...a); } catch (e) { state.onError(e, where); } };
  def('advance', (ms) => {
    const end = c.now + (ms == null ? 1000 / 60 : ms);
    for (let g = 0; g < 1e5; g++) {
      let nx = null; for (const t of c.timers.values()) if (t.at <= end && (!nx || t.at < nx.at || (t.at === nx.at && t.id < nx.id))) nx = t;
      if (!nx) break;
      c.now = Math.max(c.now, nx.at);
      if (nx.rep) nx.at += nx.rep; else c.timers.delete(nx.id);
      if (typeof nx.f === 'function') guard(nx.f, nx.a, 'timer');
    }
    c.now = end;
    const q = c.raf; c.raf = []; for (const r of q) guard(r.f, [c.now], 'raf');
    return c.now;
  });
  def('loadScript', (file) => vm.runInThisContext(fs.readFileSync(file, 'utf8'), { filename: file }));
  return G;
}
module.exports = { createWindow, backing, real, Element, CanvasEl, EventS, MouseEventS, PointerEventS };
