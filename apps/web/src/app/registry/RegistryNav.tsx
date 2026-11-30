import Link from "next/link";

/** The two views of the registry: the block list and its live performance. */
export function RegistryNav({ current }: { current: "blocks" | "performance" }) {
  const items = [
    { key: "blocks", href: "/registry", label: "Blocks" },
    { key: "performance", href: "/registry/performance", label: "Performance" },
  ] as const;
  return (
    <nav aria-label="Registry views" className="reg-tabs mt-8">
      {items.map((i) => (
        <Link key={i.key} href={i.href} className="reg-tab" aria-current={current === i.key ? "page" : undefined}>{i.label}</Link>
      ))}
    </nav>
  );
}
