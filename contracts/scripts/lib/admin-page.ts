/** Unsigned admin transactions, and a local page to sign them with a browser wallet. */
import { createServer } from 'node:http';
import { numberToHex, type Address, type Hex } from '../../../packages/core/node_modules/viem';

export interface UnsignedTx { label: string; from: Address; to: Address; value: Hex; data: Hex; gas?: Hex }

/** A local page for the admin's browser wallet: one button per prepared transaction. */
export function serve(title: string, txs: UnsignedTx[], admin: Address, chainId: number, port: number) {
  const data = JSON.stringify({ txs, admin, chainId: numberToHex(chainId) }).replace(/</g, '\\u003c');
  const page = `<!doctype html><meta charset="utf-8"><title>${title}</title>
<style>body{font:16px/1.5 system-ui;max-width:760px;margin:40px auto;padding:0 16px}section{border:1px solid #999;padding:16px;margin:16px 0}code{overflow-wrap:anywhere}button{font:inherit;padding:8px 16px}details code{font-size:12px}</style>
<h1>${title}</h1><p>Admin: <code id="admin"></code>. Send the transactions in order; wait until each one is mined.</p><main></main>
<script>
const D=${data},eth=window.ethereum,main=document.querySelector('main');document.getElementById('admin').textContent=D.admin;
const el=(t,x)=>{const e=document.createElement(t);if(x)e.textContent=x;return e};
D.txs.forEach(({label,...tx},i)=>{const s=el('section'),b=el('button','Sign in wallet'),o=el('p'),d=el('details');
d.append(el('summary','Transaction data'),el('code',JSON.stringify(tx)));s.append(el('h2',(i+1)+'. '+label),b,o,d);main.append(s);
b.onclick=async()=>{b.disabled=true;try{if(!eth)throw Error('No wallet extension found in this browser.');
const [a]=await eth.request({method:'eth_requestAccounts'});if(a.toLowerCase()!==D.admin.toLowerCase())throw Error('Switch the wallet to the admin account. It is on '+a);
if(await eth.request({method:'eth_chainId'})!==D.chainId)await eth.request({method:'wallet_switchEthereumChain',params:[{chainId:D.chainId}]});
o.textContent='Sent: '+await eth.request({method:'eth_sendTransaction',params:[tx]});}catch(e){o.textContent=e.message;b.disabled=false}}});
</script>`;
  createServer((req, res) => {
    // Only this machine, by this name (a page elsewhere cannot reach it through DNS tricks).
    if (req.headers.host !== `127.0.0.1:${port}`) { res.writeHead(403).end(); return; }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-frame-options': 'DENY' }).end(page);
  }).listen(port, '127.0.0.1', () => console.log(`Open http://127.0.0.1:${port} in the browser with the admin wallet. Ctrl+C stops it.`));
}
