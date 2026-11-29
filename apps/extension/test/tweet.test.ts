import { describe, expect, it } from 'vitest';
import {
  decodeTokenOfPost, defaultTipMessage, isOutOfView, jpostMintData, jpostRevertReason, jpostTokenOfPostData, placePopover,
  replyIntentUrl, statusIdFromHref, TIP_PRESETS, tipShareText, validateEthAmount,
} from '../utils/tweet';

describe('statusIdFromHref', () => {
  it('reads the status id from relative and absolute permalinks', () => {
    expect(statusIdFromHref('/jebi_demo/status/1999999999999999999001')).toBe('1999999999999999999001');
    expect(statusIdFromHref('https://x.com/a/status/123/photo/1')).toBe('123');
    expect(statusIdFromHref('/a/status/42?s=20')).toBe('42');
    expect(statusIdFromHref('https://twitter.com/a/statuses/77')).toBe('77');
  });
  it('rejects anything else', () => {
    expect(statusIdFromHref('/jebi_demo')).toBeNull();
    expect(statusIdFromHref('/a/status/abc')).toBeNull();
    expect(statusIdFromHref(null)).toBeNull();
  });
});

describe('MOI send flow', () => {
  it('offers the six presets in grid order', () => {
    expect(TIP_PRESETS).toEqual(['0.001', '0.005', '0.01', '0.05', '0.1', '0.5']);
    expect(TIP_PRESETS.every((p) => validateEthAmount(p) === null)).toBe(true);
  });
  it('validates custom amounts', () => {
    expect(validateEthAmount('')).toBe('Choose or enter an amount.');
    expect(validateEthAmount('abc')).toBe('Enter a number such as 0.01.');
    expect(validateEthAmount('0')).toBe('Must be greater than zero.');
    expect(validateEthAmount('0.000')).toBe('Must be greater than zero.');
    expect(validateEthAmount('0.0000001')).toBeNull();
    expect(validateEthAmount('1.' + '0'.repeat(18) + '1')).toBe('At most 18 decimal places.');
  });
  it('writes the default message and the share text', () => {
    expect(defaultTipMessage('0.01')).toBe('Hey, I sent you 0.01 ETH on GIWA.');
    expect(tipShareText('Hey, I sent you 0.01 ETH on GIWA.', '0.01', 'o3o_rookie')).toBe(
      'Hey, I sent you 0.01 ETH on GIWA.\n\nSent 0.01 ETH to @o3o_rookie on GIWA with JEBI',
    );
    expect(tipShareText('  ', '0.5', 'a_b')).toBe('Sent 0.5 ETH to @a_b on GIWA with JEBI');
  });
  it('builds the reply intent for a tweet', () => {
    const url = new URL(replyIntentUrl('123', 'Mint — run it https://www.jebi.app/b/ab12cd34'));
    expect(url.origin + url.pathname).toBe('https://x.com/intent/post');
    expect(url.searchParams.get('in_reply_to')).toBe('123');
    expect(url.searchParams.get('text')).toBe('Mint — run it https://www.jebi.app/b/ab12cd34');
  });
});

describe('placePopover', () => {
  const vp = { width: 1280, height: 900 };
  const icon = (top: number, left: number) => ({ top, left, right: left + 20, bottom: top + 20 });
  it('opens below the icon, left-aligned to it', () => {
    expect(placePopover(icon(300, 1000), { width: 280, height: 300 }, vp)).toEqual({ top: 326, left: 984, maxHeight: 566, side: 'below' });
  });
  it('clamps to the right edge of the viewport', () => {
    expect(placePopover(icon(300, 1200), { width: 280, height: 300 }, vp).left).toBe(1280 - 280 - 8);
  });
  it('flips above when there is no room below', () => {
    const p = placePopover(icon(800, 600), { width: 280, height: 400 }, vp);
    expect(p.side).toBe('above');
    expect(p.top).toBe(800 - 6 - 400);
  });
  it('never leaves the viewport on a small window', () => {
    const p = placePopover(icon(200, 10), { width: 420, height: 900 }, { width: 360, height: 500 });
    expect(p.left).toBe(8);
    expect(p.top).toBeGreaterThanOrEqual(8);
    expect(p.maxHeight).toBeLessThanOrEqual(500);
  });
  it('detects an anchor scrolled out of view', () => {
    expect(isOutOfView({ top: -40, bottom: -10, left: 0, right: 20 }, vp)).toBe(true);
    expect(isOutOfView({ top: 910, bottom: 930, left: 0, right: 20 }, vp)).toBe(true);
    expect(isOutOfView(icon(10, 10), vp)).toBe(false);
  });
});

describe('JEBI Post (JPOST)', () => {
  it('encodes mint(string) exactly like the live mints', () => {
    // Calldata of tx 0xb648913d… on GIWA Sepolia (mint "2073082598600102040").
    expect(jpostMintData('2073082598600102040')).toBe(
      '0xd85d3d270000000000000000000000000000000000000000000000000000000000000020' +
      '0000000000000000000000000000000000000000000000000000000000000013' +
      '3230373330383235393836303031303230343000000000000000000000000000',
    );
    expect(jpostTokenOfPostData('1').startsWith('0x')).toBe(true);
  });
  it('decodes tokenOfPost and revert reasons', () => {
    expect(decodeTokenOfPost('0x' + '0'.repeat(63) + '6')).toBe('6');
    expect(decodeTokenOfPost('0x')).toBe('0');
    expect(jpostRevertReason('execution reverted 0xddefae28')).toBe('This post has already been minted.');
    expect(jpostRevertReason('execution reverted 0xaeb9257f')).toBe('This post has no id to mint.');
    expect(jpostRevertReason('nope')).toBe('The mint would fail on-chain.');
  });
});
