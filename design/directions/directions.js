// Renders one direction (?d=a|b|c) as a stack of sheets. Static preview only.
const D = {
  a: { name: 'Ledger', ko: '문서와 인장', primary: 'light',
       line: 'Paper and ink. Serif display, hairline rules, ink buttons. Amber is only ever a signal.' },
  b: { name: 'Rail', ko: '인프라', primary: 'dark',
       line: 'Dark-first infrastructure. Tight grotesk + mono data, amber is the one action colour.' },
  c: { name: 'Swallow', ko: '제비', primary: 'light',
       line: 'The swallow itself: indigo-black back, cream belly, red throat, amber seed. Wide heavy display.' },
};
const d = new URLSearchParams(location.search).get('d') || 'a';
const dir = D[d];
document.body.dataset.d = d;
const other = dir.primary === 'light' ? 'dark' : 'light';

const hex = (c) => { const m = c.match(/\d+(\.\d+)?/g).map(Number); return '#' + m.slice(0, 3).map(v => Math.round(v).toString(16).padStart(2, '0')).join('').toUpperCase(); };
const lum = (h) => { const v = [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255).map(x => x <= .03928 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4); return .2126 * v[0] + .7152 * v[1] + .0722 * v[2]; };
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + .05) / (y + .05); };

const TOK = [
  ['bg', 'Page', null], ['surface', 'Surface / card', null], ['surface-2', 'Sunken', null], ['border', 'Hairline', null],
  ['text', 'Text', 'bg', 4.5], ['text-2', 'Text secondary', 'bg', 4.5], ['text-3', 'Text tertiary', 'bg', 4.5],
  ['action-bg', 'Action', 'bg', 3], ['action-fg', 'On action', 'action-bg', 4.5],
  ['accent', 'Seed amber (signal)', 'bg', 0], ['accent-text', 'Amber as text', 'surface', 4.5],
  ['seal', 'Dojang seal', 'surface', 3], ['success', 'Success', 'surface', 4.5], ['warn', 'Warning', 'warn-bg', 4.5], ['danger', 'Danger', 'surface', 4.5],
];

const lockup = (cls = '', bare = false) => `<span class="lockup ${cls}">${bare
  ? `<svg class="bare" width="${cls ? 44 : 68}" height="${cls ? 22 : 34}"><use href="#tag"/></svg>`
  : `<svg width="${cls ? 34 : 52}" height="${cls ? 34 : 52}"><use href="#mark"/></svg>`}<span class="wm">JEBI</span></span>`;

function card(state) {
  const n = document.getElementById('tpl-card').content.cloneNode(true).firstElementChild;
  n.dataset.s = state;
  const [s1, s2] = n.querySelectorAll('.st'); const act = n.querySelector('.act');
  const ok = '<svg width="12" height="12"><use href="#check"/></svg>';
  if (state === 'idle') { s1.className = s2.className = 'st v'; s1.innerHTML = s2.innerHTML = ok + 'Verified'; act.innerHTML = 'Run chain call'; }
  if (state === 'pending') { s1.className = 'st v'; s1.innerHTML = ok + 'Done'; s2.innerHTML = '<i class="spin"></i>Confirm in wallet'; act.disabled = true; act.textContent = 'Step 2 of 2 · waiting for wallet'; }
  if (state === 'success') { s1.className = s2.className = 'st v'; s1.innerHTML = s2.innerHTML = ok + 'Done'; }
  if (state === 'warn') { s1.className = 'st v'; s1.innerHTML = ok + 'Verified'; s2.textContent = 'Not in registry'; n.querySelector('.addr').textContent = '0x7a3f…c21e'; act.className = 'btn danger-o full act'; act.textContent = 'Review contract, then run'; }
  return n.outerHTML;
}
const STATES = [['idle', 'Idle'], ['pending', 'Pending'], ['success', 'Success'], ['warn', 'Unverified warning']];

const swatches = () => `<div class="sw" data-sw></div>`;
const head = (k, t, p) => `<div class="sheet-h"><span class="k">${k}</span><h2>${t}</h2><p>${p}</p></div>`;

