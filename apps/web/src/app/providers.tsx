"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";
import { createConfig, http, WagmiProvider } from "wagmi";
import { injected } from "wagmi/connectors";
import { sepolia } from "wagmi/chains";
import { giwaSepolia } from "@jebi/core";
import { WalletUIProvider } from "./_components/wallet";
import { ToastProvider } from "./_components/ui/Toast";
import { Reveal } from "./_components/ui/Reveal";
import { PressFx } from "./_components/ui/PressFx";

// Ethereum Sepolia is listed so a card stage on the L1 side (e.g. a bridge deposit) can switch to it.
const config = createConfig({
  chains: [giwaSepolia, sepolia],
  transports: {
    [giwaSepolia.id]: http(process.env.NEXT_PUBLIC_GIWA_RPC ?? "https://sepolia-rpc.giwa.io/"),
    [sepolia.id]: http(process.env.NEXT_PUBLIC_SEPOLIA_RPC || undefined),
  },
  connectors: [injected()],
  ssr: true,
});

export function Providers({ children }: { children: React.ReactNode }) {
  const [queryClient] = useState(
    () => new QueryClient({ defaultOptions: { queries: { staleTime: 15_000, refetchOnWindowFocus: false, retry: 1 } } }),
  );
  return (
    <WagmiProvider config={config}>
      <QueryClientProvider client={queryClient}>
        <ToastProvider>
          <Reveal />
          <PressFx />
          <WalletUIProvider>{children}</WalletUIProvider>
        </ToastProvider>
      </QueryClientProvider>
    </WagmiProvider>
  );
}
