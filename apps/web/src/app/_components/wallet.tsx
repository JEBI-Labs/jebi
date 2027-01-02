"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { useAccount, useConnect, useConnectors, useDisconnect, type Connector } from "wagmi";
import { CHAIN_ID } from "@jebi/core";
import { CHAIN_ID_HEX } from "@jebi/core";
import { FAUCETS, GIWA_ADD_CHAIN, METAMASK_URL, OKX_URL, chainName, shortAddress } from "../_lib/site";
import { isUserRejection } from "../_lib/errors";
import { useMounted } from "../_lib/hooks";
import { APP_OPEN_WAIT_MS, DISCOVERY_WINDOW_MS, hasConnectIntent, isMobileBrowser, metamaskDappLink, openFirstApp, okxDeeplink, okxStoreLink, walletAvailability, withConnectIntent, type WalletAvailability } from "../_lib/open-in-wallet";
import { Dialog } from "./ui/Dialog";
import { Icon } from "./ui/Icon";
import { CountUp } from "./ui/bits";
import { AddNetworkButton } from "./AddNetworkButton";
import { CopyButton } from "./CopyButton";
import { useToast } from "./ui/Toast";

type ConnectResult = "connected" | "no-wallet" | "rejected" | "failed" | "dismissed";

export type Eip1193 = { request: (args: { method: string; params?: unknown[] }) => Promise<unknown> };

interface WalletUI {
  /**
   * Connects a wallet. The last used wallet (or the only one found) connects directly; otherwise
   * the picker opens. Resolves when the wallet is connected or the picker is closed.
   */
  connectWallet: () => Promise<ConnectResult>;
  /** Opens the wallet picker (also the "no wallet in this browser" state). */
  openPicker: () => void;
  openNoWallet: () => void;
  /** Opens the dialog that explains how to add GIWA Sepolia and get test ETH. */
  openNetworkHelp: () => void;
  /**
   * Whether this browser has a wallet. "open-in-app" (a phone with none, e.g. X's in-app browser):
   * connecting opens the "Open in a wallet app" sheet instead of the picker.
   */
  availability: WalletAvailability;
}

const Ctx = createContext<WalletUI | null>(null);

const LAST_WALLET_KEY = "jebi.wallet";
const noopSubscribe = () => () => {};
const METAMASK_RDNS = ["io.metamask", "io.metamask.flask", "io.metamask.mobile"];
const OKX_RDNS = ["com.okex.wallet", "com.okx.wallet"];
/** Named, supported wallets: listed even when not installed, as install links. */
const SUPPORTED = [
  { key: "metamask", name: "MetaMask", icon: "/wallets/metamask.png", url: METAMASK_URL, match: (c: Connector) => METAMASK_RDNS.includes(c.id) || /^metamask/i.test(c.name) },
  { key: "okx", name: "OKX Wallet", icon: "/wallets/okx.png", url: OKX_URL, match: (c: Connector) => OKX_RDNS.includes(c.id) || /^okx/i.test(c.name) },
  { key: "rabby", name: "Rabby Wallet", icon: "/wallets/rabby.png", url: "https://rabby.io/", match: (c: Connector) => c.id === "io.rabby" || /^rabby/i.test(c.name) },
] as const;

function lastWallet(): string | null {
  try {
    return window.localStorage.getItem(LAST_WALLET_KEY);
  } catch {
    return null;
  }
}

/**
 * Wallets found in this browser: everything announced through EIP-6963 (wagmi's multi-injected
 * discovery), supported brands first, then the rest by name. The generic injected
 * connector is only offered when nothing announced itself but window.ethereum exists.
 */
export function useDetectedWallets(): Connector[] {
  const connectors = useConnectors();
  const mounted = useMounted();
  if (!mounted) return [];
  const announced = connectors.filter((c) => c.type === "injected" && c.id !== "injected");
  const rank = (c: Connector) => {
    const index = SUPPORTED.findIndex((wallet) => wallet.match(c));
    return index < 0 ? SUPPORTED.length : index;
  };
  if (announced.length) return [...announced].sort((x, y) => rank(x) - rank(y) || x.name.localeCompare(y.name));
  const legacy = connectors.find((c) => c.id === "injected");
  return legacy && !!(window as unknown as { ethereum?: unknown }).ethereum ? [legacy] : [];
}

