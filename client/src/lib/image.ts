// Shared by job photos, invoice photos and expense receipts.
const MAX_EDGE = 2000;

/** Decode, downscale and re-encode as JPEG. Re-encoding also drops location data. */
export async function toJpeg(file: File, maxEdge = MAX_EDGE, quality = 0.85): Promise<Blob> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error(`Couldn't read ${file.name}. Try a JPEG or PNG photo.`));
      i.src = url;
    });
    const scale = Math.min(1, maxEdge / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(img.naturalWidth * scale);
    canvas.height = Math.round(img.naturalHeight * scale);
    canvas.getContext("2d")!.drawImage(img, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(b => (b ? resolve(b) : reject(new Error(`Couldn't process ${file.name}.`))), "image/jpeg", quality));
  } finally {
    URL.revokeObjectURL(url);
  }
}


/** Per section, same as the server's MAX_PHOTOS_PER_SECTION. */
export const MAX_PHOTOS_PER_SECTION = 30;

/** A plain reason a photo didn't upload, from a thrown error or the server's reply. */
export function photoUploadError(err: unknown, status?: number, serverMessage?: string): string {
  if (status === 413) return "Photo too large. Take it again with the camera button.";
  if (status === 401) return "You were signed out. Sign in again, then try again.";
  if (status && serverMessage) return serverMessage;
  if (status) return "The server couldn't save it. Try again.";
  const msg = err instanceof Error ? err.message : "";
  if (/^Couldn't (read|process)/.test(msg)) return "Couldn't read this photo type. Use the camera button or pick a JPEG.";
  // fetch throws a TypeError ("Failed to fetch" / "Load failed") when there's no connection.
  if (err instanceof TypeError) return "No connection. Check your signal and try again.";
  return msg || "Upload failed. Try again.";
}
