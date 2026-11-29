import { NextRequest, NextResponse } from 'next/server';
import { isAddress } from 'viem';
import { imageConfig, prismaImageStore } from '@/lib/image-deps';

export const dynamic = 'force-dynamic';

/**
 * GET /api/images/config[?address=0x…] → { uploads, perWallet, remaining, globalRemaining }.
 * `remaining`: the wallet's uploads left today (UTC), never more than what is left globally.
 * Counts only, nothing secret: no signature needed.
 */
export async function GET(req: NextRequest) {
  const headers = { 'Cache-Control': 'no-store' };
  if (!imageConfig.uploads) return NextResponse.json({ uploads: false, perWallet: 0, remaining: 0, globalRemaining: 0 }, { headers });
  const raw = req.nextUrl.searchParams.get('address');
  const address = raw && isAddress(raw) ? raw.toLowerCase() : null;
  try {
    const used = await prismaImageStore().usage(address, new Date());
    const globalRemaining = Math.max(0, imageConfig.globalDaily - used.global);
    return NextResponse.json({
      uploads: true,
      perWallet: imageConfig.perWalletDaily,
      remaining: Math.min(globalRemaining, Math.max(0, imageConfig.perWalletDaily - used.wallet)),
      globalRemaining,
    }, { headers });
  } catch {
    return NextResponse.json({ uploads: false, perWallet: imageConfig.perWalletDaily, remaining: 0, globalRemaining: 0, error: 'unavailable' }, { status: 503, headers });
  }
}
