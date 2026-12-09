/**
 * A photo taken on the shop floor, made small enough to keep.
 *
 * The camera writes several megabytes; the study, its offline copy and the printed sheet need a
 * thumbnail. Everything is downscaled on the phone before it is stored, so a study with twenty
 * steps stays a study and not a photo album.
 */
export const PHOTO_MAX_PX = 900;
export const PHOTO_QUALITY = 0.65;

export async function downscalePhoto(file: File, maxPx = PHOTO_MAX_PX, quality = PHOTO_QUALITY): Promise<string> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('photo_unreadable'));
    reader.readAsDataURL(file);
  });

  const image = await new Promise<HTMLImageElement>((resolve, reject) => {
    const element = new Image();
    element.onload = () => resolve(element);
    element.onerror = () => reject(new Error('photo_unreadable'));
    element.src = dataUrl;
  });

  const scale = Math.min(1, maxPx / Math.max(image.width, image.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(image.width * scale));
  canvas.height = Math.max(1, Math.round(image.height * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) return dataUrl;
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', quality);
}
