# The Korean demo cards

Five cards that ask who the runner is with [KProof](./kproof.md), so one person cannot collect with many
wallets. Titles, texts and blocks: [`contracts/demo-cards.json`](../contracts/demo-cards.json).

| Card | Block | Who | Price | To the card's creator |
| --- | --- | --- | --- | --- |
| dKRW | `giwa.bridge.deposit-eth`, `jebi.dkrw.buy` | Korean mobile ID | any amount of ETH | 1% of the ETH |
| Airdrop | `jebi.dkrw.airdrop` | Korean mobile ID | free, 10,000 dKRW each, 1,000 people | none |
| Running crew | `jebi.crew.check-in` | 용산구, 19 to 39 on 2027-01-30 | 10,000 dKRW, 40 places | 10% |
| Meet-up | `jebi.meetup.check-in` | 영등포구, 20 to 30 on 2027-01-23 | free, 12 places | none |
| Whisky | `jebi.whisky.buy` | born in 2007 or earlier (19 by 2027-01-01) | 230,000 dKRW, 100 bottles | 10% |

The events are samples: no whisky is sold or shipped, and the restaurant named on the meet-up card has no
part in it. dKRW is a test token: nothing backs it and it has no value. Selling alcohol online is
restricted in Korea; have it checked before anything like the whisky card becomes real.

The commission is paid inside the contracts, at once, to whoever published the card. These blocks do not go
through JebiRouter.

## The price of dKRW

`lib/krw-rate.ts` reads Binance's ETH/USDT and Upbit's KRW/USDT, multiplies them, and compares the result
with Upbit's own KRW/ETH: more than 3% apart, or a missing price, and the card refuses to run. The price is
signed with `JEBI_KPROOF_SIGNER_KEY` for ten minutes; `JebiDemoKRW.buy` checks it against the signer of the
gate in `JebiProofPass`. Whoever holds that key can set the price. The server needs to reach
`data-api.binance.vision` and `api.upbit.com`.

## Being there: the check-in

The crew and meet-up passes need a code that the host shows at the venue. The host (the admin) opens the
check-in with one transaction, which stores only the code's hash and the hours it works:

    CODE=HANGANG7 HOURS=3 pnpm --filter @jebi/contracts demo-cards --check-in=crew --serve

The code can be read on chain after its first use, so someone at home could then use it. Keep the hours
short, or change the code during the event. It shows that a person knew the code, not where they stood.

## Switching them on

After JebiProofPass is live ([kproof.md](./kproof.md#switching-it-on)):

1. `KPROOF_SIGNER=<address> pnpm --filter @jebi/contracts demo-cards --serve`: the admin signs ten
   transactions (four deployments, six `setGate`). No key is read by the script.
2. `KRW_TX=… CREW_TX=… MEETUP_TX=… WHISKY_TX=… KPROOF_SIGNER=… pnpm --filter @jebi/contracts demo-cards --record`,
   then `pnpm --filter @jebi/contracts verify`.
3. Merge and deploy the site, then publish the cards from the composer with the pictures `krw`, `airdrop`,
   `crew`, `meetup` and `whisky`. The wallet that publishes gets the commission.
4. The new thumbnails show in X after the next extension release.

Editing either contract, `DEMO_EVENTS` or a gate's slug changes the addresses: run `demo-cards --plan` again.

## Tests

`contracts/test/JebiDemoCards.ts`, `packages/core/test/demo-cards.test.ts`, `apps/web/test/krw-rate.test.ts`,
and all of it in a browser on a local chain: `apps/web/test/regression/e2e/demo-cards.browser.mjs`. KProof's
answers and the exchange prices are stand-ins there: no test holds a true proof.
