/**
 * The card shown in the chat by `show_card`: one self-contained HTML document (MCP Apps,
 * text/html;profile=mcp-app). It uses the real card's stylesheet and embedded photographs from
 * @jebi/ui, so it changes with the card. Under the card, a panel in the site's tokens (light and
 * dark) says what the runner will be asked.
 *
 * The document holds no card data. The host passes the tool result in, and every string from it is
 * set with textContent, never as markup. The one link it opens is built here from the card's id.
 * Signing is not possible in the chat's sandbox, so Run opens the card on jebi.app.
 */
import { CSS } from '@jebi/ui/src/styles';
import { THUMBS } from '@jebi/ui/src/thumbs';
import { baseUrl } from '../server-config';

const PAGE_CSS = `
:root {
  color-scheme: light dark;
  --surface: #F8F6F1; --line: #C9C3B6; --text: #0C0B09; --text-2: #4D483F; --text-3: #6B655A; --warning: #855000; --focus: #0C0B09;
}
@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) {
  --surface: #141210; --line: #302B24; --text: #F5F2EA; --text-2: #AEA696; --text-3: #8A8273; --warning: #F0AE3C; --focus: #F5F2EA;
} }
:root[data-theme="light"] { color-scheme: light; }
:root[data-theme="dark"] {
  color-scheme: dark;
  --surface: #141210; --line: #302B24; --text: #F5F2EA; --text-2: #AEA696; --text-3: #8A8273; --warning: #F0AE3C; --focus: #F5F2EA;
}
html, body { margin: 0; background: transparent; }
body { font: 400 14px/1.45 "Geist", ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; color: var(--text); }
* { box-sizing: border-box; }
[hidden] { display: none !important; }
#app { max-width: 500px; padding: 2px; }
.jebi-bak { min-height: 330px; }
.jebi-bak__pill--net { padding: 0 12px; }
.jebi-bak a.jebi-bak__button { text-decoration: none; }
.jebi-bak__link { user-select: all; color: var(--jc-text); overflow-wrap: anywhere; }
.panel { margin-top: 8px; padding: 14px 16px; border: 1px solid var(--line); border-radius: 20px; background: var(--surface); }
.panel h2 { margin: 0; font-size: 15px; line-height: 20px; font-weight: 600; }
.steps { list-style: none; margin: 0; padding: 0; }
.steps li { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 0 12px; padding: 12px 0; border-bottom: 1px solid var(--line); }
.steps .only { display: block; }
.n { min-width: 12px; font: 500 13px/20px ui-monospace, "SF Mono", Menlo, monospace; color: var(--text-3); }
.name { font-weight: 500; overflow-wrap: anywhere; }
.sub { color: var(--text-3); font-size: 13px; }
.warn { color: var(--warning); }
.asks { margin: 6px 0 0; padding: 0; list-style: none; color: var(--text-2); }
.steps .asks li { display: block; padding: 1px 0; border: 0; overflow-wrap: anywhere; }
.mono { font: 400 12.5px/18px ui-monospace, "SF Mono", Menlo, monospace; font-variant-numeric: tabular-nums; }
.facts { margin: 0; }
.facts > div { display: flex; justify-content: space-between; align-items: baseline; gap: 16px; padding: 10px 0; border-bottom: 1px solid var(--line); }
.facts dt { flex: none; color: var(--text-3); }
.facts dd { margin: 0; min-width: 0; text-align: right; overflow-wrap: anywhere; }
.update { margin-left: 8px; padding: 12px 6px; margin-block: -12px; border: 0; background: none; color: var(--text-2); font: inherit; text-decoration: underline; text-underline-offset: 3px; cursor: pointer; }
.update:hover { color: var(--text); }
.update:disabled { cursor: default; text-decoration: none; }
.update:focus-visible { outline: 2px solid var(--focus); outline-offset: -4px; border-radius: 8px; }
.note { margin: 12px 0 0; color: var(--text-2); font-size: 13px; }
#state { margin: 0; padding: 14px 16px; border: 1px solid var(--line); border-radius: 20px; background: var(--surface); color: var(--text-2); overflow-wrap: anywhere; }
`;

