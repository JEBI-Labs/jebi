// 'flow' chains several of the other kinds into one card — see CallPostResponse.next.
// 'chain' is a card composed from registry blocks: 1–5 stages of { blockId, params, label? }.
export type TemplateKind = 'transfer' | 'mint' | 'stamp' | 'name' | 'flow' | 'chain';

/** One stage of a 'chain' card as stored in `params.stages`. */
export interface ChainStage {
  blockId: string;
  /** Creator-filled params for the block (see blockCreatorParams). */
  params: Record<string, string>;
  /** Optional button label override. */
  label?: string;
}

/** Stored `params` of a 'chain' card. */
export interface ChainCardParams { stages: ChainStage[] }

export const CHAIN_MIN_STAGES = 1;
export const CHAIN_MAX_STAGES = 5;

/** Per-stage summary exposed on card metadata and card listings. */
export interface StageSummary {
  index: number;
  total: number;
  /** Registry block id; null for a legacy stage whose contract is not a registry block. */
  blockId: string | null;
  blockName: string;
  /** The block's category ('bridge', 'swap', …); absent for a legacy stage. A bridge stage can be skipped. */
  category?: string;
  projectName: string;
  projectVerified: boolean;
  chainId: number;
  label: string;
  /** True when this stage's tx goes through JebiRouter. */
  routed: boolean;
  /**
   * The runner picks the target and only some picks go through JebiRouter (and carry its
   * commission and router approval); `routed` is then false. Absent otherwise.
   */
  routedOnSome?: boolean;
  /** The contract the stage's call reaches (lowercase; the router forwards to it when routed). */
  target?: `0x${string}`;
  /**
   * ERC-20 spenders the user approves for this stage: the JebiRouter when token-routed, otherwise
   * the block's own approval spender(s). Absent when the stage needs no approval.
   */
  spenders?: `0x${string}`[];
  /** JEBI_REGISTRY only: the block's JebiRegistry record (absent when the flag is unset). */
  onchain?: import('./onchain').OnchainBlockInfo;
  /** JEBI_RELAYER_KEY only: the JEBI relayer can pay this step's gas (ask /api/sponsor/eligibility). */
  sponsorable?: boolean;
  /**
   * What the user's wallet will be asked to approve on this step, named: the token, and the
   * spender ("JEBI router" when token-routed, else the block's project). Absent = no approval.
   */
  approve?: Array<{ token: `0x${string}`; symbol: string; spender: `0x${string}`; spenderName: string }>;
}

export interface CallParameter {
  name: string;              // query param name, e.g. "amount"
  label: string;             // input placeholder, e.g. "Amount (ETH)"
  required?: boolean;
  // ---- text inputs only; additive, older servers send none of these ----
  /** Regex source the whole (trimmed) value must match, e.g. "[a-z0-9-]{3,32}". */
  pattern?: string;
  /** Length bounds of the (trimmed) value, in UTF-16 code units as the server counts them. */
  minLength?: number;
  maxLength?: number;
  /** The most UTF-8 bytes the (trimmed) value may take (a contract's `bytes(s).length` bound). */
  maxBytes?: number;
  /** The rule in plain words, e.g. "Use lowercase letters, numbers and hyphens, 3–32 characters." */
  hint?: string;
  /**
   * A closed list: the card shows a picker (first option preselected) instead of a text field.
   * Additive; older clients ignore it and the server still refuses anything else.
   */
  options?: { value: string; label: string }[];
}

export interface LinkedCall {
  href: string;              // POST path with {param} placeholders
  label: string;             // button text
  parameters?: CallParameter[];
}

export interface DojangStatus {
  verified: boolean;
  source: 'upbit' | 'giwa' | 'demo' | null;   // null when unverified or query failed
}

