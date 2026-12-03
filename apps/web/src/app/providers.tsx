"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";
import { usePathname } from "next/navigation";
import { createConfig, createStorage, http, WagmiProvider, type Config } from "wagmi";
import { injected } from "wagmi/connectors";
import { sepolia } from "wagmi/chains";
import { giwaSepolia } from "@jebi/core";
import { WalletUIProvider } from "./_components/wallet";
import { ToastProvider } from "./_components/ui/Toast";
import { Reveal } from "./_components/ui/Reveal";
import { EmbedNavGuard, isEmbedPath } from "./_components/embed-context";
import { safeStorage } from "./_lib/safe-storage";

let config: Config | null = null;

/**
 * The wagmi config, created on first use rather than at module load: creating it starts wallet
 * discovery (EIP-6963) and the reconnect that reads the injected provider, which a restricted card
 * embed must never do. Ethereum Sepolia is listed so a card stage on the L1 side (e.g. a bridge
 * deposit) can switch to it.
 */
export function wagmiConfig(): Config {
  config ??= createConfig({
    chains: [giwaSepolia, sepolia],
    transports: {
      [giwaSepolia.id]: http(process.env.NEXT_PUBLIC_GIWA_RPC ?? "https://sepolia-rpc.giwa.io/"),
      [sepolia.id]: http(process.env.NEXT_PUBLIC_SEPOLIA_RPC || undefined),
    },
    connectors: [injected()],
    // Never throws where third-party storage is blocked (a card embedded in another site's iframe).
    storage: createStorage({ storage: safeStorage() }),
    ssr: true,
  });
  return config;
}

/** The wallet layer: wagmi and the wallet UI (picker, network help). */
export function WalletProviders({ children }: { children: React.ReactNode }) {
  return (
    <WagmiProvider config={wagmiConfig()}>
      <WalletUIProvider>{children}</WalletUIProvider>
    </WagmiProvider>
  );
}

export function Providers({ children }: { children: React.ReactNode }) {
  const [queryClient] = useState(
    () => new QueryClient({ defaultOptions: { queries: { staleTime: 15_000, refetchOnWindowFocus: false, retry: 1 } } }),
  );
  // A card embed (/embed/<id>) adds the wallet layer itself, and only in partner mode
  // (embed/[shortId]/EmbedClient): a restricted embed never touches a wallet.
  const embed = isEmbedPath(usePathname());
  return (
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <Reveal />
        <EmbedNavGuard />
        {embed ? children : <WalletProviders>{children}</WalletProviders>}
      </ToastProvider>
    </QueryClientProvider>
  );
}
