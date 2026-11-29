/**
 * The public HTTP API, as the route handlers in src/app/api implement it. Examples were captured
 * from a running server (trimmed where marked "…"); `$BASE` is replaced with the site's own origin.
 */

export type Method = "GET" | "POST" | "DELETE";

export interface Field { name: string; type: string; note: string }
export interface ErrorRow { status: string; when: string }

export interface Endpoint {
  id: string;
  method: Method;
  path: string;
  title: string;
  summary: string;
  /** Path and query parameters. */
  params?: Field[];
  /** Body fields (JSON unless the summary says otherwise). */
  body?: Field[];
  response: string;
  /** Plain-text notes about the response fields. */
  responseNotes?: string[];
  errors: ErrorRow[];
  /** Which limiter applies, named after the config value it reads. */
  rate: "read" | "write" | "write+account" | "read+account" | "health" | "images" | "none" | "bundler" | "paymaster";
  curl: string;
  /** GET endpoints: the path "Try it" calls. `{shortId}` is filled with the newest card. */
  tryIt?: string;
  /** Shown above the parameters: when the endpoint is switched on by configuration. */
  availability?: string;
}

export interface Group { id: string; title: string; intro: string; endpoints: Endpoint[] }

const ACCOUNT = "0x664bB672e306DC304ADAE5F0d0663844fEB74984";