// Plain browser JavaScript, inlined as is: no build step, no dependency.
const SCRIPT = String.raw`
(function () {
  'use strict';
  var BASE = __BASE__, THUMBS = __THUMBS__;
  var doc = document, root = doc.documentElement, app = doc.getElementById('app');
  var $ = function (id) { return doc.getElementById(id); };
  var host = {}, card = null, opened = false, lastRefresh = 0, later = 0, nextId = 1, waiting = {};

  // ---- messages to and from the chat app (JSON-RPC over postMessage) ----
  function post(m) { m.jsonrpc = '2.0'; window.parent.postMessage(m, '*'); }
  function notify(method, params) { post({ method: method, params: params || {} }); }
  function request(method, params, ms) {
    var id = nextId++;
    return new Promise(function (resolve, reject) {
      waiting[id] = { resolve: resolve, reject: reject };
      if (ms) setTimeout(function () { if (waiting[id]) { delete waiting[id]; reject(new Error('timeout')); } }, ms);
      post({ id: id, method: method, params: params });
    });
  }
  window.addEventListener('message', function (e) {
    if (e.source !== window.parent) return;
    var m = e.data;
    if (!m || m.jsonrpc !== '2.0') return;
    if (m.method === undefined) {
      var w = waiting[m.id];
      if (!w) return;
      delete waiting[m.id];
      if (m.error) w.reject(new Error(String(m.error.message || 'refused'))); else w.resolve(m.result || {});
      return;
    }
    if (m.id !== undefined) {
      if (m.method === 'ping' || m.method === 'ui/resource-teardown') post({ id: m.id, result: {} });
      else post({ id: m.id, error: { code: -32601, message: 'Method not found' } });
      return;
    }
    var p = m.params || {};
    if (m.method === 'ui/notifications/tool-result') show(p);
    else if (m.method === 'ui/notifications/tool-cancelled') say('This card was not loaded.');
    else if (m.method === 'ui/notifications/host-context-changed') context(p);
  });

  function context(c) {
    if (c.theme === 'light' || c.theme === 'dark') root.setAttribute('data-theme', c.theme);
    var s = c.safeAreaInsets;
    if (s) app.style.padding = ['top', 'right', 'bottom', 'left'].map(function (k) { return Math.max(2, Number(s[k]) || 0) + 'px'; }).join(' ');
  }

  // ---- drawing: text goes in with textContent only ----
  function el(tag, cls, text) {
    var n = doc.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = String(text);
    return n;
  }
  function say(text) { $('state').textContent = text; $('state').hidden = false; $('view').hidden = true; }
  function short(a) { a = String(a); return a.length > 12 ? a.slice(0, 6) + '…' + a.slice(-4) : a; }
  function runsText(n) { return Number(n).toLocaleString('en-US'); }

  function picture(p) {
    var img = $('photo');
    var name = Object.prototype.hasOwnProperty.call(THUMBS, p && p.preset) ? p.preset : 'chain';
    var src = p && typeof p.upload === 'string' && p.upload.indexOf(BASE + '/api/images/') === 0 ? p.upload : BASE + '/img/cards/' + name + '.jpg';
    img.style.backgroundImage = 'url(' + THUMBS[name] + ')';
    // The host may block or lose the picture: the embedded one stays.
    img.onerror = function () { img.onerror = null; img.src = THUMBS[name]; };
    img.src = src;
  }

  function step(s, label, fixed, many) {
    var li = el('li'), body = el('div');
    if (many) li.appendChild(el('span', 'n', s.number));
    else li.className = 'only';
    body.appendChild(el('div', 'name', label || s.name));
    var sub = el('div', 'sub', s.name + ' · ' + s.project + ' · ' + s.network);
    if (!s.verified) { sub.appendChild(doc.createTextNode(' · ')); sub.appendChild(el('span', 'warn', 'Not verified')); }
    body.appendChild(sub);
    var ul = el('ul', 'asks');
    var ask = function (t) { ul.appendChild(el('li', '', t)); };
    fixed.forEach(function (f) { ask(f.label + ', set by the creator: ' + f.value); });
    (s.runnerInputs || []).forEach(function (i) {
      var n = i.optionCount || (i.options && i.options.length);
      ask((n ? 'Pick: ' : 'Type: ') + i.label + (n ? ', ' + n + (n === 1 ? ' choice' : ' choices') : '') + (i.required ? '' : ' (optional)'));
    });
    (s.approvals || []).forEach(function (a) { ask('Approve: ' + a.token + ' for ' + a.spenderName); });
    ask('Confirm in your wallet: ' + (s.cost === 'Gas only' ? 'gas only' : s.cost === 'Any amount' ? 'the amount you type, plus gas' : s.cost + ' plus gas'));
    if (s.commission) ask('Commission: ' + s.commission);
    body.appendChild(ul);
    li.appendChild(body);
    return li;
  }

  function show(result) {
    var c = result.structuredContent;
    if (result.isError || !c || !/^[0-9a-z]{4,16}$/.test(c.shortId) || !c.creatorText || !Array.isArray(c.steps)) {
      var first = (result.content || []).filter(function (x) { return x && x.type === 'text'; })[0];
      say(result.isError && first ? first.text : 'This card could not be shown here. Open it from its link instead.');
      return;
    }
    card = c;
    var t = c.creatorText, many = c.steps.length > 1;
    picture(c.picture);
    $('card').classList.toggle('jebi-bak--warn', !!c.warning);
    $('card').setAttribute('data-lamp', c.warning ? 'off' : 'lit');
    $('kind').textContent = c.kind;
    $('title').textContent = t.title;
    $('desc').textContent = t.description;
    $('warning').hidden = !c.warning;
    $('warning-text').textContent = c.warning || '';
    $('partner').hidden = !c.creator.jebiPartner;
    $('dojang').hidden = !c.creator.dojangVerified;
    $('dot-1').hidden = !(c.creator.jebiPartner && c.creator.dojangVerified);
    $('dot-2').hidden = !(c.creator.jebiPartner || c.creator.dojangVerified);
    $('blocks').textContent = c.allBlocksVerified
      ? (many ? 'All ' + c.steps.length + ' blocks verified' : 'Verified block')
      : c.steps.length + (many ? ' blocks' : ' block');
    $('creator').textContent = short(c.creator.address);
    $('run').href = url();
    // One figure would describe only the first step of a chain call.
    $('cost').textContent = many ? c.steps.length + ' steps' : c.steps[0] ? c.steps[0].cost : '';
    $('run').setAttribute('aria-label', 'Run on jebi.app, opens the card in your browser');
    var list = $('steps');
    list.textContent = '';
    c.steps.forEach(function (s, i) {
      list.appendChild(step(s, (t.stepLabels || [])[i], (t.setByCreator || []).filter(function (f) { return f.step === i + 1; }), many));
    });
    $('creator-full').textContent = c.creator.address;
    $('runs').textContent = runsText(c.runs);
    $('update').hidden = !canCall();
    $('opened').hidden = true;
    $('state').hidden = true;
    $('view').hidden = false;
  }

  // ---- run: open the card on jebi.app ----
  function url() { return BASE + '/b/' + card.shortId; }
  function told(text, link) {
    var o = $('opened');
    o.textContent = text;
    if (link) { o.appendChild(doc.createTextNode(' ')); o.appendChild(el('span', 'jebi-bak__link', url())); }
    o.hidden = false;
  }
  $('run').addEventListener('click', function (e) {
    e.preventDefault();
    if (!card) return;
    request('ui/open-link', { url: url() }).then(function (r) {
      if (r && r.isError) { told('The link was not opened. You can copy it:', true); return; }
      opened = true;
      told('Continue on jebi.app and sign there with your own wallet.');
    }, function () { told('This app did not open the link. Copy it into your browser:', true); });
  });

  // ---- the run count, again after the person comes back ----
  function canCall() { return !!(host.hostCapabilities && host.hostCapabilities.serverTools); }
  function refresh() {
    if (!card || !canCall() || $('update').disabled) return;
    lastRefresh = Date.now();
    var b = $('update'), id = card.shortId;
    b.disabled = true;
    b.textContent = 'Updating';
    request('tools/call', { name: 'card_runs', arguments: { card: id } }, 20000).then(function (r) {
      var s = r.structuredContent;
      if (!r.isError && s && s.shortId === id && typeof s.runs === 'number' && card.shortId === id) $('runs').textContent = runsText(s.runs);
    }, function () { /* the old figure stays */ }).then(function () { b.disabled = false; b.textContent = 'Update'; });
  }
  $('update').addEventListener('click', refresh);
  function back() {
    if (!opened || doc.visibilityState !== 'visible' || Date.now() - lastRefresh < 5000) return;
    refresh();
    // The server's figures are rebuilt every 30 seconds: look once more after that.
    clearTimeout(later);
    later = setTimeout(refresh, 35000);
  }
  doc.addEventListener('visibilitychange', back);
  window.addEventListener('focus', back);

  // ---- start ----
  var lastSize = '';
  function size() {
    var h = Math.ceil(app.getBoundingClientRect().height), w = Math.ceil(app.getBoundingClientRect().width);
    if (h && lastSize !== w + 'x' + h) { lastSize = w + 'x' + h; notify('ui/notifications/size-changed', { width: w, height: h }); }
  }
  request('ui/initialize', {
    protocolVersion: '2026-01-26',
    appInfo: { name: 'jebi-card', version: '1.0.0' },
    appCapabilities: { availableDisplayModes: ['inline'] }
  }).then(function (r) {
    host = r;
    context(r.hostContext || {});
    if (card) $('update').hidden = !canCall();
    notify('ui/notifications/initialized');
    if (window.ResizeObserver) new ResizeObserver(size).observe(app);
    size();
  }, function () { say('This chat app cannot show the card. Open it from its link instead.'); });
})();
`;

