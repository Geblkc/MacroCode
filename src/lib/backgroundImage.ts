/**
 * Sohbet arka planı için özel görsel yükleme hattı.
 *
 * Kullanıcının seçtiği görsel tarayıcıda (canvas) küçültülüp sıkıştırılır;
 * ayarlarla birlikte localStorage'a yazılacak kadar küçük bir data URL döner.
 * Ağ yok, yükleme yok — görsel cihazdan dışarı çıkmaz.
 */

/** Küçültme sonrası en uzun kenar (px). */
export const BACKGROUND_IMAGE_MAX_DIM = 1600;
/** Sıkıştırılmış görsel için üst sınır (bayt). */
export const BACKGROUND_IMAGE_MAX_BYTES = 300 * 1024;
/** Ham dosya için kaba güvenlik sınırı (çok büyük dosyalar belleği şişirmesin). */
export const BACKGROUND_IMAGE_MAX_INPUT_BYTES = 20 * 1024 * 1024;
const QUALITIES = [0.84, 0.72, 0.6, 0.48, 0.36];

export type BackgroundImageError = 'type' | 'input-size' | 'decode' | 'too-large' | 'no-canvas';

/** Hata kodunu taşıyan hata (UI i18n anahtarına eşler). */
export class BackgroundImageLoadError extends Error {
  code: BackgroundImageError;
  constructor(code: BackgroundImageError) {
    super(code);
    this.name = 'BackgroundImageLoadError';
    this.code = code;
  }
}

/** En-boy oranını koruyarak `maxDim` içine sığdırır. */
export function fitWithin(
  width: number,
  height: number,
  maxDim: number,
): { width: number; height: number } {
  if (!(width > 0) || !(height > 0)) return { width: 0, height: 0 };
  const scale = Math.min(1, maxDim / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/** base64 data URL'nin yaklaşık bayt boyutu (başlık hariç). */
export function dataUrlBytes(dataUrl: string): number {
  const comma = dataUrl.indexOf(',');
  if (comma < 0) return 0;
  const b64 = dataUrl.slice(comma + 1);
  const padding = b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((b64.length * 3) / 4) - padding);
}

/**
 * Dosyayı okuyup küçültülmüş, sıkıştırılmış bir `data:image/...` URL'sine çevirir.
 * WebP desteklenmiyorsa JPEG'e düşer. Sonuç hâlâ sınırı aşıyorsa `too-large` atar.
 */
export async function readBackgroundImage(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) throw new BackgroundImageLoadError('type');
  if (file.size > BACKGROUND_IMAGE_MAX_INPUT_BYTES) {
    throw new BackgroundImageLoadError('input-size');
  }

  const bitmap = await decodeImage(file);
  try {
    const { width, height } = fitWithin(bitmap.width, bitmap.height, BACKGROUND_IMAGE_MAX_DIM);
    if (width <= 0 || height <= 0) throw new BackgroundImageLoadError('decode');

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new BackgroundImageLoadError('no-canvas');
    ctx.drawImage(bitmap, 0, 0, width, height);

    const preferred: Array<[string, number]> = [
      ['image/webp', QUALITIES[0]],
      ['image/jpeg', QUALITIES[0]],
    ];
    let smallest: string | null = null;
    for (const [mime] of preferred) {
      if (mime === 'image/webp' && !supportsMime(canvas, 'image/webp')) continue;
      for (const q of QUALITIES) {
        const url = canvas.toDataURL(mime, q);
        if (!url.startsWith(`data:${mime}`)) break;
        if (!smallest || dataUrlBytes(url) < dataUrlBytes(smallest)) smallest = url;
        if (dataUrlBytes(url) <= BACKGROUND_IMAGE_MAX_BYTES) return url;
      }
    }
    if (smallest && dataUrlBytes(smallest) <= BACKGROUND_IMAGE_MAX_BYTES) return smallest;
    throw new BackgroundImageLoadError('too-large');
  } finally {
    if ('close' in bitmap && typeof bitmap.close === 'function') bitmap.close();
  }
}

function supportsMime(canvas: HTMLCanvasElement, mime: string): boolean {
  try {
    return canvas.toDataURL(mime).startsWith(`data:${mime}`);
  } catch {
    return false;
  }
}

type DecodedImage = {
  width: number;
  height: number;
  close?: () => void;
};

async function decodeImage(file: File): Promise<CanvasImageSource & DecodedImage> {
  // Önce createImageBitmap (hızlı, EXIF yönünü uygular); yoksa <img> fallback.
  if (typeof createImageBitmap === 'function') {
    try {
      const bmp = await createImageBitmap(file);
      return bmp as unknown as CanvasImageSource & DecodedImage;
    } catch {
      // Fallback'e düş.
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new BackgroundImageLoadError('decode'));
      img.src = url;
    });
    const decoded = img as unknown as CanvasImageSource & DecodedImage;
    return decoded;
  } catch (e) {
    if (e instanceof BackgroundImageLoadError) throw e;
    throw new BackgroundImageLoadError('decode');
  } finally {
    URL.revokeObjectURL(url);
  }
}
