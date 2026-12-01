# MOI missions and referrals

JEBI adapts [Ammora Season 2](https://ammora.org/waitlist)'s daily and weekly missions, invite codes, and leaderboard to activity that JEBI can verify on GIWA Sepolia. The primary goal is to turn a shared invite into a new wallet's first eligible card run. The retention goal is to bring that wallet back for more verified runs.

## Missions and points

- The daily mission tracks one credited GIWA Sepolia card transaction. It resets at 00:00 UTC.
- The weekly mission tracks three credited GIWA Sepolia card transactions. It resets on Monday at 00:00 UTC. One batched transaction counts as one run.
- One-time missions track the first credited run, the first creator credit, and the first qualified referral. Existing eligible activity counts toward these milestones.
- The missions use the time when a verified claim enters the ledger. Completing a mission tracks progress and uses existing execution points. MOI are off-chain testnet activity points.
- Regular execution, creator rewards, daily limits, earnings, and leaderboard ranking continue to read the existing claims and events. Referral bonuses also appear in the points history and leaderboard.

## Invite flow

1. A wallet signs a message on `/points` to create a permanent link. Opening `/points?ref=<code>` prefills the invite code.
2. A guest connects a wallet and signs to accept the code. A wallet can accept one invite from a different wallet, before its first credited value-moving GIWA run. The accepted invite is pending.
3. The first eligible receipt qualifies the invite. It must come from a value-moving GIWA Sepolia card published by another wallet, be mined after acceptance, and award execution points under the existing limits.
4. Qualification adds **20 MOI** for the inviter and **10 MOI** for the invitee. During the optional X rollout, inviter rewards beyond the first five require both wallets to link X before the qualifying transaction. Once X verification is required for participation, all eligible referrals can earn the inviter bonus.
5. The referral dashboard tracks rewarded invites and the next goal. It starts with one, three, five, ten, and higher milestones. Beyond 100 it adds another goal for every 50 rewarded invites. Milestone totals show cumulative MOI already earned through the per-invite reward.

## Verification and rollout

`GET /api/points/referrals?account=<wallet>` returns mission progress and summary counts without exposing which wallets are connected by a referral. `POST /api/points/referrals` requires a wallet signature bound to the site origin, the wallet, the network, the requested action, and the invite code when accepting. Signatures expire after five minutes. The signature authorizes the referral action without spending gas.

Referral attribution, receipt claims, and rewards use the existing PostgreSQL advisory lock. Qualification and its ledger entries commit together. A replayed receipt, a free run, a self-authored card, and a transaction mined before acceptance cannot award referral MOI.

Apply the additive migration with `pnpm --filter web exec prisma migrate deploy` before the new web build serves traffic. It creates two tables without rewriting existing claims or balances. The release requires the canonical `NEXT_PUBLIC_BASE_URL` for share links and signature verification. Smoke-test `/points`, a link with a prefilled invite, and the leaderboard after deploying. The program runs with the existing GIWA deployments.

## Initial measurement

Track accepted invites, qualification rate, time to first eligible run, and seven-day return rate after qualification. The `Referral` timestamps and `PointClaim` rows support these measures. Grouped counts are enough for the initial rollout. Review qualifications with unusually concentrated card or inviter usage. A wallet signature proves control of an address, and the one-to-one X binding gives the program a second verified identity for ongoing referral rewards.

## Wallet and X identity

With `JEBI_REQUIRE_X_LINK=true`, anyone can view cards, existing points and the leaderboard. New MOI and invite participation require a wallet signature and an X account linked on `/points`. The receipt must be mined after the wallet is linked. The creator must also be linked to earn creator MOI, and both invite participants must be linked for the referral to qualify. Existing points and accepted invites remain in the ledger. Eligibility is based on the receipt's verified sender, including claims from the extension.

Create a confidential OAuth 2.0 app for JEBI in the X Developer Console with the callback `https://jebi.app/api/identity/x/callback`. Put its client ID and secret in Render as `JEBI_X_CLIENT_ID` and `JEBI_X_CLIENT_SECRET`. Use the canonical JEBI origin for `NEXT_PUBLIC_BASE_URL`. The wallet signature is tied to a short-lived browser challenge. OAuth uses state and PKCE, preserves a pending invite link across the redirect, and saves the numeric X ID without retaining OAuth tokens. Each wallet and X ID can be paired once. [X OAuth documentation](https://docs.x.com/fundamentals/authentication/oauth-2-0/authorization-code)

The additive identity migration creates two tables. JEBI exchanges the OAuth code and makes one `GET /2/users/me` request to verify the authenticated account's numeric ID. X lists this self-lookup as a free endpoint. Without OAuth credentials, the site continues to use wallet-only participation. With credentials present, verify one complete authorization in production before setting `JEBI_REQUIRE_X_LINK=true`. [Get My User](https://docs.x.com/x-api/users/get-my-user) · [X team's endpoint pricing reference](https://github.com/cursor/plugins/pull/231/files)

## Genesis season and card rewards

Genesis opens when its database migration is applied. It stays open until an operator records the cutoff. Only credited card execution and creator activity from the season counts toward Genesis rank. Invites continue to add to lifetime MOI. To enter the Genesis ranking, a wallet must link X and complete either credited runs on two distinct UTC days or have two distinct other wallets run its cards for credit. The table orders eligible wallets by season MOI, distinct activity days, time when the wallet reached that score, then wallet address.

First Flight recognizes a wallet's first credited run. Card Maker recognizes its first creator credit. The finalized snapshot awards the highest applicable Genesis Top 10 or Top 100 badge, which appears on the lifetime leaderboard and its shared card images. Community Pick recognizes individual cards with five distinct credited external runners. Explore highlights the three cards with the most first-time runners per card in the current UTC week.

### Closing operations

All three actions on `POST /api/points/rewards` use the team's existing `JEBI_ADMIN_TOKEN`. Keep it in the deployment environment or password manager. To act from an authenticated shell, use the following wrapper with the token already in that shell.

```sh
jebi_season() {
  printf 'header = "Authorization: Bearer %s"\n' "$JEBI_ADMIN_TOKEN" |
    curl --silent --show-error --fail-with-body --config - --json "$1" 'https://jebi.app/api/points/rewards'
}
```

1. Run `jebi_season '{"action":"close"}'` when the team ends the season. Repeating it returns the original cutoff. Check the provisional ranks at `GET /api/points/rewards?limit=100` and inspect an individual wallet with the optional `account` parameter.
2. After the 48-hour review, run `jebi_season '{"action":"finalize"}'`. This saves the ranked snapshot and commits the first 1,000 eligible wallets and their ranks to a Merkle root. The reply includes the number of recipients and the root. For an empty snapshot the root is null.
3. When there are recipients, set `JEBI_GENESIS_MERKLE_ROOT` to that root in the deployer environment and run `pnpm --filter @jebi/contracts exec hardhat run scripts/deploy-genesis-sbt.ts --network giwaSepolia`. Verify the returned contract with `pnpm --filter @jebi/contracts exec hardhat verify --network giwaSepolia CONTRACT_ADDRESS "$JEBI_GENESIS_MERKLE_ROOT"`.
4. Run `jebi_season '{"action":"publish","address":"CONTRACT_ADDRESS"}'` with that address. The API checks that the contract on GIWA Sepolia exposes the finalized root, a valid claim deadline, and the ERC-5192 interface. Eligible wallets can claim their own token on Points. The window expires 30 days after contract deployment.

The snapshot and contract carry the recipient wallet and final rank. The contract commits to one root at deployment and issues one non-transferable SBT per eligible wallet. [ERC-5192](https://eips.ethereum.org/EIPS/eip-5192)
