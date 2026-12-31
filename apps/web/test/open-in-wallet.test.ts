import { describe, it, expect } from 'vitest';
import {
  CONNECT_INTENT, hasConnectIntent, isMobileBrowser, metamaskDappLink, okxDeeplink, openFirstApp, okxStoreLink, walletAvailability, withConnectIntent,
} from '../src/app/_lib/open-in-wallet';

const CARD = 'https://www.jebi.app/b/ec1g3k2w';
const WITH_QUERY = 'https://www.jebi.app/b/ec1g3k2w?ref=x&amount=0.01#top';

describe('wallet app deep links', () => {
  it('MetaMask: the documented form, the URL after /dapp/ without its https scheme', () => {
    expect(metamaskDappLink(CARD)).toBe('https://link.metamask.io/dapp/www.jebi.app/b/ec1g3k2w');
  });

  it('MetaMask: keeps the query and fragment verbatim (the app reads everything after /dapp/)', () => {
    const link = metamaskDappLink(WITH_QUERY);
    expect(link).toBe('https://link.metamask.io/dapp/www.jebi.app/b/ec1g3k2w?ref=x&amount=0.01#top');
    // what MetaMask mobile recovers: href minus the action prefix, https:// added back
    const u = new URL(link);
    expect('https://' + u.href.replace('https://link.metamask.io/dapp/', '')).toBe(WITH_QUERY);
  });

  it('MetaMask: a non-https URL keeps its scheme', () => {
    expect(metamaskDappLink('http://localhost:3000/b/abc')).toBe('https://link.metamask.io/dapp/http://localhost:3000/b/abc');
  });

  it('OKX: dapp URL encoded once in the okx:// deeplink', () => {
    expect(okxDeeplink(CARD, 'exchange')).toBe('okx://wallet/dapp/url?dappUrl=https%3A%2F%2Fwww.jebi.app%2Fb%2Fec1g3k2w');
    expect(okxDeeplink(WITH_QUERY, 'exchange')).toBe(
      'okx://wallet/dapp/url?dappUrl=https%3A%2F%2Fwww.jebi.app%2Fb%2Fec1g3k2w%3Fref%3Dx%26amount%3D0.01%23top',
    );
  });

  it('OKX: opens the app itself, never by way of a website a network may block', () => {
    const link = okxDeeplink(WITH_QUERY, 'exchange');
    expect(link).toMatch(/^okx:\/\//);
    expect(new URL(link).searchParams.size).toBe(1);
    expect(new URL(link).searchParams.get('dappUrl')).toBe(WITH_QUERY);
  });

  it('OKX: the wallet app and the exchange app each have their own scheme', () => {
    expect(okxDeeplink('https://jebi.app/b/x', 'wallet')).toBe('okxwallet://wallet/dapp/url?dappUrl=https%3A%2F%2Fjebi.app%2Fb%2Fx');
    expect(okxDeeplink('https://jebi.app/b/x', 'exchange')).toBe('okx://wallet/dapp/url?dappUrl=https%3A%2F%2Fjebi.app%2Fb%2Fx');
  });

  /** A phone where tapping `opens` switches apps; every other link does nothing. */
  function phone(opens: string | null) {
    const gone: string[] = [];
    let waited = 0;
    let failed = 0;
    openFirstApp(['a://', 'b://'], {
      go: (l) => void gone.push(l),
      left: () => gone.at(-1) === opens,
      wait: (fn, ms) => { waited += ms; fn(); },
    }, () => { failed++; });
    return { gone, failed, waited };
  }

  it('OKX: stops at the first app that opens, and tries the other one when nothing happens', () => {
    expect(phone('a://')).toMatchObject({ gone: ['a://'], failed: 0 });
    expect(phone('b://')).toMatchObject({ gone: ['a://', 'b://'], failed: 0 });
  });

  it('OKX: reports once when no app opened, inside the few seconds a tap counts for', () => {
    const r = phone(null);
    expect(r).toMatchObject({ gone: ['a://', 'b://'], failed: 1 });
    expect(r.waited).toBeLessThanOrEqual(5000);
  });

  it("OKX: the app comes from the phone's own store", () => {
    expect(okxStoreLink('Mozilla/5.0 (Linux; Android 14; SM-S928N) AppleWebKit/537.36 KAKAOTALK 11.0')).toBe('https://play.google.com/store/apps/details?id=com.okx.wallet');
    expect(okxStoreLink('Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X)')).toBe('https://apps.apple.com/app/id6743309484');
  });

  it('OKX: characters that break naive links (% + space unicode) survive the round trip', () => {
    const odd = 'https://www.jebi.app/b/ec1g3k2w?q=50%25+off&n=%EC%A0%9C%EB%B9%84';
    expect(new URL(okxDeeplink(odd, 'wallet')).searchParams.get('dappUrl')).toBe(odd);
  });
});

describe('connect intent (open in a wallet app, then connect at once)', () => {
  it('marks the page URL with a fragment, keeping path and query, replacing any other fragment', () => {
    expect(withConnectIntent(CARD)).toBe(`${CARD}#${CONNECT_INTENT}`);
    expect(withConnectIntent(WITH_QUERY)).toBe('https://www.jebi.app/b/ec1g3k2w?ref=x&amount=0.01#jebi-connect');
    expect(withConnectIntent('not a url')).toBe('not a url');
  });

  it('survives both wallets\' link formats to the page the app opens', () => {
    const marked = withConnectIntent(WITH_QUERY);
    expect('https://' + metamaskDappLink(marked).replace('https://link.metamask.io/dapp/', '')).toBe(marked);
    expect(new URL(okxDeeplink(marked, 'wallet')).searchParams.get('dappUrl')).toBe(marked);
    expect(hasConnectIntent(new URL(marked).hash)).toBe(true);
  });

  it('only the exact mark counts', () => {
    expect(hasConnectIntent('#jebi-connect')).toBe(true);
    expect(hasConnectIntent('jebi-connect')).toBe(true);
    expect(hasConnectIntent('')).toBe(false);
    expect(hasConnectIntent('#top')).toBe(false);
    expect(hasConnectIntent('#jebi-connect-now')).toBe(false);
  });
});

describe('no-wallet state', () => {
  const IPHONE_X = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Twitter for iPhone/10.70';
  const ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36';
  const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';
  const WIN = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';

  it('recognises phones and in-app browsers, iPadOS by touch, not desktops', () => {
    expect(isMobileBrowser(IPHONE_X)).toBe(true);
    expect(isMobileBrowser(ANDROID)).toBe(true);
    expect(isMobileBrowser(MAC, 5)).toBe(true);
    expect(isMobileBrowser(MAC, 0)).toBe(false);
    expect(isMobileBrowser(WIN)).toBe(false);
  });

  it('waits for hydration and the discovery window before concluding there is no wallet', () => {
    expect(walletAvailability({ mounted: false, discoveryDone: false, walletCount: 0, mobile: true })).toBe('checking');
    expect(walletAvailability({ mounted: true, discoveryDone: false, walletCount: 0, mobile: true })).toBe('checking');
    expect(walletAvailability({ mounted: true, discoveryDone: true, walletCount: 0, mobile: true })).toBe('open-in-app');
    expect(walletAvailability({ mounted: true, discoveryDone: true, walletCount: 0, mobile: false })).toBe('install');
  });

  it('any wallet found wins, even on a phone and even a late one', () => {
    expect(walletAvailability({ mounted: true, discoveryDone: false, walletCount: 1, mobile: true })).toBe('available');
    expect(walletAvailability({ mounted: true, discoveryDone: true, walletCount: 2, mobile: true })).toBe('available');
    expect(walletAvailability({ mounted: true, discoveryDone: true, walletCount: 1, mobile: false })).toBe('available');
  });
});