const TAG = 'M3.2 0H37.6a1.6 1.6 0 0 1 1.3 2.5L33.6 10l5.3 7.5a1.6 1.6 0 0 1-1.3 2.5H3.2A3.2 3.2 0 0 1 0 16.8V3.2A3.2 3.2 0 0 1 3.2 0Z';

/** JSON for an inline script: "<" cannot close the element. */
const inlineJson = (v: unknown) => JSON.stringify(v).replace(/</g, '\\u003c');

function cardViewHtml(origin: string): string {
  const script = SCRIPT.replace('__BASE__', () => inlineJson(origin)).replace('__THUMBS__', () => inlineJson(THUMBS));
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>JEBI card</title>
<style>${CSS}${PAGE_CSS}</style>
</head>
<body>
<main id="app">
<p id="state" role="status">Loading the card</p>
<div id="view" hidden>
<article id="card" class="jebi-bak jebi-bak--compact jebi-bak--detail" aria-labelledby="title">
<img id="photo" class="jebi-bak__ph" alt="" draggable="false">
<div class="jebi-bak__top">
<span class="jebi-bak__pill"><svg class="jebi-bak__tag" width="28" height="14" viewBox="0 0 40 20" aria-hidden="true"><path d="${TAG}" fill="var(--jc-tag)"/><circle class="jebi-bak__lamp" cx="7.4" cy="10" r="2.7"/></svg><span id="kind"></span></span>
<span class="jebi-bak__pill jebi-bak__pill--net">Testnet</span>
</div>
<div class="jebi-bak__bottom">
<h1 id="title" class="jebi-bak__title"></h1>
<p id="desc" class="jebi-bak__description"></p>
<p id="warning" class="jebi-bak__warning" role="note" hidden><svg class="jebi-bak__ico" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2.5l6 10.5H2L8 2.5ZM8 6.5v3M8 11.4v.1" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg><span id="warning-text"></span></p>
<div class="jebi-bak__metaline">
<span id="partner" class="jebi-bak__badge jebi-bak__partner" hidden><svg width="18" height="9" viewBox="0 0 40 20" aria-hidden="true"><path fill-rule="evenodd" d="${TAG} M4.7 10a2.7 2.7 0 1 0 5.4 0a2.7 2.7 0 1 0 -5.4 0Z" fill="currentColor"/></svg><span class="jebi-bak__strong">JEBI Partner</span></span>
<span id="dot-1" class="jebi-bak__dot" aria-hidden="true" hidden>·</span>
<span id="dojang" class="jebi-bak__badge" hidden><svg class="jebi-bak__seal" width="14" height="14" viewBox="0 0 24 24" aria-hidden="true"><rect x="1" y="1" width="22" height="22" rx="3.5" fill="var(--jc-seal)"/><rect x="3.6" y="3.6" width="16.8" height="16.8" rx="1.6" fill="none" stroke="var(--jc-on-seal)" stroke-width="1.1"/><path d="M7.6 9h8.4l-2.2 3 2.2 3H7.6a.8.8 0 0 1-.8-.8V9.8a.8.8 0 0 1 .8-.8Z" fill="var(--jc-on-seal)"/></svg><span class="jebi-bak__strong">Dojang verified</span></span>
<span id="dot-2" class="jebi-bak__dot" aria-hidden="true" hidden>·</span>
<span id="blocks"></span><span class="jebi-bak__dot" aria-hidden="true">·</span><span id="creator" class="jebi-bak__creator"></span>
</div>
<div class="jebi-bak__foot">
<a id="run" class="jebi-bak__button" target="_blank" rel="noopener noreferrer"><span class="jebi-bak__button-label">Run on jebi.app</span><span id="cost" class="jebi-bak__cost"></span></a>
<p id="opened" class="jebi-bak__line" role="status" hidden></p>
</div>
</div>
</article>
<section class="panel" aria-labelledby="asks-title">
<h2 id="asks-title">What you will be asked</h2>
<ol id="steps" class="steps"></ol>
<dl class="facts">
<div><dt>Creator</dt><dd id="creator-full" class="mono"></dd></div>
<div><dt>Runs</dt><dd><span id="runs" class="mono" aria-live="polite"></span><button id="update" class="update" type="button" hidden>Update</button></dd></div>
</dl>
<p class="note">Test network only, no real funds. Nothing is signed or sent in this chat: you sign on jebi.app with your own wallet.</p>
</section>
</div>
</main>
<script>${script}</script>
</body>
</html>`;
}

export const CARD_VIEW_HTML = cardViewHtml(new URL(baseUrl).origin);
