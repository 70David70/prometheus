//plugins/web-dev/lib/layout.js
'use strict';
// pageOutline runs INSIDE the page (it is sent as text), so it must not use anything from this file.
function pageOutline(o) {
  var root;
  try { root = document.querySelector(o.selector); } catch (e) { return { error: 'Invalid selector: ' + o.selector }; }
  if (!root) return { error: 'No element matches ' + o.selector };
  var vw = window.innerWidth, vh = window.innerHeight;
  var lines = [], hiddenSkipped = 0, truncated = false;
  var visits = 0, t0 = Date.now();
  var SKIP = { SCRIPT: 1, STYLE: 1, NOSCRIPT: 1, TEMPLATE: 1, LINK: 1, META: 1 };
  function short(t, n) { t = String(t || '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n) + '…' : t; }
  function label(el) {
    var s = el.tagName.toLowerCase();
    if (el.id) s += '#' + el.id;
    var c = typeof el.className === 'string' ? el.className.trim().split(/\s+/).filter(Boolean).slice(0, 2) : [];
    if (c.length) s += '.' + c.join('.');
    return s;
  }
  function ownText(el) {
    var t = '';
    for (var n = el.firstChild; n; n = n.nextSibling) if (n.nodeType === 3) t += n.nodeValue;
    return short(t, 40);
  }
  function nameOf(el) {
    var n = el.getAttribute('aria-label') || el.getAttribute('alt') || el.getAttribute('title') || '';
    if (!n && el.labels && el.labels.length) n = el.labels[0].textContent;
    if (!n) n = ownText(el) || short(el.textContent, 40);
    if (!n) n = el.getAttribute('placeholder') || '';
    return short(n, 40);
  }
  function roleOf(el) {
    var r = el.getAttribute('role'); if (r) return r;
    var t = el.tagName;
    if (t === 'A' && el.hasAttribute('href')) return 'link';
    if (t === 'BUTTON') return 'button';
    if (t === 'INPUT' || t === 'SELECT' || t === 'TEXTAREA') return 'field';
    if (t === 'IMG') return 'img';
    if (/^H[1-6]$/.test(t)) return 'heading';
    return '';
  }
  function walk(el, depth) {
    if (lines.length >= o.maxNodes || ++visits > 5000 || Date.now() - t0 > 250) { truncated = true; return; }
    if (SKIP[el.tagName] || el.id === '__prometheus_overlay') return;
    var cs = getComputedStyle(el);
    if (cs.display === 'none') { hiddenSkipped++; return; }
    var r = el.getBoundingClientRect();
    var flags = [];
    if (cs.visibility === 'hidden' || cs.opacity === '0') flags.push('invisible');
    if (r.width === 0 || r.height === 0) flags.push('zero-size');
    if (r.right > vw + 1) flags.push('past-right-edge');
    if (el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 1) flags.push('content-wider-than-box');
    var role = roleOf(el), emit = true, line;
    if (o.mode === 'a11y') {
      emit = !!role;
      if ((role === 'link' || role === 'button' || role === 'field') && !nameOf(el)) flags.push('NO-NAME');
      if (role === 'img' && !el.hasAttribute('alt')) flags.push('NO-ALT');
      if (el.tabIndex > 0) flags.push('tabindex>0');
    }
    if (emit) {
      line = new Array(depth + 1).join('  ') + label(el) + (role ? ' <' + role + '>' : '') +
        ' @' + Math.round(r.left) + ',' + Math.round(r.top) + ' ' + Math.round(r.width) + 'x' + Math.round(r.height);
      var tx = o.mode === 'a11y' ? nameOf(el) : ownText(el);
      if (tx) line += ' "' + tx + '"';
      if (flags.length) line += ' [' + flags.join(' ') + ']';
      if (o.mode === 'styles') {
        line += ' {display:' + cs.display + ' position:' + cs.position + ' color:' + cs.color +
          ' bg:' + cs.backgroundColor + ' font:' + cs.fontSize + ' z:' + cs.zIndex + '}';
      }
      lines.push(line);
    }
    if (depth < o.depth) for (var i = 0; i < el.children.length; i++) walk(el.children[i], depth + 1);
  }
  walk(root, 0);
  var de = document.documentElement;
  var vv = window.visualViewport;
  return {
    viewport: { w: vw, h: vh },
    layout: { w: de.clientWidth, h: de.clientHeight },
    visual: vv ? { w: Math.round(vv.width), h: Math.round(vv.height), scale: Math.round(vv.scale * 100) / 100 } : null,
    dpr: window.devicePixelRatio, outer: { w: window.outerWidth, h: window.outerHeight },
    doc: { w: de.scrollWidth, h: de.scrollHeight },
    horizontalOverflow: de.scrollWidth > de.clientWidth + 1,
    nodes: lines.length, truncated: truncated, hiddenSkipped: hiddenSkipped, outline: lines.join('\n')
  };
}

// pageSnapshot runs INSIDE the page (sent as text): a cheap digest pushed with tool results,
// so the AI does not spend a turn fetching what the tool already knows.
function pageSnapshot() {
  var de = document.documentElement, b = document.body;
  var text = b ? String(b.innerText || '').replace(/\s+/g, ' ').trim() : '';
  function q(s) { try { return document.querySelectorAll(s).length; } catch (e) { return 0; } }
  var ae = document.activeElement, aeLabel = '';
  if (ae && ae !== b && ae !== de && ae.tagName) { aeLabel = ae.tagName.toLowerCase(); if (ae.id) aeLabel += '#' + ae.id; }
  return {
    nodes: document.getElementsByTagName('*').length,
    textChars: text.length,
    controls: q('a[href],button,input,select,textarea,[role="button"]'),
    media: q('img,svg,canvas,video'),
    layout: { w: de.clientWidth, h: de.clientHeight },
    doc: { w: de.scrollWidth, h: de.scrollHeight },
    horizontalOverflow: de.scrollWidth > de.clientWidth + 1,
    bodyClasses: b ? String(b.className || '') : '',
    activeElement: aeLabel
  };
}
function buildSnapshotExpression() { return '(' + pageSnapshot.toString() + ')()'; }

function buildExpression(opts) { return '(' + pageOutline.toString() + ')(' + JSON.stringify(opts) + ')'; }
module.exports = { buildExpression, buildSnapshotExpression };