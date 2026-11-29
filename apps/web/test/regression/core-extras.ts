/** Re-exports from @jebi/core plus a tiny helper, so fixtures stay one import. */
export * from '@jebi/core';
export const numberToHexSafe = (n: bigint) => `0x${n.toString(16)}` as `0x${string}`;
