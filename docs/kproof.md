# KProof: cards for people who proved something

A card can ask who its runner is, without learning who they are. The first one is a sample ticket for
adults (`jebi.ticket.claim`). The proof comes from [KProof](https://demo.koreanproof.com) (Masse Labs):
the person answers on their phone from their Korean mobile ID, and the phone makes a zero-knowledge proof.

## How a run goes

1. The runner opens the card and connects a wallet. Under the card, `ProofGate.tsx` asks for the proof.
2. `POST /api/proofs { gate, account }`: the server asks KProof's relay for a request made for this wallet
   (`lib/kproof.ts`). The page shows it as a QR code, or as a button on a phone.
3. The person approves in the KProof app. The page polls `GET /api/proofs/{id}`.
4. The server checks the answer: circuit, question, scope, KProof's status key, date (today in Korea, one
   day either side), then KProof's verifier contract. It signs "this proof is for this wallet" and
   returns the transaction.
5. The runner sends it: `JebiProofPass.pass` verifies the proof again on chain and marks the wallet.
6. The card runs as any card: `JebiTicket.claim()` asks `JebiProofPass.passed(gate, wallet)`.

A wallet that has not passed gets a plain message from `POST /api/calls/{card}` (`gatePrecheck`), so X,
HEUNGBU and chat apps say what to do. The proof itself is made on jebi.app only.

## What is trusted, and what is not known

- **The signature.** A KProof proof names no wallet, so without it a copied proof could be used for another
  wallet. The server signs only for the wallet the request was made for. The signer alone can pass nobody.
- **The owner** can replace a gate's verifier, signer and status key, never its question or scope.
- **One per person.** KProof gives two numbers per person and scope: one from name and birth date, one from
  the ID's holder. Either one already used refuses the pass. Two people with the same name and birth date
  would share the first; how KProof makes the second for a driver's licence and a resident card of one
  person is a question for Masse Labs.
- **A request sent to someone else.** A person could be talked into proving for a stranger's wallet. The
  KProof app shows the wallet's first and last characters in the request text.
- **Privacy.** JEBI sees the proof and the two one-way numbers, which become public on chain. No name, birth
  date or address. `ProofRequest` keeps the wallet and KProof's request id for a day, never the answer.
- **Not a legal identity check.** It says "a holder of a valid ID meets this condition", not who it is.
- KProof's API has no key. Its addresses and rules were read from the demo site on 2026-12-31
  (`packages/core/src/kproof.ts`); ask Masse Labs before relying on them, and after any change of theirs.

## The adult gate

`adult-2007`: born on or before 2007-12-31, which is 19 by birth year in 2026 (Korean youth protection law).
A gate's question is fixed on chain.

## Other gates

`packages/core/src/kproof.ts` holds every gate: birth-date conditions (`conditions`) or addresses
(`regions`, up to 16 areas, each with KProof's own verifier for that circuit). `BLOCK_GATES` lists what each
block needs; with more than one, the page asks them in order. For a new one, add a `ProofGate` and a line in
`BLOCK_GATES`, and call `setGate`. The Korean demo cards use six: [demo-cards.md](./demo-cards.md).

KProof answers three questions only (read from its demo on 2026-12-31): birth date, address, and ownership.
It says nothing about **gender** or **nationality**: a foreign resident with a Korean mobile ID passes too.
Areas follow legal districts (법정동), so 마포동 works and the administrative 마포1동 does not.
Its demo offers city (시·도), district (시·군·구), 읍·면·동 and building, while its home page speaks of 시·도 only and
of an app that is not out yet (2026-12-31). The relay accepts any area text, even a made-up one, so an accepted
request is no evidence: a district gate counts as working only after a true proof from a phone.
Each gate gives a person one wallet, but two gates are separate proofs: nothing links them to one person, so
two people together could pass an age gate and a region gate for one wallet.

## Switching it on

Steps 1 to 4 were done on 2026-12-31 ([addresses](operations.md)). The contract addresses are known before
deployment (CREATE2).
**Deploy before merging**: the block is listed as soon as the code is live.

1. Make a new key for the signer. It needs no ETH. Keep it out of chat and Git.
2. `KPROOF_SIGNER=<its address> pnpm --filter @jebi/contracts proof-pass --serve`: the admin signs three
   transactions (two deployments, one `setGate`).
3. `PASS_TX=… TICKET_TX=… KPROOF_SIGNER=… pnpm --filter @jebi/contracts proof-pass --record`, then `pnpm --filter @jebi/contracts verify`.
4. Set `JEBI_KPROOF_SIGNER_KEY` on Render. `GET /api/health` then shows `kproof: true`.
5. Publish the card from the composer with the block "Adult show ticket".

Any edit of the two contracts changes their addresses: run `proof-pass --plan` again.

## Tests

`contracts/test/JebiProofPass.ts`, `packages/core/test/kproof.test.ts` (hashes pinned to KProof's own code),
`apps/web/test/kproof.test.ts`, and the whole flow in a browser on a local chain:
`apps/web/test/regression/e2e/kproof-ticket.browser.mjs` and `demo-cards.browser.mjs`. **No test holds a true proof**: only a person with
a mobile ID can make one, so the first run on a real phone is part of the launch.
