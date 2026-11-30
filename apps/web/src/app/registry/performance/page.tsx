import type { Metadata } from "next";
import Link from "next/link";
import { RegistryNav } from "../RegistryNav";
import { PerformanceClient } from "./PerformanceClient";

export const metadata: Metadata = {
  title: "Block performance",
  description: "Live figures for every registered JEBI block: runs, wallets, amounts routed and commission, measured on GIWA Sepolia.",
};

export default function PerformancePage() {
  return (
    <div className="container-page page">
      <header>
        <nav aria-label="Breadcrumb" className="meta mb-6">
          <span><Link href="/registry" className="hover:text-text">Block registry</Link></span>
          <span aria-current="page" className="text-text-muted">Performance</span>
        </nav>
        <h1 className="h-page">Block performance</h1>
        <p className="lede mt-3">
          How each registered block is used: runs, wallets, amounts routed and the commission they made.
        </p>
        <RegistryNav current="performance" />
      </header>
      <PerformanceClient />
    </div>
  );
}