/** True when any wallet is available in this browser. */
export function hasInjectedWallet(): boolean {
  return typeof window !== "undefined" && !!(window as unknown as { ethereum?: unknown }).ethereum;
}

/** The connected wallet's own EIP-1193 provider (never window.ethereum, which another wallet may own). */
export function useWalletProvider(): () => Promise<Eip1193 | null> {
  const { connector } = useAccount();
  return useCallback(async () => {
    try {
      return ((await connector?.getProvider?.()) as Eip1193 | undefined) ?? null;
    } catch {
      return null;
    }
  }, [connector]);
}

export function WalletUIProvider({ children }: { children: React.ReactNode }) {
  const { connectAsync } = useConnect();
  const toast = useToast();
  const { status: accountStatus } = useAccount();
  const wallets = useDetectedWallets();
  const [pickerOpen, setPickerOpen] = useState(false);
  const [networkOpen, setNetworkOpen] = useState(false);
  const [connectError, setConnectError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [appSheetUrl, setAppSheetUrl] = useState<string | null>(null);
  const waiting = useRef<((r: ConnectResult) => void) | null>(null);
  const mounted = useMounted();
  // EIP-6963 wallets announce themselves right after load; "none" is only concluded after a window.
  const [discoveryDone, setDiscoveryDone] = useState(false);
  const mobile = useSyncExternalStore(noopSubscribe, () => isMobileBrowser(navigator.userAgent, navigator.maxTouchPoints ?? 0), () => false);
  useEffect(() => {
    const t = window.setTimeout(() => setDiscoveryDone(true), DISCOVERY_WINDOW_MS);
    return () => window.clearTimeout(t);
  }, []);
  const availability = walletAvailability({ mounted, discoveryDone, walletCount: wallets.length, mobile });

  const settle = useCallback((r: ConnectResult) => {
    waiting.current?.(r);
    waiting.current = null;
  }, []);

  const connectWith = useCallback(async (connector: Connector): Promise<ConnectResult> => {
    setConnectError(null);
    setBusyId(connector.uid);
    try {
      await connectAsync({ connector });
      try {
        window.localStorage.setItem(LAST_WALLET_KEY, connector.id);
      } catch { /* private mode: the choice is just not remembered */ }
      setPickerOpen(false);
      return "connected";
    } catch (err) {
      if (isUserRejection(err)) {
        toast({ title: "Wallet not connected", body: "The request was declined in your wallet." });
        return "rejected";
      }
      const message = err instanceof Error ? err.message.split("\n")[0] : "Could not connect the wallet.";
      // Wallets refuse a second request while one is open.
      setConnectError(/already pending/i.test(message) ? `${connector.name} already has a request open. Open the wallet to finish it.` : message);
      return "failed";
    } finally {
      setBusyId(null);
    }
  }, [connectAsync, toast]);

  const connectWallet = useCallback(async (): Promise<ConnectResult> => {
    setConnectError(null);
    // A phone browser without a wallet cannot connect one: offer the wallet apps' own browsers.
    if (!wallets.length && mobile) {
      settle("dismissed");
      setAppSheetUrl(window.location.href);
      return new Promise<ConnectResult>((resolve) => {
        waiting.current = resolve;
      });
    }
    const remembered = lastWallet();
    const direct = wallets.find((w) => w.id === remembered) ?? (wallets.length === 1 ? wallets[0] : undefined);
    if (direct) {
      const r = await connectWith(direct);
      if (r !== "failed") return r;
    }
    // Several wallets and none remembered, none installed, or the direct attempt failed: ask.
    settle("dismissed");
    setPickerOpen(true);
    return new Promise<ConnectResult>((resolve) => {
      waiting.current = resolve;
    });
  }, [connectWith, mobile, settle, wallets]);

  // Arrived from "Open in a wallet app" (the #jebi-connect mark): once the wallet has had its
  // chance to announce itself and any earlier session has reconnected, ask it to connect. One try
  // per page load; the mark is removed first so a reload or a shared link never asks again.
  const autoConnectDone = useRef(false);
  useEffect(() => {
    if (autoConnectDone.current || !discoveryDone || accountStatus === "reconnecting" || accountStatus === "connecting") return;
    autoConnectDone.current = true;
    if (!hasConnectIntent(window.location.hash)) return;
    window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
    if (accountStatus === "connected" || !wallets.length) return;
    // Outside the effect body: connecting updates the provider's own state.
    queueMicrotask(() => void connectWallet());
  }, [accountStatus, connectWallet, discoveryDone, wallets.length]);

  const openPicker = useCallback(() => {
    setConnectError(null);
    if (!wallets.length && mobile) setAppSheetUrl(window.location.href);
    else setPickerOpen(true);
  }, [mobile, wallets.length]);

  return (
    <Ctx.Provider value={{ connectWallet, openPicker, openNoWallet: openPicker, openNetworkHelp: () => setNetworkOpen(true), availability }}>
      {children}
      <WalletPicker
        open={pickerOpen}
        wallets={wallets}
        busyId={busyId}
        error={connectError}
        onPick={async (c) => {
          const r = await connectWith(c);
          if (r === "connected") settle(r);
        }}
        onClose={() => {
          setPickerOpen(false);
          setConnectError(null);
          settle(wallets.length ? "dismissed" : "no-wallet");
        }}
      />
      <NetworkHelpDialog open={networkOpen} onClose={() => setNetworkOpen(false)} />
      <OpenInWalletSheet
        url={appSheetUrl}
        onClose={() => {
          setAppSheetUrl(null);
          settle("no-wallet");
        }}
      />
    </Ctx.Provider>
  );
}

export function useWalletUI(): WalletUI {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useWalletUI outside WalletUIProvider");
  return ctx;
}

/** MOI points total for an account and its latest few events; shared query key so claims can invalidate it. */
/** How many recent point events /points lists (the total covers everything). */
export const POINTS_RECENT = 5;

export function usePoints(account: string | undefined) {
  return useQuery({
    queryKey: ["points", account?.toLowerCase()],
    enabled: !!account,
    queryFn: async () => {
      const res = await fetch(`/api/points?account=${account}&limit=${POINTS_RECENT}`);
      if (!res.ok) throw new Error("Could not load points");
      return (await res.json()) as {
        total: number;
        eventCount: number;
        events: { reason: string; points: number; txHash: string | null; shortId: string | null; stage: number | null; chainId: number | null; createdAt: string }[];
      };
    },
  });
}

/** Shows supported brands and browser wallets discovered through EIP-6963. */
function WalletPicker({
  open, wallets, busyId, error, onPick, onClose,
}: {
  open: boolean;
  wallets: Connector[];
  busyId: string | null;
  error: string | null;
  onPick: (c: Connector) => void;
  onClose: () => void;
}) {
  const remembered = open ? lastWallet() : null;
  const missing = SUPPORTED.filter((s) => !wallets.some((w) => s.match(w)));
  return (
    <Dialog open={open} onClose={onClose} title="Connect a wallet" labelledBy="wallet-picker-title">
      <p className="mt-3 text-[15px] leading-6 text-text-muted" data-testid="wallet-picker-lede">
        {wallets.length
          ? "Choose the wallet you want to use on GIWA Sepolia."
          : "Install a wallet to connect to GIWA Sepolia, then return to this page."}
      </p>
      <ul className="row-list stagger mt-4" data-testid="wallet-list">
        {wallets.map((w) => (
          <li key={w.uid}>
            <button
              type="button"
              className="wallet-row"
              onClick={() => onPick(w)}
              disabled={busyId !== null}
              aria-busy={busyId === w.uid}
              data-wallet={w.id}
            >
              <WalletIcon src={SUPPORTED.find((wallet) => wallet.match(w))?.icon ?? w.icon} name={w.name} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[16px] font-medium text-text">{w.id === "injected" ? "Browser wallet" : w.name}</span>
                <span className="meta block">
                  <span>{busyId === w.uid ? "Check your wallet…" : "Detected"}</span>
                  {remembered === w.id && busyId !== w.uid && <span>Last used</span>}
                </span>
              </span>
              {busyId === w.uid && <span className="spinner" aria-hidden="true" />}
            </button>
          </li>
        ))}
        {missing.map((s) => (
          <li key={s.key}>
            <a className="wallet-row" href={s.url} target="_blank" rel="noopener noreferrer" data-install={s.key}>
              <WalletIcon src={s.icon} name={s.name} />
              <span className="min-w-0 flex-1">
                <span className="block text-[16px] font-medium text-text">{s.name}</span>
                <span className="meta block"><span>Not installed</span></span>
              </span>
              <span className="inline-flex items-center gap-1.5 text-[14px] text-text-muted">Install</span>
            </a>
          </li>
        ))}
      </ul>
      {error && (
        <p role="alert" className="callout callout-danger mt-4"><Icon name="alert" /><span>{error}</span></p>
      )}
      <p className="meta mt-4">
        <span>
          One-confirmation chain calls need a wallet with smart-account batching.{" "}
          <Link className="link" href="/guide#wallets" onClick={onClose}>Wallets in Docs</Link>
        </span>
      </p>
    </Dialog>
  );
}

/**
 * A phone browser with no wallet (X's in-app browser, a plain mobile browser): the card runs in a
 * wallet app's own browser, so hand the exact page URL over to one.
 */
function OpenInWalletSheet({ url, onClose }: { url: string | null; onClose: () => void }) {
  const href = url ?? "";
  // The wallet's browser opens the card and connects right away (see the provider's auto-connect).
  const target = href ? withConnectIntent(href) : "";
  const okxLinks = target ? [okxDeeplink(target, "wallet"), okxDeeplink(target, "exchange")] : [];
  // The page the OKX links failed on, so the notice goes away when the sheet opens for another one.
  const [okxFailedFor, setOkxFailedFor] = useState<string | null>(null);
  const okxFailed = !!url && okxFailedFor === url;
  // Asking the phone for the app takes a second or two per link: say so, and ask once.
  const [okxOpening, setOkxOpening] = useState(false);

  function openOkx(event: React.MouseEvent) {
    event.preventDefault();
    if (okxOpening) return;
    setOkxOpening(true);
    setOkxFailedFor(null);
    let left = false;
    // The page is hidden once the app is up; it only loses focus while the phone asks which app to use.
    const markLeft = () => { left = true; };
    document.addEventListener("visibilitychange", markLeft);
    window.addEventListener("blur", markLeft);
    openFirstApp(okxLinks, {
      go: (link) => { window.location.href = link; },
      left: () => left || document.hidden,
      wait: (fn, ms) => window.setTimeout(fn, ms),
    }, () => { setOkxOpening(false); setOkxFailedFor(url); });
    window.setTimeout(() => {
      setOkxOpening(false);
      document.removeEventListener("visibilitychange", markLeft);
      window.removeEventListener("blur", markLeft);
    }, APP_OPEN_WAIT_MS * okxLinks.length + 500);
  }
  return (
    <Dialog open={!!url} onClose={onClose} title="Open in a wallet app" labelledBy="open-in-wallet-title">
      <p className="mt-3 text-[15px] leading-6 text-text-muted" data-testid="open-in-wallet-lede">
        This browser has no wallet. Pick your wallet app: it opens this card in its own browser and asks to connect.
      </p>
      <ul className="row-list stagger mt-4" data-testid="open-in-wallet-list">
        <li>
          <a className="wallet-row" href={target ? metamaskDappLink(target) : undefined} data-open-in="metamask">
            <WalletIcon src={SUPPORTED[0].icon} name="MetaMask" />
            <span className="min-w-0 flex-1">
              <span className="block text-[16px] font-medium text-text">Open in MetaMask</span>
              <span className="meta block"><span>Opens the app, or its download page</span></span>
            </span>
          </a>
        </li>
        <li>
          <a className="wallet-row" href={okxLinks[0]} onClick={openOkx} aria-busy={okxOpening} data-open-in="okx">
            <WalletIcon src={SUPPORTED[1].icon} name="OKX Wallet" />
            <span className="min-w-0 flex-1">
              <span className="block text-[16px] font-medium text-text">Open in OKX Wallet</span>
              <span className="meta block"><span>{okxOpening ? "Opening the app…" : "Opens the OKX Wallet or OKX app"}</span></span>
            </span>
            {okxOpening && <span className="spinner" aria-hidden="true" />}
          </a>
        </li>
      </ul>
      {okxFailed && (
        <p role="alert" className="callout callout-warn mt-4" data-testid="okx-failed">
          <Icon name="alert" />
          <span><span className="callout-title">OKX did not open.</span> Copy the link below, open the OKX app, and paste it into the app&apos;s browser.</span>
        </p>
      )}
      <p className="mt-3 text-[13px] text-text-subtle">
        No OKX app?{" "}
        <a className="link" href={url ? okxStoreLink(navigator.userAgent) : undefined} target="_blank" rel="noopener noreferrer" data-testid="okx-store">Get OKX Wallet</a>
      </p>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <CopyButton value={href} label="Copy link" />
        <span className="text-[13px] text-text-subtle">Then paste it into any wallet&apos;s browser.</span>
      </div>
    </Dialog>
  );
}

function WalletIcon({ src, name }: { src?: string; name: string }) {
  return src ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt="" width={36} height={36} className="h-9 w-9 flex-none rounded-[10px] bg-surface object-cover" />
  ) : (
    <span className="grid h-9 w-9 flex-none place-items-center rounded-[10px] bg-surface text-[15px] font-medium text-text-muted" aria-hidden="true">{name.slice(0, 1)}</span>
  );
}

function NetworkHelpDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Dialog open={open} onClose={onClose} title="Add GIWA Sepolia" labelledBy="network-help-title">
      <p className="mt-3 text-[15px] leading-6 text-text-muted">
        Cards run on GIWA Sepolia. One click adds the network to your wallet and switches to it.
      </p>
      <div className="mt-4"><AddNetworkButton /></div>
      <dl className="row-list mt-6 text-[14px]">
        {[
          ["Network name", GIWA_ADD_CHAIN.chainName, false],
          ["RPC URL", GIWA_ADD_CHAIN.rpcUrls[0], true],
          ["Chain ID", `${CHAIN_ID} (${CHAIN_ID_HEX})`, true],
          ["Currency", "ETH", false],
          ["Explorer", GIWA_ADD_CHAIN.blockExplorerUrls[0], true],
        ].map(([k, v, mono]) => (
          <div key={k as string} className="flex justify-between gap-4 py-2">
            <dt className="text-text-subtle">{k}</dt>
            <dd className={`min-w-0 break-all text-right ${mono ? "num text-[13px]" : ""}`}>{v}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-4 text-[14px] text-text-muted">
        Need test ETH?{" "}
        {FAUCETS.map((f, i) => (
          <span key={f.url}>
            {i > 0 && " or "}
            <a className="link" href={f.url} target="_blank" rel="noopener noreferrer">{f.name}</a>
          </span>
        ))}
        .
      </p>
    </Dialog>
  );
}

/** A little over the menu's leave animation (globals.css, .menu[data-closing]). */
const MENU_LEAVE_MS = 160;

/** Nav wallet control: Connect, or address + MOI points + network with a menu. */
export function WalletButton() {
  const { address, isConnected, chainId, connector } = useAccount();
  const { disconnect } = useDisconnect();
  const { connectWallet, openNetworkHelp, openPicker, availability } = useWalletUI();
  const points = usePoints(address);
  // "closing" keeps the menu on screen while it leaves.
  const [menu, setMenu] = useState<"closed" | "open" | "closing">("closed");
  const menuOpen = menu === "open";
  const [connecting, setConnecting] = useState(false);
  const mounted = useMounted();
  const menuRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  const closeMenu = useCallback(() => setMenu((m) => (m === "open" ? "closing" : m)), []);
  /** Closes the menu and opens a dialog, which gives the focus back to the button when it closes. */
  const leaveFor = (openDialog: () => void) => {
    closeMenu();
    buttonRef.current?.focus();
    openDialog();
  };
  useEffect(() => {
    if (menu !== "closing") return;
    const t = window.setTimeout(() => setMenu("closed"), MENU_LEAVE_MS);
    return () => window.clearTimeout(t);
  }, [menu]);

  useEffect(() => {
    if (!menuOpen) return;
    const onDoc = (e: MouseEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) closeMenu();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        closeMenu();
        buttonRef.current?.focus();
      }
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        const items = [...(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
        const i = items.indexOf(document.activeElement as HTMLElement);
        e.preventDefault();
        items[(i + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus();
      }
    };
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [closeMenu, menuOpen]);

  if (!mounted) return <span className="btn btn-quiet btn-sm btn-touch invisible" aria-hidden="true">Connect wallet</span>;

  if (!isConnected || !address) {
    return (
      <div className="relative">
        <button
          type="button"
          className="btn btn-quiet btn-sm btn-touch"
          aria-busy={connecting}
          onClick={async () => {
            if (connecting) return; // one request at a time
            setConnecting(true);
            try {
              await connectWallet();
            } finally {
              setConnecting(false);
            }
          }}
        >
          {connecting && <span className="spinner" aria-hidden="true" />}
          {availability === "open-in-app" ? "Open in wallet" : connecting ? "Connecting…" : "Connect wallet"}
        </button>
      </div>
    );
  }

  const wrongNet = chainId !== CHAIN_ID;
  return (
    <div className="relative" ref={menuRef}>
      <button
        ref={buttonRef}
        type="button"
        className="btn btn-quiet btn-sm btn-touch"
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        onClick={() => setMenu((m) => (m === "open" ? "closing" : "open"))}
      >
        <span aria-hidden="true" className="seed-dot" style={wrongNet ? { background: "none", boxShadow: "inset 0 0 0 1.5px var(--jebi-warning)" } : { background: "var(--jebi-success)" }} />
        <span className="num text-[13px]">{shortAddress(address)}</span>
        <span className="hidden text-[13px] text-text-muted sm:inline">
          {points.data ? <><CountUp value={points.data.total} className="num" /> MOI</> : points.isError ? "– MOI" : "… MOI"}
        </span>
      </button>
      {menu !== "closed" && (
        // All of it shows when the window has room (.menu alone stops at 300px and cut the last row).
        <div role="menu" className="menu" data-align="end" data-closing={menu === "closing" || undefined} inert={menu === "closing"} style={{ minWidth: 264, maxHeight: "min(440px, calc(100dvh - var(--header-h) - 8px))" }}>
          <div className="menu-note">
            <p className="num text-text">{shortAddress(address)}</p>
            <p className="mt-1">
              {connector?.name && connector.id !== "injected" ? `${connector.name} · ` : ""}
              {wrongNet ? `On ${chainName(chainId)}. Cards switch you to GIWA Sepolia when you run them.` : "Connected to GIWA Sepolia"}
            </p>
            <p className="mt-1">{points.data ? <><span className="num text-amber-text">{points.data.total.toLocaleString("en-US")}</span> MOI points</> : points.isError ? "Points could not be loaded" : "Loading points…"}</p>
          </div>
          <Link role="menuitem" href="/points" className="menu-item" onClick={closeMenu}>Your points</Link>
          <Link role="menuitem" href="/compose" className="menu-item" onClick={closeMenu}>Compose a card</Link>
          <button role="menuitem" type="button" className="menu-item" onClick={() => leaveFor(openNetworkHelp)}>Network settings</button>
          <button role="menuitem" type="button" className="menu-item" onClick={() => leaveFor(openPicker)}>Switch wallet</button>
          <button
            role="menuitem"
            type="button"
            className="menu-item"
            onClick={() => {
              disconnect();
              setMenu("closed");
            }}
          >
            Disconnect
          </button>
        </div>
      )}
    </div>
  );
}
