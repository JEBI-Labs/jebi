# Publish a card through the API

Use this only when the user asks for it and can sign EIP-712 typed data (`eth_signTypedData_v4`) in a wallet
tool they control. Otherwise use the composer link in [SKILL.md](../SKILL.md).

`POST /api/blinks` needs the creator's signature. There is no unsigned mode, login or API key. The agent
prepares the message, **the user signs it in their wallet**, and the agent sends the result. Never ask for
the key, and never sign for the user.

The wallet shows the title, the creator and a hash of the content. It does not show the recipient or the
blocks, so confirm all of those with the user before they sign.

## 1. Build the message

Needs Node.js and `viem` (`npm install viem`). Edit `card` with the confirmed values, save this as
`card.mjs` and run `node card.mjs`. It writes `card.json` and `typed-data.json`.

```js
import { writeFileSync } from 'node:fs';
import { getAddress, keccak256, stringToBytes } from 'viem';

const card = {
  template: 'chain', // always "chain", also for one block
  creator: '0x664bB672e306DC304ADAE5F0d0663844fEB74984', // the wallet that will sign
  title: 'Mint a GOURD',
  description: 'One free GOURD NFT on GIWA Sepolia.',
  icon: 'https://jebi.app/img/cards/mint.jpg', // optional: leave the line out for the default
  params: { stages: [{ blockId: 'jebi.nft.mint', params: {}, label: 'Mint a GOURD' }] },
  issuedAt: Math.floor(Date.now() / 1000),
};

// JSON with sorted keys and no spaces.
const canonical = (v) =>
  v === null || typeof v !== 'object' ? JSON.stringify(v)
  : Array.isArray(v) ? `[${v.map(canonical).join(',')}]`
  : `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(',')}}`;

const contentHash = keccak256(stringToBytes(canonical({
  ...card, creator: card.creator.toLowerCase(), icon: card.icon ?? null,
})));

const typedData = {
  types: {
    EIP712Domain: [
      { name: 'name', type: 'string' }, { name: 'version', type: 'string' }, { name: 'chainId', type: 'uint256' },
    ],
    PublishCard: [
      { name: 'notice', type: 'string' }, { name: 'title', type: 'string' }, { name: 'creator', type: 'address' },
      { name: 'contentHash', type: 'bytes32' }, { name: 'issuedAt', type: 'uint256' },
    ],
  },
  domain: { name: 'JEBI cards', version: '1', chainId: 91342 },
  primaryType: 'PublishCard',
  message: {
    notice: 'Sign to publish. No gas.', title: card.title, creator: getAddress(card.creator),
    contentHash, issuedAt: card.issuedAt,
  },
};

writeFileSync('card.json', JSON.stringify(card));
writeFileSync('typed-data.json', JSON.stringify(typedData, null, 2));
```

Rules the server checks:

- `title` up to 80 characters, `description` up to 280, both trimmed and not empty.
- 1 to 5 stages. Each has a `blockId`, its creator inputs in `params` as strings, and an optional `label`
  of up to 40 characters.
- `icon` is a JEBI picture: `https://jebi.app/img/cards/<name>.jpg` with `chain`, `mint`, `name`, `stamp`,
  `tip` or `seed`.
- No other fields. The body must be exactly what was hashed.

## 2. The user signs

Give the user `typed-data.json`. They sign with the `creator` wallet and give you back the signature only
(it starts with `0x`). A signature expires 15 minutes after `issuedAt`, so send it promptly.

## 3. Publish

```bash
jq --arg s "$SIGNATURE" '. + {signature: $s}' card.json \
  | curl -s -X POST https://jebi.app/api/blinks -H 'Content-Type: application/json' -d @-
```

```json
{
  "shortId": "k3v9x2qa",
  "url": "https://jebi.app/b/k3v9x2qa",
  "points": { "account": "0x664b…4984", "awarded": 0, "onFirstRun": 20 }
}
```

Return `url`, after reading the card back with `GET /api/calls/{shortId}`.

## Errors

| Status | `error` | What to do |
|---|---|---|
| 400 | `unknown field …`, `bad creator`, `stage 2: missing recipient (Recipient address)`, `stage 1: unknown block …` | Fix the value, then build and sign again |
| 400 | `missing signature: sign the card to publish it` | The user has not signed. Do not work around it |
| 401 | `the signature has expired: sign the card again` | Build a new message and ask for a new signature |
| 401 | `the signature is not the creator's: …` | Wrong wallet, or the card changed after signing |
| 409 | `this signed card was already published` | It is already live. Look it up with `GET /api/cards?creator=` |
| 413 | `request body larger than …` | The body limit is 32 KB by default |
| 429 | `too many requests …` | Wait for `Retry-After`. By default 20 a minute per IP address and 10 per creator |

After a timeout, look the card up by creator before you try again.
