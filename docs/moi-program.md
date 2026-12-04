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

## Genesis Season 1 rewards

Genesis stays open until an operator records the cutoff. A ranked wallet links X and either completes credited runs on two distinct UTC days or has two distinct other wallets run its cards for credit. Ranking uses season card execution and creator MOI, then distinct activity days, earliest time at the score, and wallet address.

At cutoff, JEBI awards the ranked edition to up to 1,000 eligible wallets. The community edition gives a late arrival the same draw chance as any other candidate. An X-linked wallet with at least one credited card run or creator credit during Genesis enters once, after the ranked recipients are removed. Up to 100 different wallets receive the community edition. These are wallet-bound JEBI achievements stored in PostgreSQL and displayed on Points and share cards.

First Flight recognizes the first credited run. Card Maker recognizes the first creator credit. The season snapshot awards the highest applicable Genesis Top 10 or Top 100 badge. Community Pick recognizes individual cards with five distinct credited external runners. Explore highlights the three cards with the most first-time runners per card in the current UTC week. While points require a linked X account, a runner is an X account, not a wallet: a run counts only if it was claimed after its wallet linked X, and wallets are grouped by the X account behind them. Runs from before the requirement therefore do not count toward Community Pick or the spotlight. Without the requirement a runner is a wallet.

**X account age.** While points require a linked X account, the X account itself must be at least 30 days old (`X_MIN_ACCOUNT_AGE_DAYS`). A wallet earns from the later of the moment it linked X and the moment its X account turns 30 days old; a run mined before that earns nothing, for the runner, for the creator's credit (the creator's own account must be old enough too) and for the inviter bonus, and is not credited afterwards. The age is read from the X user id, which is a snowflake carrying its creation time (`WalletXIdentity.xCreatedAt`); ids from before snowflake user ids have no time and count as old. The same date decides who is a runner for Community Pick and the spotlight. /points shows a linked wallet the date it starts earning.

### Closing operations

Use the existing team `JEBI_ADMIN_TOKEN` from an authenticated shell. Close only when the team is ready to issue awards.

```sh
printf 'header = "Authorization: Bearer %s"\n' "$JEBI_ADMIN_TOKEN" |
  curl --silent --show-error --fail-with-body --config - \
    --json '{"action":"close"}' 'https://jebi.app/api/points/rewards'
```

The close action freezes the cutoff, ranked results and draw roster, then records awards after verifying the committed [drand Quicknet](https://docs.drand.love/developer/) round. HTTP 200 returns the final counts. HTTP 202 means the round is temporarily unavailable. Repeat the same close request to recover and retain the original cutoff, roster and round.

`GET /api/points/rewards/draw` returns the canonical roster and signed round. To reproduce the draw, sort the lowercase candidate addresses with a bytewise ascending comparison and join them with LF without a trailing newline. SHA-256 of that UTF-8 string is the roster hash. Score each candidate using SHA-256 of the UTF-8 string `randomness:account`, with the exact published lowercase hexadecimal randomness and address. Sort by the hexadecimal score, then by address, and take the first 100 or the entire roster when it has fewer than 100 candidates.