export const GROUPS: Group[] = [
  {
    id: "cards",
    title: "Cards",
    intro: "Read a card, build its transaction, list cards. These are what a renderer (the card page, the X extension) uses.",
    endpoints: [
      {
        id: "get-call",
        method: "GET",
        path: "/api/calls/{shortId}",
        title: "Card metadata",
        summary: "Everything needed to render a card: title, picture, the current step's action and inputs, every stage, trust and commission.",
        params: [
          { name: "shortId", type: "path", note: "The card id, the last part of its /b/ link." },
          { name: "stage", type: "query, 0–99", note: "Which stage of a chain call to render. Omitted means 0." },
        ],
        response: `{
  "icon": "$BASE/card-icon.png",
  "title": "Wrap, then tip (batch kcsg)",
  "description": "Wrap a little ETH, then send a tip. Both on GIWA Sepolia.",
  "label": "Stage 2/2 — Send",
  "links": {
    "calls": [{
      "href": "$BASE/api/calls/psept68e?stage=1&amount={amount}",
      "label": "Stage 2/2 — Send",
      "parameters": [{ "name": "amount", "label": "Amount (ETH)", "required": true }]
    }]
  },
  "creator": {
    "address": "0x0a1301df431cC9B855620149B865a3aC62d35A75",
    "dojang": { "verified": false, "source": null },
    "signed": false
  },
  "stages": [
    { "index": 0, "total": 2, "blockId": "giwa.weth.wrap", "blockName": "Wrap ETH into WETH",
      "projectName": "GIWA", "projectVerified": true, "chainId": 91342, "label": "Wrap ETH",
      "routed": false, "target": "0x4200000000000000000000000000000000000006",
      "onchain": { "registered": true, "status": "verified", "registrant": "0x3dac…a00d", "specHashMatches": true } },
    { "index": 1, "total": 2, "blockId": "jebi.eth.transfer", "blockName": "Send ETH", "…": "…" }
  ],
  "stage": 1,
  "chainId": 91342,
  "trust": { "dojang": { "verified": false, "source": null }, "blocksVerified": true },
  "commission": { "bps": 100, "router": "0x7E05B723abf92141474b7cF6d54c4447828c6f65" }
}`,
        responseNotes: [
          "links.calls[0].href is what you POST, after replacing each {name} with the URL-encoded input.",
          "creator.dojang is the creator's GIWA Dojang status, checked on chain; it is only reported for cards the creator signed.",
          "stages[].onchain is present when the server reads JebiRegistry; commission only when the current stage goes through JebiRouter.",
        ],
        errors: [
          { status: "400", when: "invalid stage" },
          { status: "404", when: "not found (no card with that id)" },
          { status: "500", when: "this card cannot be shown (its stored definition is broken)" },
        ],
        rate: "read",
        curl: `curl "$BASE/api/calls/psept68e?stage=1"`,
        tryIt: "/api/calls/{shortId}",
      },
      {
        id: "post-call",
        method: "POST",
        path: "/api/calls/{shortId}",
        title: "Unsigned transaction",
        summary: "Builds the transaction for one stage of the card for a given account. Nothing is signed or sent by the server; the wallet does that.",
        params: [
          { name: "shortId", type: "path", note: "The card id." },
          { name: "stage, {inputs}", type: "query", note: "The href from GET with every {name} filled in, e.g. ?stage=1&amount=0.001." },
        ],
        body: [{ name: "account", type: "address", note: "The wallet that will sign. Required." }],
        response: `{
  "transaction": {
    "to": "0x7E05B723abf92141474b7cF6d54c4447828c6f65",
    "data": "0xe6874937000000000000000000000000a189fb3b…0064",
    "value": "1010000000000000",
    "chainId": 91342
  },
  "message": "Sending 0.001 ETH to 0xa189…838b. Includes a 1% JEBI commission: 0.00001 ETH on top of 0.001 ETH (0.00101 ETH total).",
  "commission": { "bps": 100, "router": "0x7E05…6f65", "fee": "10000000000000", "amount": "1000000000000000", "total": "1010000000000000" },
  "review": {
    "summary": "Call JEBI router → JEBI (0x7e05…6f65) sending 0.00101 ETH.",
    "approvals": [],
    "target": "0x7e05b723abf92141474b7cf6d54c4447828c6f65",
    "targetName": "JEBI router → JEBI",
    "value": "0.00101"
  }
}`,
        responseNotes: [
          "value is wei as a decimal string; convert it to hex for eth_sendTransaction.",
          "next: { href } is present when another stage follows; GET it after this transaction confirms.",
          "A stage whose ERC-20 must be approved first lists the spender in review.approvals.",
        ],
        errors: [
          { status: "400", when: "invalid account, invalid stage, or a bad input (\"invalid amount: abc\")" },
          { status: "404", when: "not found" },
          { status: "500", when: "this card cannot be built" },
        ],
        rate: "read",
        curl: `curl -X POST "$BASE/api/calls/ymk0q5t9?stage=1&amount=0.001" \\
  -H 'Content-Type: application/json' \\
  -d '{"account":"${ACCOUNT}"}'`,
      },
      {
        id: "list-cards",
        method: "GET",
        path: "/api/cards",
        title: "List cards",
        summary: "Published cards, newest first, with how many verified runs each has had.",
        params: [
          { name: "q", type: "query", note: "Search in title and description (first 80 characters used)." },
          { name: "creator", type: "query, address", note: "Only this creator's cards." },
          { name: "limit", type: "query, 1–50", note: "Page size. Default 20; larger values are capped at 50." },
          { name: "cursor", type: "query", note: "nextCursor from the previous page." },
        ],
        response: `{
  "items": [{
    "shortId": "hzsymyn8",
    "url": "$BASE/b/hzsymyn8",
    "title": "Lacquer chain call",
    "description": "Two blocks, one card, an uploaded picture.",
    "icon": "$BASE/api/images/ytw66rZRYGaRjwoq",
    "creator": "0x6698eeF92c642a7057935e3A5566a287132D4bB0",
    "template": "chain",
    "stages": [{ "index": 0, "total": 1, "blockId": "jebi.nft.mint", "blockName": "Mint GOURD NFT", "…": "…" }],
    "createdAt": "2026-11-29T15:24:12.036Z",
    "executions": 0
  }],
  "nextCursor": "hzsymyn8"
}`,
        responseNotes: ["executions counts verified runs: one per confirmed transaction credited with points.", "nextCursor is null on the last page."],
        errors: [{ status: "400", when: "invalid limit, invalid creator, invalid cursor" }],
        rate: "read",
        curl: `curl "$BASE/api/cards?limit=1"`,
        tryIt: "/api/cards?limit=2",
      },
    ],
  },
  {
    id: "publishing",
    title: "Publishing",
    intro: "Cards are published by their creator's signature. Publishing costs no gas and needs no account: the EIP-712 PublishCard signature is the authorisation.",
    endpoints: [
      {
        id: "post-blinks",
        method: "POST",
        path: "/api/blinks",
        title: "Publish a card",
        summary: "Stores a card composed from registry blocks, signed by its creator, and returns its link.",
        body: [
          { name: "template", type: "\"chain\"", note: "Only registry cards can be published." },
          { name: "creator", type: "address", note: "The signer. Earns the creator share and points." },
          { name: "title", type: "string ≤ 80", note: "Sent trimmed." },
          { name: "description", type: "string ≤ 280", note: "Sent trimmed." },
          { name: "icon", type: "URL, optional", note: "A preset (/img/cards/<name>.jpg) or an upload (/api/images/<id>) of this site; leave out for the default." },
          { name: "params", type: "object", note: "{ stages: [{ blockId, params?, label? }] }, 1–5 stages; params are the block's creator inputs as strings; label ≤ 40 characters." },
          { name: "issuedAt", type: "integer", note: "Unix seconds when signed; accepted from 15 minutes before to 5 minutes after the server's clock." },
          { name: "signature", type: "hex", note: "The creator's PublishCard signature (see Typed data)." },
        ],
        response: `{
  "shortId": "k3v9x2qa",
  "url": "$BASE/b/k3v9x2qa",
  "points": { "account": "0x664b…4984", "awarded": 0, "onFirstRun": 20 }
}`,
        responseNotes: ["Publishing awards nothing by itself; the creator's bonus is credited on the card's first verified run by someone else."],
        errors: [
          { status: "400", when: "bad creator, unknown field …, \"stage 2: missing recipient (…)\", picture not found, legacy templates" },
          { status: "401", when: "the signature has expired: sign the card again / the signature is not the creator's" },
          { status: "409", when: "this signed card was already published" },
          { status: "413", when: "request body larger than the limit" },
        ],
        rate: "write+account",
        curl: `curl -X POST $BASE/api/blinks -H 'Content-Type: application/json' -d '{
  "template": "chain",
  "creator": "${ACCOUNT}",
  "title": "Mint a GOURD",
  "description": "One free GOURD NFT on GIWA Sepolia.",
  "params": { "stages": [{ "blockId": "jebi.nft.mint" }] },
  "issuedAt": 1796000000,
  "signature": "0x…"
}'`,
      },
      {
        id: "get-sign",
        method: "GET",
        path: "/api/blinks/{shortId}/sign",
        title: "Content of a legacy card",
        summary: "For a card published before signing was required: the exact stored content its creator has to sign.",
        params: [{ name: "shortId", type: "path", note: "A legacy (unsigned) card." }],
        response: `{
  "content": {
    "template": "chain",
    "creator": "0x664bB672e306DC304ADAE5F0d0663844fEB74984",
    "title": "Mint (proof)",
    "description": "contracts v2 proof",
    "params": { "stages": [{ "blockId": "jebi.nft.mint", "params": {} }] }
  }
}`,
        errors: [
          { status: "404", when: "card not found" },
          { status: "409", when: "this card is already signed" },
          { status: "410", when: "this card cannot be signed" },
        ],
        rate: "read",
        curl: `curl $BASE/api/blinks/nz7bk81t/sign`,
      },
      {
        id: "post-sign",
        method: "POST",
        path: "/api/blinks/{shortId}/sign",
        title: "Sign a legacy card",
        summary: "The stored creator signs the card in place, with the same PublishCard signature as publishing. The content cannot change and the link stays the same.",
        body: [
          { name: "issuedAt", type: "integer", note: "Unix seconds, within the same window as publishing." },
          { name: "signature", type: "hex", note: "PublishCard over the content from GET plus issuedAt." },
        ],
        response: `{ "shortId": "nz7bk81t", "signed": true }`,
        errors: [
          { status: "400", when: "issuedAt must be a unix time in seconds / signature must be hex" },
          { status: "401", when: "expired, or not the stored creator's signature" },
          { status: "404", when: "card not found" },
          { status: "409", when: "this card is already signed" },
        ],
        rate: "write",
        curl: `curl -X POST $BASE/api/blinks/nz7bk81t/sign -H 'Content-Type: application/json' \\
  -d '{"issuedAt":1796000000,"signature":"0x…"}'`,
      },
    ],
  },
  {
    id: "registry",
    title: "Registry",
    intro: "The blocks cards are composed from. Proposals for new blocks are not served by this API: they live on JebiRegistry and are read from the contract (propose, openProposals); see the block registry page.",
    endpoints: [
      {
        id: "list-registry",
        method: "GET",
        path: "/api/registry",
        title: "Registry blocks",
        summary: "Every registered block with its inputs, and its JebiRegistry record when the server reads the chain.",
        params: [
          { name: "q", type: "query", note: "Words that must all appear in the id, name, description, category or project." },
          { name: "category", type: "query", note: "transfer, mint, swap, bridge, stake, identity, attest or other." },
          { name: "project", type: "query", note: "Project id, e.g. jebi, giwa, ammora." },
        ],
        response: `{
  "blocks": [{
    "id": "jebi.nft.mint",
    "project": { "id": "jebi", "name": "JEBI", "verified": true },
    "name": "Mint GOURD NFT",
    "description": "Mint one free JEBI GOURD NFT to the executing wallet.",
    "category": "mint",
    "chainId": 91342,
    "target": "0xf91DF55310F03943E5aE8737D0F68Fe137819692",
    "abi": "function mint(address to) returns (uint256)",
    "args": [{ "source": "account", "name": "to" }],
    "routable": true,
    "sponsorable": true,
    "label": "Mint NFT",
    "message": "Minting 1 GOURD",
    "creatorParams": [],
    "userParams": [],
    "onchain": { "registered": true, "status": "verified", "registrant": "0x3dac…a00d", "specHashMatches": true }
  }, "…"],
  "categories": ["transfer", "mint", "swap", "bridge", "stake", "identity", "attest", "other"],
  "onchainRegistry": "0x4668a1dd990041Bc187ac50cb788B0882c3B7f12"
}`,
        responseNotes: ["creatorParams are filled in when composing; userParams are asked of the person running the card."],
        errors: [{ status: "400", when: "unknown category …" }],
        rate: "read",
        curl: `curl "$BASE/api/registry?project=jebi"`,
        tryIt: "/api/registry?project=jebi",
      },
      {
        id: "get-block",
        method: "GET",
        path: "/api/registry/{blockId}",
        title: "One block, as hashed on chain",
        summary: "A block's definition with its canonical JSON and spec hash, so anyone can check it against the JebiRegistry entry.",
        params: [{ name: "blockId", type: "path", note: "e.g. jebi.nft.mint" }],
        response: `{
  "blockId": "0x94a998a1617a3da4a405a6e804345ed94852387259a692a625b4b6693b5a2c58",
  "specHash": "0x9d00679e0a4014dc18af565f5cec751ae02669ec4e0e3d5fb1febaadab0873c3",
  "canonical": "{\\"abi\\":\\"function mint(address to) returns (uint256)\\",\\"args\\":[…],…}",
  "block": { "id": "jebi.nft.mint", "…": "…" }
}`,
        responseNotes: ["specHash = keccak256 of the UTF-8 canonical JSON (sorted keys, no whitespace)."],
        errors: [{ status: "404", when: "unknown block" }],
        rate: "none",
        curl: `curl $BASE/api/registry/jebi.nft.mint`,
        tryIt: "/api/registry/jebi.nft.mint",
      },
    ],
  },
  {
    id: "points",
    title: "Points",
    intro: "MOI points: +10 to the wallet that runs a card, +5 to its creator for each run by someone else, +20 to the creator on the card's first such run. Daily limits apply per wallet and per card.",
    endpoints: [
      {
        id: "get-points",
        method: "GET",
        path: "/api/points",
        title: "A wallet's points",
        summary: "Total MOI points of one wallet and its most recent point events.",
        params: [
          { name: "account", type: "query, address", note: "Required." },
          { name: "limit", type: "query, 1–100", note: "Events to return. Default 20." },
        ],
        response: `{
  "account": "0x664bb672e306dc304adae5f0d0663844feb74984",
  "total": 215,
  "eventCount": 16,
  "events": [
    { "reason": "card_create", "points": 20, "txHash": null, "shortId": "7k0q4qqn", "stage": null, "chainId": null, "createdAt": "2026-11-29T15:05:20.813Z" },
    { "reason": "creator_execute", "points": 5, "txHash": "0x49e9…914e", "shortId": "6dnbhgg3", "stage": 0, "chainId": 91342, "createdAt": "2026-11-29T15:05:10.592Z" }
  ]
}`,
        errors: [{ status: "400", when: "invalid account / invalid limit" }],
        rate: "read",
        curl: `curl "$BASE/api/points?account=${ACCOUNT}&limit=2"`,
        tryIt: `/api/points?account=${ACCOUNT}&limit=2`,
      },
      {
        id: "leaderboard",
        method: "GET",
        path: "/api/points/leaderboard",
        title: "Leaderboard",
        summary: "Wallets ranked by total MOI points.",
        params: [{ name: "limit", type: "query, 1–100", note: "Default 20." }],
        response: `{
  "leaderboard": [
    { "rank": 1, "account": "0x0a1301df431cc9b855620149b865a3ac62d35a75", "points": 335 },
    { "rank": 2, "account": "0x664bb672e306dc304adae5f0d0663844feb74984", "points": 215 }
  ]
}`,
        errors: [{ status: "400", when: "invalid limit" }],
        rate: "read",
        curl: `curl "$BASE/api/points/leaderboard?limit=3"`,
        tryIt: "/api/points/leaderboard?limit=5",
      },
      {
        id: "claim",
        method: "POST",
        path: "/api/points/claim",
        title: "Claim points for a run",
        summary: "Verifies a confirmed transaction of the card on chain and credits the runner and the creator. One transaction credits one card, once.",
        body: [
          { name: "shortId", type: "string", note: "The card that was run." },
          { name: "txHash", type: "hex 32 bytes", note: "The confirmed transaction." },
          { name: "stage", type: "integer, optional", note: "Which stage it ran." },
          { name: "stages", type: "integer[], optional", note: "A batched run (EIP-5792): every stage one transaction ran; each is credited only with its own evidence in the receipt." },
        ],
        response: `{
  "txHash": "0x49e927d36a088706d17266293ad80f3a8cc301c640750f198c3c807bd770914e",
  "alreadyClaimed": true,
  "credited": [
    { "account": "0x0a1301df431cc9b855620149b865a3ac62d35a75", "reason": "execute", "points": 10 },
    { "account": "0x664bb672e306dc304adae5f0d0663844feb74984", "reason": "creator_execute", "points": 5 }
  ]
}`,
        responseNotes: ["A first claim also returns executor, stage, chainId, routed and capped (limits that reduced the credit). A repeat returns alreadyClaimed: true and what was credited."],
        errors: [
          { status: "400", when: "invalid body, invalid shortId, invalid txHash, invalid stage(s); transaction reverted or does not match this card" },
          { status: "404", when: "not found" },
          { status: "409", when: "already credited to another card; receipt not available yet (retry shortly)" },
          { status: "502", when: "the chain could not be read" },
        ],
        rate: "write",
        curl: `curl -X POST $BASE/api/points/claim -H 'Content-Type: application/json' \\
  -d '{"shortId":"6dnbhgg3","txHash":"0x49e927d36a088706d17266293ad80f3a8cc301c640750f198c3c807bd770914e"}'`,
      },
    ],
  },
  {
    id: "gas",
    title: "Sponsored gas",
    intro: "JEBI can pay the gas of some steps (blocks marked sponsorable, such as the GOURD mint) for Dojang-verified wallets, within daily limits. Two routes exist: the JEBI relayer sends a call the user signed, or a wallet uses the ERC-7677 paymaster. Each is switched on by the server's configuration; GET /api/health says which are on.",
    endpoints: [
      {
        id: "eligibility",
        method: "GET",
        path: "/api/sponsor/eligibility",
        title: "Sponsorship eligibility",
        summary: "Whether the relayer would pay the gas for this wallet on this step, and the call it would sign for.",
        availability: "Relayer sponsorship is on when the server has a relayer key. When it is off the answer is { eligible: false, reason: \"sponsorship is not enabled\" }.",
        params: [
          { name: "account", type: "query, address", note: "The wallet." },
          { name: "shortId", type: "query", note: "The card." },
          { name: "stage", type: "query", note: "Default 0." },
          { name: "{inputs}", type: "query", note: "The step's inputs, as for POST /api/calls." },
        ],
        response: `{
  "eligible": true,
  "remaining": 3,
  "call": {
    "target": "0xf91df55310f03943e5ae8737d0f68fe137819692",
    "dataHash": "0x…",
    "salt": "0x…"
  }
}`,
        responseNotes: ["When not eligible: { eligible: false, reason, remaining } with a reason written to be shown, e.g. \"Sponsored gas is for DOJANG-verified wallets.\"", "call.salt is this deployment's EIP-712 domain salt for SponsoredCall."],
        errors: [{ status: "400", when: "invalid stage, invalid params" }, { status: "404", when: "not found" }],
        rate: "read+account",
        curl: `curl "$BASE/api/sponsor/eligibility?account=${ACCOUNT}&shortId=nz7bk81t&stage=0"`,
        tryIt: `/api/sponsor/eligibility?account=${ACCOUNT}&shortId={shortId}&stage=0`,
      },
      {
        id: "sponsor",
        method: "POST",
        path: "/api/sponsor",
        title: "Send a sponsored call",
        summary: "The relayer sends the step for the signer and pays the gas. The server derives the call itself; client calldata is never used.",
        availability: "Off (404) unless the relayer is configured.",
        body: [
          { name: "shortId, stage", type: "string, integer", note: "The step." },
          { name: "account", type: "address", note: "The signer." },
          { name: "nonce", type: "decimal string", note: "Random, single use per account." },
          { name: "deadline", type: "decimal string", note: "Unix seconds, at most one hour ahead." },
          { name: "signature", type: "hex", note: "SponsoredCall (see Typed data)." },
          { name: "params", type: "object, optional", note: "The step's inputs as strings." },
        ],
        response: `{ "txHash": "0x…", "remaining": 2 }`,
        errors: [
          { status: "400", when: "invalid body, unknown field, expired, deadline too far, the call would revert" },
          { status: "401", when: "the signature does not match this account and call" },
          { status: "403", when: "not eligible (limits, Dojang, gas above the sponsored limit)" },
          { status: "404", when: "sponsorship is not enabled / not found" },
          { status: "409", when: "this signed request was already used (nonce reused)" },
          { status: "429", when: "cool-down between two sponsored calls" },
          { status: "502 / 503", when: "the relayer could not send / sponsorship is paused" },
        ],
        rate: "write+account",
        curl: `curl -X POST $BASE/api/sponsor -H 'Content-Type: application/json' -d '{
  "shortId": "nz7bk81t", "stage": 0, "account": "${ACCOUNT}",
  "nonce": "8164425190245937210", "deadline": "1796000600", "signature": "0x…"
}'`,
      },
      {
        id: "paymaster",
        method: "POST",
        path: "/api/paymaster",
        title: "ERC-7677 paymaster",
        summary: "JSON-RPC paymaster service for JEBI's verifying paymaster on EntryPoint v0.8, for wallets that support EIP-5792 paymasterService.",
        availability: "Off (404 { error: \"paymaster is not enabled\" }) unless the paymaster address and signer key are configured.",
        body: [
          { name: "method", type: "string", note: "pm_getPaymasterStubData or pm_getPaymasterData." },
          { name: "params", type: "array", note: "[userOp, entryPoint, chainId, context] with context { card: \"<shortId>\", stage: <n> }." },
        ],
        response: `{
  "jsonrpc": "2.0", "id": 1,
  "result": {
    "paymaster": "0x3bbd9429295340fE252F9ceAD9aAFa4763da144a",
    "paymasterData": "0x…",
    "paymasterVerificationGasLimit": "0x…",
    "paymasterPostOpGasLimit": "0x…"
  }
}`,
        responseNotes: ["The sender must be an EIP-7702 account delegated to Simple7702Account, and callData exactly execute() of a sponsorable block for that card step.", "Refusals are JSON-RPC errors: -32000 \"not sponsored: …\", -32602 invalid params, -32601 unknown method."],
        errors: [{ status: "200", when: "JSON-RPC error object (see above)" }, { status: "404", when: "paymaster is not enabled" }, { status: "429", when: "rate limited (-32005)" }],
        rate: "paymaster",
        curl: `curl -X POST $BASE/api/paymaster -H 'Content-Type: application/json' -d '{
  "jsonrpc": "2.0", "id": 1, "method": "pm_getPaymasterStubData",
  "params": [{ "sender": "0x…", "nonce": "0x0", "callData": "0x…", "…": "…" },
             "0x4337084D9E255Ff0702461CF8895CE9E3b5Ff108", "0x164ce",
             { "card": "nz7bk81t", "stage": 0 }]
}'`,
      },
      {
        id: "bundler",
        method: "POST",
        path: "/api/bundler",
        title: "Private bundler",
        summary: "A restricted JSON-RPC bundler that relays only operations this server's paymaster signed for a card step.",
        availability: "Off (404 { error: \"bundler is not enabled\" }) unless the paymaster and the relayer are both configured and the bundler is not turned off.",
        body: [
          { name: "method", type: "string", note: "eth_chainId, eth_supportedEntryPoints, eth_estimateUserOperationGas, eth_sendUserOperation, eth_getUserOperationReceipt." },
          { name: "params", type: "array", note: "As in ERC-4337." },
        ],
        response: `{ "jsonrpc": "2.0", "id": 1, "result": "0x164ce" }`,
        errors: [{ status: "200", when: "JSON-RPC error object, e.g. -32602 \"this private bundler only relays operations sponsored by the JEBI paymaster\"" }, { status: "404", when: "bundler is not enabled" }, { status: "429", when: "rate limited (-32005)" }],
        rate: "bundler",
        curl: `curl -X POST $BASE/api/bundler -H 'Content-Type: application/json' \\
  -d '{"jsonrpc":"2.0","id":1,"method":"eth_chainId","params":[]}'`,
      },
    ],
  },
  {
    id: "images",
    title: "Images",
    intro: "Card pictures: the five presets always work; creators may upload their own. Uploads are signed by a wallet image session, not by an account.",
    endpoints: [
      {
        id: "images-config",
        method: "GET",
        path: "/api/images/config",
        title: "Upload limits",
        summary: "Whether uploads are on, and how many a wallet has left today (UTC).",
        params: [{ name: "address", type: "query, optional", note: "The wallet whose remaining uploads to count." }],
        response: `{ "uploads": true, "perWallet": 10, "remaining": 10, "globalRemaining": 494 }`,
        errors: [{ status: "503", when: "{ uploads: false, …, error: \"unavailable\" } when the count cannot be read" }],
        rate: "none",
        curl: `curl "$BASE/api/images/config?address=${ACCOUNT}"`,
        tryIt: `/api/images/config?address=${ACCOUNT}`,
      },
      {
        id: "images-upload",
        method: "POST",
        path: "/api/images",
        title: "Upload a picture",
        summary: "Stores a card picture. The body is the raw image bytes; the type is read from the bytes, not from Content-Type.",
        availability: "Same origin only (no CORS). On unless uploads are turned off (404 disabled).",
        body: [
          { name: "(body)", type: "bytes", note: "JPEG, PNG or WebP, at most 400 KB; each side 64–4096 px, aspect ratio at most 4:1; no animation, no embedded markup." },
          { name: "X-Jebi-Image-Session", type: "header", note: "base64url(JSON { message, signature }): the wallet's image session (see Typed data)." },
        ],
        response: `{
  "id": "L-_7El9sgyFAmgHj",
  "url": "$BASE/api/images/L-_7El9sgyFAmgHj",
  "mime": "image/webp", "size": 19614, "width": 1024, "height": 768,
  "perWallet": 10, "remaining": 9
}`,
        responseNotes: ["Errors carry { error, code } with code session, disabled, too_large, invalid, wallet_cap, global_cap or cooldown; 429s also send Retry-After."],
        errors: [
          { status: "401", when: "session: \"Sign the image session with your wallet first.\"" },
          { status: "404", when: "disabled" },
          { status: "413", when: "too_large" },
          { status: "415", when: "invalid (not an accepted image)" },
          { status: "429", when: "wallet_cap, global_cap, cooldown" },
        ],
        rate: "images",
        curl: `curl -X POST $BASE/api/images \\
  -H "X-Jebi-Image-Session: $SESSION" \\
  --data-binary @picture.webp`,
      },
      {
        id: "images-get",
        method: "GET",
        path: "/api/images/{id}",
        title: "Get a picture",
        summary: "The stored picture, cacheable forever, with open CORS. A picture taken down by an operator answers 410 and cards fall back to their call-type photograph.",
        params: [{ name: "id", type: "path", note: "16 characters, from the upload." }],
        response: `HTTP/1.1 200 OK
content-type: image/webp
content-length: 19614
cache-control: public, max-age=31536000, immutable
etag: "L-_7El9sgyFAmgHj"
access-control-allow-origin: *
content-security-policy: default-src 'none'`,
        errors: [{ status: "304", when: "If-None-Match matches" }, { status: "404", when: "Not found." }, { status: "410", when: "This picture was removed." }],
        rate: "none",
        curl: `curl -I $BASE/api/images/L-_7El9sgyFAmgHj`,
      },
    ],
  },
  {
    id: "service",
    title: "Service",
    intro: "For uptime monitors and operators. Taking a picture down (DELETE /api/images/{id}) needs an operator token and is not part of the public API.",
    endpoints: [
      {
        id: "health",
        method: "GET",
        path: "/api/health",
        title: "Health",
        summary: "Which features are on, configuration problems (names only), and coarse bands for the relayer and paymaster balances. Never amounts or secrets.",
        response: `{
  "ok": true,
  "features": { "router": true, "registry": true, "sponsorship": false, "paymaster": false, "bundler": false, "rateLimit": true, "rpcFallback": false },
  "problems": [],
  "database": "ok",
  "relayer": { "balance": "off", "queue": "off", "pending": null, "oldestPendingSeconds": null },
  "paymaster": { "deposit": "off" },
  "sponsorship": "off"
}`,
        responseNotes: ["Bands: ok, low, paused, unknown, off. Cached for 15 seconds."],
        errors: [{ status: "429", when: "too many requests" }],
        rate: "health",
        curl: `curl $BASE/api/health`,
        tryIt: "/api/health",
      },
    ],
  },
];