const identity = `
<section class="sheet" id="s1" data-mode="${dir.primary}">
  ${head(`Direction ${d.toUpperCase()}`, `${dir.name} · ${dir.ko}`, dir.line)}
  <div class="grid2">
    <div class="panel" data-mode="light"><div class="cap">Lockup · light</div><div class="lockups">${lockup()}${lockup('sm', true)}
      <span class="icons"><svg width="64" height="64"><use href="#mark"/></svg><svg width="32" height="32"><use href="#mark"/></svg><svg width="16" height="16"><use href="#mark"/></svg></span></div></div>
    <div class="panel" data-mode="dark"><div class="cap">Lockup · dark</div><div class="lockups">${lockup('', true)}${lockup('sm', true)}
      <span class="icons"><svg width="64" height="64" style="--sq:var(--surface-2)"><use href="#mark"/></svg><svg width="32" height="32" style="--sq:var(--surface-2)"><use href="#mark"/></svg></span></div></div>
  </div>
  <div class="grid2 mt">
    <div class="panel" data-mode="light"><div class="cap">Colour tokens · light — contrast vs. the surface it sits on</div>${swatches()}</div>
    <div class="panel" data-mode="dark"><div class="cap">Colour tokens · dark</div>${swatches()}</div>
  </div>
  <div class="grid2 mt">
    <div class="panel" data-mode="${dir.primary}"><div class="cap">Type scale</div><div class="ts">
      <span class="cap">Display 76</span><div class="display t-d">Verified parts.</div>
      <span class="cap">H1 46</span><div class="display t-h1">Free composition.</div>
      <span class="cap">H2 28</span><div class="t-h2">One card, every surface</div>
      <span class="cap">Body 16</span><p class="t-b">JEBI turns any GIWA transaction into a shareable link that unfurls into an interactive, trust-verified card.</p>
      <span class="cap">Label 11</span><div class="label">Chain call · GIWA Sepolia · 91342</div>
      <span class="cap">Numeric 44</span><div class="num t-n">0.0500 ETH · 1%</div>
    </div></div>
    <div>
      <div class="panel" data-mode="${dir.primary}"><div class="cap">Buttons</div>
        <div class="btnrow"><button class="btn primary">Run chain call</button><button class="btn secondary">Compose a call</button><button class="btn ghost">Share link</button><button class="btn primary" disabled>Waiting for wallet</button></div>
        <div class="btnrow mt"><button class="btn primary sm">Connect wallet</button><button class="btn secondary sm">Copy link</button><button class="btn danger-o sm">Review contract</button></div>
        <div class="cap" style="margin-top:28px">Trust badge · Dojang</div>
        <div class="btnrow"><span class="trust"><svg width="44" height="44"><use href="#seal"/></svg><span><b>Dojang verified</b><span>EAS attestation · 0x9c41…e07b</span></span></span>
        <span class="dojang"><svg width="20" height="20"><use href="#seal"/></svg><span class="label">Dojang verified</span></span></div>
      </div>
      <div class="panel mt" data-mode="${other}"><div class="cap">Buttons + badge · ${other}</div>
        <div class="btnrow"><button class="btn primary">Run chain call</button><button class="btn secondary">Compose a call</button><button class="btn ghost">Share link</button>
        <span class="trust"><svg width="36" height="36"><use href="#seal"/></svg><span><b>Dojang verified</b><span>EAS · 0x9c41…e07b</span></span></span></div>
      </div>
    </div>
  </div>
</section>`;

const cards = `
<section class="sheet" id="s2" data-mode="${dir.primary}">
  ${head(`Direction ${d.toUpperCase()}`, 'Call card', 'Dark inside the X timeline, light on the card site. Same object, four states.')}
  <div class="states" data-mode="dark">${STATES.map(([s, l]) => `<div><div class="cap">${l} · in X</div><div class="xmock"><div class="xh"><i class="av"></i><b>mina</b><span>@mina · 2h</span></div><p>Bridge and swap in one tap <a>jebi.link/c/8Qd2</a></p>${card(s)}</div></div>`).join('')}</div>
  <div class="states lt mt" data-mode="light">${STATES.map(([s, l]) => `<div><div class="cap">${l} · on site</div><div class="lightwrap">${card(s)}</div></div>`).join('')}</div>
</section>`;

