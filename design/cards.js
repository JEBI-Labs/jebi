// Example cards, one per shipped template. Not live data. Shared by site/ and mobile/.
window.JEBI_CARDS = [
  { img: 'chain', kind: 'Chain call', title: 'Bridge, then swap to USDC', amt: '0.05 ETH', desc: 'Two verified blocks in one tap. No DEX site, no contract address', meta: '2 blocks', by: 'mina.jebi', cta: 'Run chain call' },
  { img: 'mint', kind: 'Mint', title: 'Mint a JEBI pass', amt: 'Gas only', desc: 'A pass minted from the JebiNFT contract on GIWA Sepolia', meta: '1 block', by: 'jebi.jebi', cta: 'Mint pass' },
  { img: 'name', kind: 'Name', title: 'Claim your .jebi name', amt: 'Gas only', desc: 'A name people can tip and send to, instead of an address', meta: '1 block', by: 'jebi.jebi', cta: 'Claim name' },
  { img: 'stamp', kind: 'Stamp', title: 'I was at the demo', amt: 'Gas only', desc: 'An onchain attestation through EAS that you were there', meta: '1 block', by: 'chong.jebi', cta: 'Stamp it' },
  { img: 'tip', kind: 'Tip', title: 'Tip mina.jebi', amt: '0.001 ETH', desc: 'Send ETH straight to a .jebi name from the post you liked', meta: '1 block', by: 'mina.jebi', cta: 'Send tip' },
];
window.jebiCard = (c, base = '../img/') => {
  const d = document.createElement('article'); d.className = 'jc';
  d.innerHTML = `<div class="pic"><img src="${base}${c.img}.jpg" alt="" draggable="false">
      <span class="kind"><svg class="lamp" width="28" height="14"><use href="#tag"/></svg>${c.kind}</span>
      <button class="open" aria-label="Open card"><svg width="16" height="16" viewBox="0 0 16 16"><path d="M5 11l6-6M6 5h5v5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg></button></div>
    <div class="body"><div class="head"><h3>${c.title}</h3><span class="amt">${c.amt}</span></div><p>${c.desc}</p>
      <div class="meta"><svg width="16" height="16"><use href="#seal"/></svg><b>Dojang verified</b><span>·</span><span>${c.meta}</span><span>·</span><span>${c.by}</span></div>
      <button class="run">${c.cta}</button></div>`;
  return d;
};
window.JEBI_SYMBOLS = `<svg width="0" height="0" style="position:absolute"><defs>
  <symbol id="tag" viewBox="0 0 40 20"><path d="M3.2 0H37.6a1.6 1.6 0 0 1 1.3 2.5L33.6 10l5.3 7.5a1.6 1.6 0 0 1-1.3 2.5H3.2A3.2 3.2 0 0 1 0 16.8V3.2A3.2 3.2 0 0 1 3.2 0Z" fill="var(--tg,#F5F2EA)"/><circle cx="7.4" cy="10" r="2.7" fill="var(--dt,#F0AE3C)"/></symbol>
  <symbol id="seal" viewBox="0 0 24 24"><rect x="1" y="1" width="22" height="22" rx="3.5" fill="#CF4A33"/><rect x="3.6" y="3.6" width="16.8" height="16.8" rx="1.6" fill="none" stroke="#FFF4E6" stroke-width="1.1"/><path d="M7.6 9h8.4l-2.2 3 2.2 3H7.6a.8.8 0 0 1-.8-.8V9.8a.8.8 0 0 1 .8-.8Z" fill="#FFF4E6"/></symbol></defs></svg>`;
document.body.insertAdjacentHTML('afterbegin', window.JEBI_SYMBOLS);
