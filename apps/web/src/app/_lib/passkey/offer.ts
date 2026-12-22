/** What the server tells the card page about passkeys. No code, so the page bundle stays small. */
export interface PasskeyOfferInfo {
  /** The site host passkeys belong to. */
  rpId: string;
  /** A passkey account can run this card (one free, sponsorable block). */
  runnable: boolean;
}
