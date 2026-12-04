# JEBI — HEUNGBU Privacy Policy

Effective December 4, 2026

HEUNGBU is the JEBI browser extension for opening, running, composing and sharing JEBI cards on X. Its transactions use GIWA Sepolia and, for supported bridge steps, Ethereum Sepolia.

## Data handled by HEUNGBU

- **Posts and links on X.** The extension reads visible post text, links, author handles and post IDs in the page to find JEBI cards and show the post menu. It requests candidate `t.co` links from X and may follow their redirects to determine whether they point to a JEBI card. It sends card IDs and any card parameters needed to load or run a card to JEBI. It does not send full timelines, browsing history or private messages to JEBI.
- **Wallets and network requests.** The extension stores your selected wallet provider locally in Chrome. When a card or call needs a wallet, HEUNGBU uses the provider on the page for the connected public address, network, signatures and transaction requests. Keys and recovery phrases stay in your wallet. The extension queries GIWA and Ethereum Sepolia RPC services, including GIWA, PublicNode and thirdweb, for balances, registered names, transaction simulation and receipts. Those requests may contain addresses, names, post IDs, transaction hashes and call parameters.
- **Cards, points and sponsored calls.** When you publish a card, JEBI receives its title, description, selected image and call parameters, along with the creator’s public address and publication signature. Published cards and their creator addresses are publicly accessible. When you claim points or request sponsored gas, JEBI receives the address, card details, transaction information and any signature required to verify the request. JEBI records published cards, points claims and accepted sponsored calls in its database. The public leaderboard shows credited accounts and points.
- **Run notifications.** HEUNGBU remembers up to three wallet addresses you last connected on X. About every five minutes it asks JEBI for recent verified runs of the cards the current one created, shows the unread count on the toolbar icon, and stores those runs locally in Chrome (card ID, title, MOI, creation bonus, time and transaction hash, up to 30 per address), along with the transaction hashes needed to avoid counting a run twice, an unread counter and retry timers. Each request sends only the public address and a time or page cursor (like any web request, it also carries your IP address to JEBI, which uses it for rate limiting); nothing is sent before a wallet is connected or after you stop notifications. The list of runs for any address is public. **Stop notifications** in the toolbar popup keeps it off until you turn it on again; uninstalling removes the data.
- **Sharing and minting.** When you choose to share or reply with a card, the extension inserts the card link into X’s composer or opens an X posting form with the link and, for a reply, the target post ID. If you choose to mint a post, the post ID is included in the public testnet transaction. Confirmed on-chain transactions, including their addresses, amounts and call data, are public and may remain accessible indefinitely.

## Service providers and use

HEUNGBU communicates with X for link resolution and sharing, JEBI’s service hosted on Render and delivered through Cloudflare for cards and account features, your selected wallet for authorization and transactions, and the public RPC providers listed above for network reads. Card images may be loaded from the JEBI card’s image URL. Network services can receive connection metadata such as IP addresses, and JEBI uses this metadata to rate-limit requests and operate the service.

JEBI uses the data described here to deliver and secure HEUNGBU’s features. HEUNGBU does not sell user data or use it for advertising, lending or credit decisions. JEBI’s use of data obtained through Chrome APIs follows the Chrome Web Store User Data Policy, including its Limited Use requirements.

## Your choices

You can decline wallet requests, remove the extension’s local data by uninstalling it, or restrict its site access through Chrome. Contact the JEBI team about access to or removal of data held by JEBI. Public blockchain records are controlled by the network and cannot be removed by the JEBI team.

[Contact JEBI](mailto:jebi.giwa@gmail.com) · [JEBI website](https://jebi.app) · [Source code](https://github.com/JEBI-Labs/jebi/tree/main/apps/extension)
