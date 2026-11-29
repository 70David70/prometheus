// plugins/web-dev/lib/audit.js
'use strict';
// Phase 5 quality gate. These functions run INSIDE the page (sent as text, like layout.js),
// so they must not use anything from this file. Both are bounded: visit cap + time budget.
// pageOffenders: which elements overflow the layout viewport's right edge.
// pageAudit: accessibility + performance findings, prioritized HIGH/MEDIUM/LOW.

function pageOffenders() {
  var de = document.documentElement;
  var lw = de.clientWidth;
  var out = { layoutWidth: lw, docWidth: de.scrollWidth, horizontalOverflow: de.scrollWidth > lw + 1, offenders: [] };
  var SKIP = { SCRIPT: 1, STYLE: 1, NOSCRIPT: 1, TEMPLATE: 1, LINK: 1, META: 1, HEAD: 1, TITLE: 1 };
  var visits = 0, t0 = Date.now(), truncated = false;
  function label(el) {
    var s = el.tagName.toLowerCase();
    if (el.id) s += '#' + el.id;
    var c = typeof el.className === 'string' ? el.className.trim().split(/\s+/).filter(Boolean).slice(0, 2) : [];
    if (c.length) s += '.' + c.join('.');
    return s;
  }
  function walk(el) {
    if (out.offenders.length >= 40 || ++visits > 4000 || Date.now() - t0 > 250) { truncated = true; return; }   // collect many, THEN sort widest-first
    if (SKIP[el.tagName] || el.id === '__prometheus_overlay') return;
    if (el.tagName === 'HTML' || el.tagName === 'BODY') {
      for (var i = 0; i < el.children.length; i++) walk(el.children[i]);
      return;
    }
    var cs = getComputedStyle(el);
    if (cs.display === 'none') return;
    if (cs.position === 'fixed') return;   // fixed elements cannot create scrollable page overflow
    var r = el.getBoundingClientRect();
    if (r.width > 0 && r.right > lw + 1) {
      out.offenders.push({ el: label(el), width: Math.round(r.width), right: Math.round(r.right) });
    }
    if (cs.overflowX !== 'visible' && r.right <= lw + 1) return;   // a scroll/clip container hides its children's overflow
    for (var j = 0; j < el.children.length; j++) walk(el.children[j]);
  }
  walk(de);
  out.offenders.sort(function (a, b) { return b.width - a.width; });
  out.offenders = out.offenders.slice(0, 5);
  out.truncated = truncated;
  return out;
}

function pageAudit() {
  var findings = [];
  var visits = 0, t0 = Date.now(), truncated = false;
  var SKIP = { SCRIPT: 1, STYLE: 1, NOSCRIPT: 1, TEMPLATE: 1, LINK: 1, META: 1, HEAD: 1, TITLE: 1 };
  function label(el) {
    var s = el.tagName.toLowerCase();
    if (el.id) s += '#' + el.id;
    var c = typeof el.className === 'string' ? el.className.trim().split(/\s+/).filter(Boolean).slice(0, 2) : [];
    if (c.length) s += '.' + c.join('.');
    return s;
  }
  function add(sev, text) { if (findings.length < 60) findings.push({ severity: sev, text: text }); }
  function nameOf(el) {
    var n = (el.getAttribute('aria-label') || '').trim();
    if (n) return n;
    var lb = el.getAttribute('aria-labelledby');
    if (lb) {
      var t = '';
      lb.split(/\s+/).forEach(function (id) { var e = document.getElementById(id); if (e) t += ' ' + (e.textContent || ''); });
      t = t.replace(/\s+/g, ' ').trim();
      if (t) return t;
    }
    var ti = (el.getAttribute('title') || '').trim();
    if (ti) return ti;
    var txt = (el.textContent || '').replace(/\s+/g, ' ').trim();
    if (txt) return txt;
    var img = el.querySelector ? el.querySelector('img[alt]') : null;
    if (img && (img.getAttribute('alt') || '').trim()) return img.getAttribute('alt').trim();
    return '';
  }
  function hasLabel(el) {
    if (el.labels && el.labels.length) return true;
    if ((el.getAttribute('aria-label') || '').trim()) return true;
    if (el.getAttribute('aria-labelledby')) return true;
    if ((el.getAttribute('title') || '').trim()) return true;
    if (el.closest && el.closest('label')) return true;
    return false;
  }
  var prevHeading = 0;
  function walk(el) {
    if (++visits > 5000 || Date.now() - t0 > 300) { truncated = true; return; }
    if (SKIP[el.tagName] || el.id === '__prometheus_overlay') return;
    var cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden') return;
    var tag = el.tagName;
    var r = el.getBoundingClientRect();
    var role = el.getAttribute('role');
    if (/^H[1-6]$/.test(tag)) {
      var lvl = Number(tag.charAt(1));
      if (prevHeading && lvl > prevHeading + 1) add('MEDIUM', 'heading order skips h' + prevHeading + ' -> h' + lvl + ' at ' + label(el));
      prevHeading = lvl;
    }
    var isField = (tag === 'INPUT' && !/^(hidden|button|submit|reset|image)$/i.test(el.type || 'text')) || tag === 'SELECT' || tag === 'TEXTAREA';
    var isControl = tag === 'BUTTON' || (tag === 'A' && el.hasAttribute('href')) || role === 'button';
    if (isControl && !nameOf(el)) add('HIGH', label(el) + ' has no accessible name');
    if (isField && !hasLabel(el)) add('MEDIUM', label(el) + ' has no label');
    var inlineLink = tag === 'A' && cs.display === 'inline';   // WCAG 2.2 exempts links inside running text
    if ((isControl || isField) && !inlineLink && r.width > 0 && r.height > 0 && (r.width < 24 || r.height < 24)) {
      add('MEDIUM', label(el) + ' is a tiny click target (' + Math.round(r.width) + 'x' + Math.round(r.height) + ')');
    }
    if (tag === 'IMG' && !el.hasAttribute('alt') && el.getAttribute('aria-hidden') !== 'true') add('LOW', label(el) + ' missing alt');
    for (var i = 0; i < el.children.length; i++) walk(el.children[i]);
  }
  var rootEl = document.documentElement;
  if (!(rootEl.getAttribute('lang') || '').trim()) add('MEDIUM', 'document has no lang attribute on <html>');
  if (!(document.title || '').trim()) add('MEDIUM', 'document has no <title>');
  if (!document.querySelector('meta[name="viewport"]')) add('MEDIUM', 'no <meta name="viewport"> (mobile browsers fall back to a 980px layout)');
  walk(document.documentElement);
  var perf = {};
  try {
    var nav = (performance.getEntriesByType && performance.getEntriesByType('navigation')[0]) || null;
    if (nav) {
      perf.domContentLoadedMs = Math.round(nav.domContentLoadedEventEnd);
      perf.loadMs = Math.round(nav.loadEventEnd);
      perf.ttfbMs = Math.round(nav.responseStart);
    } else if (performance.timing) {
      var t = performance.timing;
      perf.domContentLoadedMs = Math.max(0, t.domContentLoadedEventEnd - t.navigationStart);
      perf.loadMs = Math.max(0, t.loadEventEnd - t.navigationStart);
    }
  } catch (e) { perf.error = String((e && e.message) || e); }
  return { findings: findings, performance: perf, visits: visits, truncated: truncated };
}

function buildOffendersExpression() { return '(' + pageOffenders.toString() + ')()'; }
function buildAuditExpression() { return '(' + pageAudit.toString() + ')()'; }

module.exports = { buildOffendersExpression, buildAuditExpression };