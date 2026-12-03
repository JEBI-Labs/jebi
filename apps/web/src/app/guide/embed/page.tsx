import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { baseUrl } from "@/lib/server-config";
import { embedEnv } from "@/lib/embed-partners";
import { CopyButton } from "../../_components/CopyButton";
import { Icon } from "../../_components/ui/Icon";
import { EMBED_HEIGHT, RISK_LINE, escapeAttr } from "../../_lib/embed-snippet";

export const metadata: Metadata = {
  title: "Embed a card",
  description: "Put a JEBI card on your own site with one iframe: the snippet, its height, what any site may show, and what partner sites get.",
};


const SECTIONS = [
  { id: "snippet", title: "The snippet" },
  { id: "sites", title: "Any site" },
  { id: "partners", title: "Partner sites" },
  { id: "safety", title: "What protects runners" },
];

function Section({ n, id, title, children }: { n: number; id: string; title: string; children: React.ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="reveal grid gap-x-8 gap-y-3 py-10 md:grid-cols-[48px_minmax(0,1fr)]" style={{ boxShadow: "inset 0 1px 0 var(--line)" }}>
      <span className="step-num md:pt-2">{String(n).padStart(2, "0")}</span>
      <div className="min-w-0">
        <h2 id={`${id}-title`} className="h-section">{title}</h2>
        <div className="mt-4 flex flex-col gap-4 text-[16px] leading-6 text-text-muted">{children}</div>
      </div>
    </section>
  );
}

export default async function EmbedGuidePage() {
  // Whether open embeds are on is the running server's setting (an env change needs no rebuild).
  await connection();
  const open = embedEnv().open;
  // The placeholder id is upper case on purpose, so it is not a real short id: built by hand.
  const example = `<iframe src="${escapeAttr(`${new URL(baseUrl).origin}/embed/SHORTID`)}" title="JEBI card: Card title" width="100%" height="${EMBED_HEIGHT}" style="max-width:500px;border:0;border-radius:24px;color-scheme:light" loading="lazy"></iframe>`;
  return (
    <div className="container-page page">
      <div className="grid gap-x-16 lg:grid-cols-[200px_minmax(0,720px)]">
        <aside className="hidden lg:block">
          <nav aria-label="On this page" className="sticky top-28 flex flex-col gap-1 text-[14px]">
            <p className="label mb-2">On this page</p>
            {SECTIONS.map((s) => (
              <a key={s.id} href={`#${s.id}`} className="rounded-sm py-1 text-text-muted hover:text-text">{s.title}</a>
            ))}
            <Link href="/guide" className="mt-4 rounded-sm py-1 text-text-muted hover:text-text">Docs</Link>
            <Link href="/guide/api" className="rounded-sm py-1 text-text-muted hover:text-text">API reference</Link>
          </nav>
        </aside>

        <div className="min-w-0">
          <header className="pb-10">
            <h1 className="h-page">Embed a card</h1>
            <p className="lede mt-3">
              Put one JEBI card on your own page with a single iframe. Visitors run it there with their own
              wallet, or open it on jebi.app.
            </p>
            <p className="meta mt-4 leading-7 lg:hidden">
              {SECTIONS.map((s) => <span key={s.id}><a className="hover:text-text" href={`#${s.id}`}>{s.title}</a></span>)}
            </p>
          </header>

          <Section n={1} id="snippet" title="The snippet">
            <p>
              Every card page has <span className="text-text">Copy embed code</span> under the card when the card can
              be embedded. It gives one line like this, with the card&apos;s short id and title filled in:
            </p>
            <pre className="num overflow-x-auto rounded-md bg-surface px-4 py-3 text-[13px] leading-6 text-text" data-testid="embed-snippet">{example}</pre>
            <div><CopyButton value={example} label="Copy example" toastTitle="Example copied" /></div>
            <p>
              The height, <span className="num text-text">{EMBED_HEIGHT}</span> px, fits the cards we measured at phone width,
              with the line a card shows on another site. On a partner site, a note that appears while the card runs (a
              network switch, an approval) may scroll inside the frame; give it more height if your page has room. Keep <span className="num text-text">color-scheme:light</span> in the
              style so the frame stays transparent around the card on dark pages too. Leave out <span className="num">sandbox</span>:
              a sandboxed frame cannot open jebi.app in a new tab.
            </p>
            <p>
              Hard-code the short id of a card you have looked at. Never build the iframe address from what a visitor
              typed or from a link someone sent you.
            </p>
          </Section>

          <Section n={2} id="sites" title="Any site">
            {open ? (
              <p>Any site served over https can show a card. JEBI shows it in a restricted form, because it does not know the site:</p>
            ) : (
              <p>
                Embeds are limited to partner sites right now. When JEBI opens them to every site, any https page will be
                able to show a card in a restricted form:
              </p>
            )}
            <ul className="row-list panel px-5 text-[15px]">
              <li className="py-4">The card runs on jebi.app, not in the frame: its button reads &ldquo;Run on jebi.app&rdquo; and opens the card in a new tab. The frame never talks to a wallet.</li>
              <li className="py-4">Only cards whose every step sends to the runner&apos;s own wallet or to a contract fixed in the <Link className="link" href="/registry">registry</Link>. A card that can pay an address its creator picked, such as a tip, does not show.</li>
              <li className="py-4">A line under the card reads &ldquo;{RISK_LINE}&rdquo; and names the site the card is shown on.</li>
              <li className="py-4">The card ignores anything in its address but the card itself: amounts and picks are typed on jebi.app.</li>
            </ul>
          </Section>

          <Section n={3} id="partners" title="Partner sites">
            <p>
              A partner site is one JEBI has listed by its exact origins. On those origins the card runs inside the frame
              with the visitor&apos;s wallet, every card that can be embedded shows (signed, by a Dojang-verified creator,
              blocks from the registry) without the risk line, and JEBI can turn on gas-free sponsored steps for that
              partner. Only the listed origins may frame it there. In browsers that cannot report whether the frame is
              really visible (Firefox, Safari), the button reads &ldquo;Run on jebi.app&rdquo; there too.
            </p>
            <p>
              To become a partner, send JEBI the origins you serve cards from (for example your main domain, its
              <span className="num"> www.</span> form and an app subdomain).
            </p>
            <div>
              <a className="btn btn-quiet btn-sm" href="https://x.com/jebi_giwa" target="_blank" rel="noopener noreferrer">Contact JEBI on X <Icon name="open" size={14} /></a>
            </div>
          </Section>

          <Section n={4} id="safety" title="What protects runners">
            <p>
              On a partner site, the wallet&apos;s own prompt is what a runner approves; the card shows what it will ask
              for before the wallet opens. Around it, the frame:
            </p>
            <ul className="row-list panel px-5 text-[15px]">
              <li className="py-4">keeps its run button on &ldquo;Run on jebi.app&rdquo; while any part of the card is hidden, cropped, covered, faded or shrunk by the page around it;</li>
              <li className="py-4">opens every link in a new tab on jebi.app and never changes page inside the frame;</li>
              <li className="py-4">accepts no messages from the page around it;</li>
              <li className="py-4">approves only the exact amount a step spends, never an unlimited allowance.</li>
            </ul>
          </Section>
        </div>
      </div>
    </div>
  );
}
