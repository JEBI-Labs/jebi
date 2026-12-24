/**
 * A minimal JSON-RPC client for GIWA's public ERC-4337 bundler (EntryPoint v0.9). It never retries,
 * and it tells three answers apart, because "no answer" is not "no":
 *  - a result;
 *  - BundlerRefused: the bundler read the request and said no, so it does not hold the operation;
 *  - BundlerUnknown: a timeout, a dropped connection, a gateway error or an answer that makes no
 *    sense. The bundler may hold the operation. Callers must not report this as a failure.
 */
import type { Hex } from 'viem';

export class BundlerRefused extends Error {
  constructor(public code: number, message: string) { super(message); }
}
export class BundlerUnknown extends Error {}

export interface BundlerClient {
  /** eth_sendUserOperation. Resolves when the bundler holds the operation (now or already before). */
  send(op: object, entryPoint: Hex): Promise<void>;
  request(method: string, params: unknown[]): Promise<unknown>;
}

const MAX_ANSWER_BYTES = 65_536;
const firstLine = (m: unknown) => String(m ?? '').split('\n')[0].slice(0, 200);
/** ERC-7769 codes: the bundler checked this operation and rejected it. */
const isValidationCode = (code: number) => code <= -32500 && code >= -32599;
/** The request itself was wrong (parse error, invalid request, unknown method, invalid params). */
const isRequestCode = (code: number) => code === -32700 || (code <= -32600 && code >= -32602);

export function createBundlerClient(url: string, timeoutMs: number, fetcher: typeof fetch = fetch): BundlerClient {
  async function request(method: string, params: unknown[]): Promise<unknown> {
    let status: number, body: { result?: unknown; error?: { code?: unknown; message?: unknown } } | null = null;
    try {
      const res = await fetcher(url, {
        method: 'POST', headers: { 'content-type': 'application/json' }, redirect: 'error', cache: 'no-store',
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(timeoutMs),
      });
      status = res.status;
      const text = await res.text();
      if (text.length <= MAX_ANSWER_BYTES) try { body = JSON.parse(text); } catch { body = null; }
    } catch {
      throw new BundlerUnknown('no answer from the bundler');
    }
    const error = body && typeof body === 'object' ? body.error : undefined;
    if (error && typeof error === 'object' && typeof error.code === 'number') {
      const refused = isValidationCode(error.code) || (status < 500 && isRequestCode(error.code)) || (status >= 400 && status < 500);
      throw refused ? new BundlerRefused(error.code, firstLine(error.message)) : new BundlerUnknown(`bundler error ${error.code}`);
    }
    // 4xx without a JSON-RPC body: turned away before the bundler read it (for example a rate limit).
    // 408 is a timeout: it says nothing about what happened.
    if (status >= 400 && status < 500 && status !== 408) throw new BundlerRefused(-32005, `the bundler answered HTTP ${status}`);
    if (status !== 200 || !body || typeof body !== 'object' || !('result' in body)) throw new BundlerUnknown(`unusable answer (HTTP ${status})`);
    return body.result;
  }
  return {
    request,
    async send(op, entryPoint) {
      let result: unknown;
      try {
        result = await request('eth_sendUserOperation', [op, entryPoint]);
      } catch (e) {
        // rundler: "already known" means it holds exactly this operation.
        if (e instanceof BundlerRefused && /^(user ?operation |operation )?already known\.?$/i.test(e.message.trim())) return;
        throw e;
      }
      if (typeof result !== 'string' || !/^0x[0-9a-fA-F]{64}$/.test(result)) throw new BundlerUnknown('the answer is not a userOpHash');
    },
  };
}
