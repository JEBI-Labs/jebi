/** What the landing needs to know about a registry block (serialised from the seed on the server). */
export interface LandingBlock {
  id: string;
  name: string;
  /** The block's action label, e.g. "Mint NFT". */
  label: string;
  description: string;
  category: string;
  chainId: number;
  /** Goes through JebiRouter (carries the commission) on this server. */
  routed: boolean;
  project: { id: string; name: string; verified: boolean };
}
