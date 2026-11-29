/**
 * Browser-side picture preparation for uploads (docs/images.md): decode the file, let the creator
 * position it in the card's 4:3 frame, then downscale and re-encode with a canvas. What leaves the
 * browser is already small (≤ 200 KB target) and carries no EXIF/camera/location data.
 */

/** The upload size: the card's picture area at 2× (the card is at most 500 px wide), 4:3 like the presets. */
export const OUTPUT = { width: 1024, height: 768 } as const;
export const TARGET_BYTES = 200 * 1024;
/** The server's hard limit (lib/images.ts MAX_IMAGE_BYTES). */
export const SERVER_MAX_BYTES = 400 * 1024;
const MAX_INPUT_BYTES = 20 * 1024 * 1024;
const MIN_INPUT_SIDE = 320;
const ACCEPTED = ["image/jpeg", "image/png", "image/webp"];

/** zoom ≥ 1 multiplies the cover scale; x, y in 0..1 place the visible window (0.5 = centred). */
export interface Crop { zoom: number; x: number; y: number }

export interface LoadedPicture {
  url: string;
  width: number;
  height: number;
  image: HTMLImageElement;
  release: () => void;
}

export async function loadPicture(file: File): Promise<{ ok: true; pic: LoadedPicture } | { ok: false; error: string }> {
  if (!ACCEPTED.includes(file.type)) return { ok: false, error: "Use a JPEG, PNG or WebP picture." };
  if (file.size > MAX_INPUT_BYTES) return { ok: false, error: "That file is over 20 MB. Use a smaller picture." };
  const url = URL.createObjectURL(file);
  const image = new Image();
  image.decoding = "async";
  image.src = url;
  try {
    await image.decode();
  } catch {
    URL.revokeObjectURL(url);
    return { ok: false, error: "This file could not be read as a picture." };
  }
  // Browsers apply the EXIF orientation when drawing an <img>, so these are the upright dimensions.
  const width = image.naturalWidth;
  const height = image.naturalHeight;
  if (Math.min(width, height) < MIN_INPUT_SIDE) {
    URL.revokeObjectURL(url);
    return { ok: false, error: `Use a picture at least ${MIN_INPUT_SIDE} pixels on its short side.` };
  }
  return { ok: true, pic: { url, width, height, image, release: () => URL.revokeObjectURL(url) } };
}

/** The source rectangle the crop shows, in picture pixels (pure, for tests). */
export function sourceRect(pic: { width: number; height: number }, crop: Crop, out: { width: number; height: number } = OUTPUT) {
  const frameAspect = out.width / out.height;
  const picAspect = pic.width / pic.height;
  // Cover: the largest frame-shaped window, then shrink it by the zoom.
  let sw = picAspect > frameAspect ? pic.height * frameAspect : pic.width;
  let sh = picAspect > frameAspect ? pic.height : pic.width / frameAspect;
  const zoom = Math.min(3, Math.max(1, crop.zoom));
  sw /= zoom;
  sh /= zoom;
  const sx = (pic.width - sw) * Math.min(1, Math.max(0, crop.x));
  const sy = (pic.height - sh) * Math.min(1, Math.max(0, crop.y));
  return { sx, sy, sw, sh };
}

function toBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}

/** Draws the crop at OUTPUT size and encodes it: WebP first (JPEG where WebP encoding is missing), stepping quality down to fit. */
export async function cropToBlob(pic: LoadedPicture, crop: Crop): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = OUTPUT.width;
  canvas.height = OUTPUT.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no canvas");
  ctx.fillStyle = "#0B0A08";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  const { sx, sy, sw, sh } = sourceRect(pic, crop);
  ctx.drawImage(pic.image, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
  let last: Blob | null = null;
  for (const type of ["image/webp", "image/jpeg"]) {
    for (const q of [0.82, 0.74, 0.66, 0.58, 0.5]) {
      const blob = await toBlob(canvas, type, q);
      // A browser that cannot encode the type silently returns PNG: try the next type.
      if (!blob || blob.type !== type) break;
      last = blob;
      if (blob.size <= TARGET_BYTES) return blob;
    }
  }
  if (last && last.size <= SERVER_MAX_BYTES) return last;
  throw new Error("could not encode");
}
