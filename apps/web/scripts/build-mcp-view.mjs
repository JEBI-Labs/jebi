// Bundles the scripts that chat-app views load from this site into public/mcp (not in Git). Runs before `next build`.
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

// A chat app's sandbox has no storage, and reading window.localStorage there throws. Libraries read it while
// loading, so it is replaced, in memory, before anything else runs.
const banner = `(()=>{try{localStorage.setItem("jebi-test","1");localStorage.removeItem("jebi-test");window.jebiStorage=true}catch{window.jebiStorage=false;const make=()=>{const m=new Map();return{get length(){return m.size},key:i=>[...m.keys()][i]??null,getItem:k=>m.get(String(k))??null,setItem:(k,v)=>{m.set(String(k),String(v))},removeItem:k=>{m.delete(String(k))},clear:()=>m.clear()}};for(const n of ["localStorage","sessionStorage"])try{Object.defineProperty(window,n,{value:make(),configurable:true})}catch{}}})();`;

const web = fileURLToPath(new URL('..', import.meta.url));
await build({
  absWorkingDir: web, entryPoints: ['mcp-view/wallet-trial.ts'], outfile: process.env.MCP_VIEW_OUT ?? 'public/mcp/wallet-trial.js',
  bundle: true, minify: true, format: 'iife', platform: 'browser', target: 'es2020', logLevel: 'warning', legalComments: 'none', banner: { js: banner },
  define: { global: 'globalThis', 'process.env.NODE_ENV': '"production"' },
});