const hero = (mode) => `
  <div class="hero" data-mode="${mode}">
    <nav class="nav">${lockup('sm', mode === 'dark')}<span>Cards</span><span>Compose</span><span>Leaderboard</span><span>Docs</span><span class="sp"></span><button class="btn secondary sm">Connect wallet</button></nav>
    <div class="hero-in"><div>
      <span class="eyebrow label"><i></i>Live on GIWA Sepolia</span>
      <h1 class="display">Any GIWA transaction, one <em>shareable card.</em></h1>
      <p class="sub">A link that unfurls into an interactive, trust-verified card — executable right from the feed. Verified contracts are the blocks; anyone can compose and publish.</p>
      <div class="btnrow"><button class="btn primary">Browse cards <svg width="16" height="16"><use href="#arrow"/></svg></button><button class="btn secondary">Compose a call</button></div>
    </div>${card('idle')}</div>
    <div class="facts">
      <div><span class="label">01 · Trust</span><b>Verified blocks</b><p>Only registered contracts can be building blocks. Every card shows its Dojang seal.</p></div>
      <div><span class="label">02 · Open</span><b>Free composition</b><p>Pick one block or chain several. Publishing a card needs nobody's approval.</p></div>
      <div><span class="label">03 · Earn</span><b>1% commission, shared</b><p>A commission on ETH calls, split between the card's creator and JEBI.</p></div>
    </div>
  </div>`;

const slide = (mode) => `
  <div class="slide" data-mode="${mode}">
    <div class="top"><i></i><span class="label">Differentiation</span><svg width="34" height="17" style="--tag:var(--text)"><use href="#tag"/></svg></div>
    <h3 class="display">Blinks controlled who may create. <span>JEBI only verifies what you build with.</span></h3>
    <div class="cmp">
      <div class="h q"></div><div class="h them"><span class="label">Blinks</span></div><div class="h us"><span class="label">JEBI</span></div>
      <div class="big"><span class="label">Commission on ETH calls</span><span class="num">1%</span><p>Split between the creator who shares the card and JEBI.</p></div>
      <div class="q">Who can publish</div><div class="them">Whitelisted projects</div><div class="us">Anyone</div>
      <div class="q">What is verified</div><div class="them">The publisher</div><div class="us">The contract blocks</div>
      <div class="q">Users are</div><div class="them">Consumers</div><div class="us">Creators who earn</div>
    </div>
    <div class="foot"><span class="label">JEBI · GIWA Phase 4</span><span class="label">05</span></div>
  </div>`;

const pages = `
<section class="sheet" id="s3" data-mode="${dir.primary}">${head(`Direction ${d.toUpperCase()}`, 'Landing hero', dir.primary + ' is the primary mode for this direction')}${hero(dir.primary)}</section>
<section class="sheet" id="s4" data-mode="${dir.primary}">${head(`Direction ${d.toUpperCase()}`, 'Deck slide', 'Numbers are flat and tabular. No shadows.')}${slide(dir.primary)}</section>
<section class="sheet" id="s5" data-mode="${other}">${head(`Direction ${d.toUpperCase()}`, `Hero + slide · ${other}`, 'The other mode')}<div class="grid2" style="zoom:.5;grid-template-columns:1fr">${hero(other)}${slide(other)}</div></section>`;

document.getElementById('root').innerHTML = identity + cards + pages;

document.querySelectorAll('[data-sw]').forEach(el => {
  const cs = getComputedStyle(el); const probe = document.createElement('i'); el.append(probe);
  const get = (n) => { probe.style.color = `var(--${n})`; return hex(getComputedStyle(probe).color); };
  const vals = Object.fromEntries([...new Set(TOK.flatMap(t => [t[0], t[2]]).filter(Boolean).concat('warn-bg'))].map(n => [n, get(n)]));
  probe.remove();
  el.innerHTML = TOK.map(([n, label, on, min]) => {
    let r = '';
    if (on) { const v = ratio(vals[n], vals[on]); r = `<em class="${min && v < min ? 'bad' : ''}">${v.toFixed(1)}:1 on ${on}</em>`; }
    return `<div><i style="background:${vals[n]}"></i><b>${label}</b>--${n}<br>${vals[n]}<br>${r}</div>`;
  }).join('');
});
