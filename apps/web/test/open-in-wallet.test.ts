import { describe, it, expect } from 'vitest';
import {
  CONNECT_INTENT, hasConnectIntent, isMobileBrowser, metamaskDappLink, okxDappLink, okxDeeplink, walletAvailability, withConnectIntent,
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
    expect(okxDeeplink(CARD)).toBe('okx://wallet/dapp/url?dappUrl=https%3A%2F%2Fwww.jebi.app%2Fb%2Fec1g3k2w');
    expect(okxDeeplink(WITH_QUERY)).toBe(
      'okx://wallet/dapp/url?dappUrl=https%3A%2F%2Fwww.jebi.app%2Fb%2Fec1g3k2w%3Fref%3Dx%26amount%3D0.01%23top',
    );
  });

  it('OKX: deeplink encoded again in the universal link, and both decode back to the exact URL', () => {
    const link = okxDappLink(WITH_QUERY);
    expect(link.startsWith('https://www.okx.com/download?deeplink=okx%3A%2F%2Fwallet%2Fdapp%2Furl%3FdappUrl%3D')).toBe(true);
    // the page URL's own `&` and `?` never leak into either query string
    expect(link.split('?').length).toBe(2);
    expect(new URL(link).searchParams.size).toBe(1);
    const deeplink = new URL(link).searchParams.get('deeplink')!;
    expect(deeplink).toBe(okxDeeplink(WITH_QUERY));
    expect(new URL(deeplink).searchParams.get('dappUrl')).toBe(WITH_QUERY);
  });

  it('OKX: characters that break naive links (% + space unicode) survive the round trip', () => {
    const odd = 'https://www.jebi.app/b/ec1g3k2w?q=50%25+off&n=%EC%A0%9C%EB%B9%84';
    const deeplink = new URL(okxDappLink(odd)).searchParams.get('deeplink')!;
    expect(new URL(deeplink).searchParams.get('dappUrl')).toBe(odd);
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
    const deeplink = new URL(okxDappLink(marked)).searchParams.get('deeplink')!;
    expect(new URL(deeplink).searchParams.get('dappUrl')).toBe(marked);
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
