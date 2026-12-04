import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { browser } from 'wxt/browser';
import { DEFAULT_API_BASE } from '../../utils/hosts';
import type { PopupRequest } from '../../utils/messages';
import { NOTIFY_KEY, readState, type NotifyState } from '../../utils/notify';
import { Popup } from './Popup';
import { POPUP_CSS } from './style';

const API_BASE = (import.meta.env.WXT_API_BASE || DEFAULT_API_BASE).replace(/\/+$/, '');

/** Popup -> worker. The worker owns every write; the popup only reads storage. */
const send = (request: PopupRequest) => browser.runtime.sendMessage(request).catch(() => null);

function App() {
  const [state, setState] = useState<NotifyState | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    let alive = true;
    void browser.storage.local.get(NOTIFY_KEY)
      .then((got) => alive && setState(readState(got[NOTIFY_KEY])))
      .catch(() => alive && setState(readState(null)));
    const onChanged = (changes: Record<string, { newValue?: unknown }>, area: string) => {
      if (area === 'local' && NOTIFY_KEY in changes) setState(readState(changes[NOTIFY_KEY].newValue));
    };
    browser.storage.onChanged.addListener(onChanged);
    // Polls on open unless the last success is under a minute old.
    void send({ kind: 'notify-refresh' });
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => {
      alive = false;
      browser.storage.onChanged.removeListener(onChanged);
      clearInterval(timer);
    };
  }, []);

  return (
    <Popup
      state={state}
      now={now}
      apiBase={API_BASE}
      onMarkRead={() => void send({ kind: 'notify-mark-read' })}
      onStop={() => void send({ kind: 'notify-stop' })}
      onStart={() => void send({ kind: 'notify-start' })}
    />
  );
}

const style = document.createElement('style');
style.textContent = POPUP_CSS;
document.head.append(style);
createRoot(document.getElementById('root')!).render(<App />);
