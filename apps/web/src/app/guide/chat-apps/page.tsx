import type { Metadata } from "next";
import Link from "next/link";
import { CopyButton } from "../../_components/CopyButton";
import { Icon } from "../../_components/ui/Icon";
import { baseUrl } from "@/lib/server-config";
import { Section } from "../Section";

export const metadata: Metadata = {
  title: "JEBI in chat apps",
  description: "Add JEBI to Claude, ChatGPT or Gemini, ask for a card in the chat, and open it on jebi.app to run it.",
};

const MCP_URL = `${baseUrl.replace(/\/+$/, "")}/mcp`;

/** Who can add a custom server, and how, from each app's own help page. Check them again before editing. */
const CHECKED = "22 December 2026";

function Steps({ items }: { items: React.ReactNode[] }) {
  return (
    <ol className="row-list panel px-5 text-[15px]">
      {items.map((item, i) => (
        <li key={i} className="flex gap-4 py-4"><span className="step-num mt-1">{i + 1}</span><span className="min-w-0">{item}</span></li>
      ))}
    </ol>
  );
}

function HelpLink({ href, children }: { href: string; children: React.ReactNode }) {
  return <div><a className="btn btn-quiet btn-sm" href={href} target="_blank" rel="noopener noreferrer">{children} <Icon name="open" size={14} /></a></div>;
}

const B = ({ children }: { children: React.ReactNode }) => <span className="font-medium text-text">{children}</span>;
const Url = () => <span className="num break-all text-[14px] text-text">{MCP_URL}</span>;

export default function ChatAppsPage() {
  return (
    <div className="container-page page">
      <div className="max-w-[720px]">
        <header className="pb-10">
          <p className="meta"><span><Link className="hover:text-text" href="/guide">Docs</Link></span><span>Chat apps</span></p>
          <h1 className="h-page mt-3">JEBI in chat apps</h1>
          <p className="lede mt-3">
            Ask for a JEBI card in your chat app, see what it does, then open it on jebi.app and sign with your own
            wallet. JEBI needs no account and no key. Everything runs on GIWA Sepolia, a test network.
          </p>
          <div className="panel mt-6 flex flex-wrap items-center justify-between gap-3 px-5 py-4">
            <span><span className="label block">Address to add</span><span className="mt-2 block"><Url /></span></span>
            <CopyButton value={MCP_URL} label="Copy address" toastTitle="Address copied" />
          </div>
        </header>

        <Section n={1} id="claude" title="Claude">
          <p>Works on Free, Pro and Max. A Free account can have one custom connector. On Team and Enterprise, an owner adds it first.</p>
          <Steps items={[
            <>Open the <a className="link" href="https://claude.ai/customize/connectors" target="_blank" rel="noopener noreferrer">connectors page</a>, choose <B>+ Add</B>, then <B>Add custom connector</B>.</>,
            <>Paste <Url /> and choose <B>Continue</B>.</>,
            <>Under <B>Sign-in method</B>, keep or choose <B>No sign-in</B>. Then choose <B>Add</B>.</>,
            <>In a chat, choose <B>+</B>, then <B>Connectors</B>, and make sure JEBI is on.</>,
          ]} />
          <HelpLink href="https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp">Claude help</HelpLink>
        </Section>

        <Section n={2} id="chatgpt" title="ChatGPT">
          <p>
            OpenAI offers custom MCP servers on Business, Enterprise and Edu workspaces, in ChatGPT on the web. On
            Business, an admin or owner has to add it. OpenAI&apos;s help page does not list Free, Plus or Pro.
          </p>
          <Steps items={[
            <>Open <a className="link" href="https://chatgpt.com/plugins" target="_blank" rel="noopener noreferrer">Plugins</a>, choose the plus button, then <B>Add custom MCP server</B>.</>,
            <>Enter a name, such as JEBI. Under <B>Connection</B>, paste <Url />.</>,
            <>Choose no authentication. Read the warning and choose <B>I understand and want to continue</B>.</>,
            <>Choose <B>Create as a plugin</B> and install it. In a new chat, type <span className="num text-text">@</span> and pick JEBI.</>,
          ]} />
          <HelpLink href="https://help.openai.com/en/articles/12584461-developer-mode-and-mcp-apps-in-chatgpt">ChatGPT help</HelpLink>
        </Section>

        <Section n={3} id="gemini" title="Gemini">
          <p>
            For now Google offers custom apps to people in the US who are 18 or over, in English, with a personal Google
            Account and <B>History</B> on. You add the app on the web; after that it also works in the Gemini mobile app.
          </p>
          <Steps items={[
            <>On a computer, open <a className="link" href="https://gemini.google.com" target="_blank" rel="noopener noreferrer">gemini.google.com</a>, then <B>Settings</B> and <B>Connected Apps</B>. It may be under <B>Personal Intelligence</B>.</>,
            <>Under <B>Custom apps</B>, paste <Url /> and choose <B>Next</B>. Follow the steps on the screen.</>,
            <>In a chat, type <span className="num text-text">@</span> and pick JEBI.</>,
          ]} />
          <HelpLink href="https://support.google.com/gemini/answer/17209137?hl=en&co=GENIE.Platform%3DDesktop">Gemini help</HelpLink>
        </Section>

        <Section n={4} id="ask" title="What to ask">
          <ul className="row-list panel px-5 text-[15px]">
            {[
              "Show me this JEBI card: https://jebi.app/b/…",
              "Find JEBI cards that mint something for free.",
              "Make a JEBI card so friends can tip me test ETH.",
              "How many people have run my card?",
            ].map((t) => <li key={t} className="py-4 text-text">{t}</li>)}
          </ul>
          <p>
            The card appears in the chat if your app can show it. If not, you get its link. To make a card, you get a link
            to the <Link className="link" href="/compose">composer</Link> with everything filled in: check it, then sign to publish.
          </p>
          <p>
            To run a card, type the amount on it if it asks for one and choose <B>Run on jebi.app</B>. Check the card
            there and sign with your wallet. When you come back, the card in the chat shows each finished step and its
            transaction.
          </p>
        </Section>

        <Section n={5} id="safety" title="Before you sign">
          <p>
            JEBI in a chat only finds, shows and prepares cards. It cannot sign, send or publish, and it never asks for a
            private key or seed phrase. Signing always happens on jebi.app, in your wallet.
          </p>
          <p>
            A chat app can get things wrong. Check the recipient, the amount and the creator on the card itself. New to
            this? Start with <Link className="link" href="/guide">wallets and test ETH</Link>.
          </p>
          <p className="text-[13px] text-text-subtle">Steps for each app checked against its own help pages on {CHECKED}. They change often.</p>
        </Section>
      </div>
    </div>
  );
}