export interface CallGetResponse {
  icon: string;              // absolute image URL
  title: string;
  description: string;
  label: string;             // primary button label
  links: { calls: LinkedCall[] };
  creator: {
    address: `0x${string}`; dojang: DojangStatus;
    /** True when the creator signed the card at creation (web audit C-2); false for legacy cards. */
    signed?: boolean;
    /**
     * JEBI Partner: a creator JEBI vetted itself (the server's JEBI_VERIFIED_CREATORS), separate from
     * DOJANG. Absent = not a partner. Shown as its own badge; it is not a DOJANG verification.
     */
    partner?: boolean;
  };

  // ---- additive fields (calls registry); older renderers ignore them ----
  /** Every stage of the card, in order. A single-call card has one entry. */
  stages?: StageSummary[];
  /** Index of the stage this response renders. */
  stage?: number;
  /** Chain the current stage's transaction runs on (91342 unless a block says otherwise). */
  chainId?: number;
  /** Trust summary: creator DOJANG plus whether every stage's project is verified. */
  trust?: { dojang: DojangStatus; blocksVerified: boolean };
  /** Present when the current stage is routed through JebiRouter. */
  commission?: {
    bps: number; router: `0x${string}`;
    /** Token-routed stage (JebiRouter routeToken): the ERC-20 the commission is taken in. */
    token?: `0x${string}`; symbol?: string;
    /**
     * True when the runner types the amount and the commission is included in it (the typed
     * figure is the total spent). False for a fixed or creator-set price, which the target must
     * receive in full: the commission is then charged on top. Absent from older servers.
     */
    inclusive?: boolean;
  };
  /**
   * Instead of `commission`, when the runner picks the target on this stage and only some picks
   * are routed: the commission applies to those picks only (the POST review says which applies).
   */
  commissionOnSome?: {
    bps: number; router: `0x${string}`; token?: `0x${string}`; symbol?: string; inclusive?: boolean;
  };
}

export interface TxPayload {
  to: `0x${string}`;
  data: `0x${string}`;       // "0x" for plain ETH transfer
  value: string;             // wei as decimal string (JSON-safe)
  chainId: number;           // 91342 (GIWA Sepolia) unless a block targets another chain
}

export interface CallPostResponse {
  transaction: TxPayload;
  message?: string;
  /** Chaining: GET this href after the tx confirms to load the next stage of the flow. */
  next?: { href: string };
  /** ERC-20 approvals to send (in order, each confirmed) before `transaction`. Usually absent. */
  approvals?: TxPayload[];
  /** Present when `transaction` goes through JebiRouter. Amounts in wei, decimal strings. */
  commission?: {
    bps: number; router: `0x${string}`; fee: string; amount: string; total: string;
    /** Token-routed stage (routeToken): amounts are raw units of this ERC-20, `fee` is the most
     * charged (on what the target spends; the rest is refunded). Absent = wei. */
    token?: `0x${string}`; symbol?: string; decimals?: number;
    /**
     * True when the commission came out of the runner's typed amount: `total` (what is sent or
     * approved) is at most the typed figure and `amount` is what the target gets. False: `amount`
     * is a fixed price and `fee` is on top of it.
     */
    inclusive?: boolean;
  };
  /**
   * What the wallet is about to be asked for, in plain words, BEFORE it opens: every approval with
   * its token, exact amount and named spender, the contract called and the ETH sent.
   */
  review?: {
    summary: string;
    approvals: Array<{ token: `0x${string}`; symbol: string; amount: string; spender: `0x${string}`; spenderName: string }>;
    target: `0x${string}`;
    targetName: string;
    /** ETH sent with the call, formatted (e.g. "0.0101"). */
    value: string;
    /**
     * The minimum the call guarantees, quoted from the target when the tx was built (a block arg of
     * source 'quoted'). Raw units as decimal strings. The summary already leads with it in words.
     */
    receive?: Array<{ token: `0x${string}`; symbol: string; decimals: number; minimum: string; expected: string; slippageBps: number }>;
  };
}

export interface CallPostBody { account: `0x${string}` }
