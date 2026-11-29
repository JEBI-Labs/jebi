/** Wires lib/images.ts to Prisma (the image store) and the site config. Server only. */
import { baseUrl, giwaClient } from './server-config';
import { newImageId, parseImageConfig, type ImageConfig, type UploadDeps } from './images';
import { prismaImageStore } from './image-store';

export { prismaImageStore };

/** Parsed once from the environment: JEBI_IMAGE_UPLOADS, JEBI_IMAGE_DAILY_PER_WALLET, JEBI_IMAGE_DAILY_GLOBAL. */
export const imageConfig: ImageConfig = parseImageConfig(process.env);

/** Origins an image session may name: the configured site and the request's own origin. */
export function sessionOrigins(requestOrigin?: string): string[] {
  const out = new Set<string>();
  try { out.add(new URL(baseUrl).origin); } catch { /* malformed base: only the request origin */ }
  if (requestOrigin) {
    try { out.add(new URL(requestOrigin).origin); } catch { /* ignore */ }
  }
  return [...out];
}

export const imageUrl = (id: string) => `${baseUrl.replace(/\/+$/, '')}/api/images/${id}`;

export function uploadDeps(requestOrigin?: string): UploadDeps {
  return {
    config: imageConfig,
    store: prismaImageStore(),
    session: {
      origins: sessionOrigins(requestOrigin),
      // Contract wallets (ERC-1271) and counterfactual ones (ERC-6492), read from GIWA.
      verifyContract: async ({ address, message, signature }) => {
        const timeout = new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 5000));
        return Promise.race([giwaClient.verifyMessage({ address, message, signature }), timeout]);
      },
    },
    now: () => new Date(),
    newId: newImageId,
    imageUrl,
  };
}
