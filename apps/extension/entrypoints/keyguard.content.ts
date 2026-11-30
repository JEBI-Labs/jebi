import { defineContentScript } from 'wxt/utils/define-content-script';
import { installKeyGuard } from '../utils/keyguard';

/**
 * Runs at document_start, before x.com's own scripts, so the key guard (utils/keyguard) is the
 * first capture listener on window: keys typed in a JEBI card never reach X's shortcuts.
 */
export default defineContentScript({
  matches: ['https://x.com/*', 'https://twitter.com/*'],
  runAt: 'document_start',
  main() {
    installKeyGuard();
  },
});
