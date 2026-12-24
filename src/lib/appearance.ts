/**
 * Görünüm — sohbet arka planı ve hareket tercihleri (React'siz, saf katman).
 *
 * Bu modül hem store normalizasyonunu hem de `<html>` üzerine uygulanan
 * nitelik/CSS değişkenlerini tek yerde tanımlar; `main.tsx` (FOUC önleyici
 * ilk uygulama), `App.tsx` (reaktif güncelleme) ve ayar modalı (canlı
 * önizleme) aynı fonksiyonu kullanır.
 */

/** Sohbet arka planı öncelikleri. `image` = kullanıcı görseli. */
export type ChatBackgroundId =
  | 'none'
  | 'grid'
  | 'dots'
  | 'scanlines'
  | 'gradient'
  | 'aurora'
  | 'neon'
  | 'waves'
  | 'rain'
  | 'spotlight'
  | 'image';

/** Desen/ışıma uygulanan neon renk paleti (token'lara bağlı). */
export type ChatBackgroundColor = 'accent' | 'cyan' | 'violet' | 'magenta' | 'amber';

/** Hareket profili: tam / hafif (süreler kısa, ortam hareketi yok) / kapalı. */
export type MotionLevel = 'full' | 'subtle' | 'off';

/** Mesaj giriş animasyonu stili. */
export type MessageAnimation = 'rise' | 'fade' | 'slide' | 'blur' | 'none';

export interface AppearanceSettings {
  chatBackground: ChatBackgroundId;
  chatBackgroundColor: ChatBackgroundColor;
  /** 0–100 (yüzde) — katman opaklığı. */
  chatBackgroundOpacity: number;
  /** 0–24 px — yalnız görsel modunda bulanıklık. */
  chatBackgroundBlur: number;
  /** Sıkıştırılmış data URL (boş = görsel yok). */
  backgroundImage: string;
  motionLevel: MotionLevel;
  messageAnimation: MessageAnimation;
}

export const CHAT_BACKGROUND_IDS: readonly ChatBackgroundId[] = [
  'none',
  'grid',
  'dots',
  'scanlines',
  'gradient',
  'aurora',
  'neon',
  'waves',
  'rain',
  'spotlight',
  'image',
];

export const CHAT_BACKGROUND_COLORS: readonly ChatBackgroundColor[] = [
  'accent',
  'cyan',
  'violet',
  'magenta',
  'amber',
];

export const MOTION_LEVELS: readonly MotionLevel[] = ['full', 'subtle', 'off'];

export const MESSAGE_ANIMATIONS: readonly MessageAnimation[] = [
  'rise',
  'fade',
  'slide',
  'blur',
  'none',
];

export const DEFAULT_APPEARANCE: AppearanceSettings = {
  // İlk kurulum varsayılanı: düz koyu zemin (siyah ekran, boşta CPU ~0).
  // Desen/gradyan ve hareketli arka planlar kullanıcı tercihi.
  chatBackground: 'none',
  chatBackgroundColor: 'accent',
  chatBackgroundOpacity: 55,
  chatBackgroundBlur: 6,
  backgroundImage: '',
  motionLevel: 'full',
  messageAnimation: 'rise',
};

/** Sıkıştırılmış görselin üst sınırı (data URL karakter uzunluğu ~400KB). */
export const BACKGROUND_IMAGE_MAX_CHARS = 500_000;
const BACKGROUND_IMAGE_RE = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;

function oneOf<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value)
    ? (value as T)
    : fallback;
}

export function clampOpacity(v: number): number {
  if (!Number.isFinite(v)) return DEFAULT_APPEARANCE.chatBackgroundOpacity;
  return Math.min(100, Math.max(0, Math.round(v)));
}

export function clampBlur(v: number): number {
  if (!Number.isFinite(v)) return DEFAULT_APPEARANCE.chatBackgroundBlur;
  return Math.min(24, Math.max(0, Math.round(v)));
}

/** Geçerli, sınır içi bir görsel data URL'si mi? Değilse boş string. */
export function normalizeBackgroundImage(value: unknown): string {
  if (typeof value !== 'string') return '';
  const v = value.trim();
  if (!v || v.length > BACKGROUND_IMAGE_MAX_CHARS) return '';
  return BACKGROUND_IMAGE_RE.test(v) ? v : '';
}

/**
 * Persist edilmiş/bozuk kaydı güvenli görünüm ayarlarına çevirir.
 * Bilinmeyen değerler varsayılana düşer; eksik alanlar tamamlanır.
 */
export function normalizeAppearance(
  raw: Partial<Record<keyof AppearanceSettings, unknown>> | null | undefined,
): AppearanceSettings {
  const r = raw ?? {};
  return {
    chatBackground: oneOf(r.chatBackground, CHAT_BACKGROUND_IDS, DEFAULT_APPEARANCE.chatBackground),
    chatBackgroundColor: oneOf(
      r.chatBackgroundColor,
      CHAT_BACKGROUND_COLORS,
      DEFAULT_APPEARANCE.chatBackgroundColor,
    ),
    chatBackgroundOpacity:
      typeof r.chatBackgroundOpacity === 'number'
        ? clampOpacity(r.chatBackgroundOpacity)
        : DEFAULT_APPEARANCE.chatBackgroundOpacity,
    chatBackgroundBlur:
      typeof r.chatBackgroundBlur === 'number'
        ? clampBlur(r.chatBackgroundBlur)
        : DEFAULT_APPEARANCE.chatBackgroundBlur,
    backgroundImage: normalizeBackgroundImage(r.backgroundImage),
    motionLevel: oneOf(r.motionLevel, MOTION_LEVELS, DEFAULT_APPEARANCE.motionLevel),
    messageAnimation: oneOf(
      r.messageAnimation,
      MESSAGE_ANIMATIONS,
      DEFAULT_APPEARANCE.messageAnimation,
    ),
  };
}

/** Görselin CSS `url(...)` değeri (geçersizse `none`). */
export function cssBackgroundImage(dataUrl: string): string {
  const ok = normalizeBackgroundImage(dataUrl);
  return ok ? `url("${ok}")` : 'none';
}

/** `<html>` üzerine yazılacak `data-*` nitelikleri. */
export function appearanceAttrs(a: AppearanceSettings): Record<string, string> {
  return {
    'data-motion': a.motionLevel,
    'data-msg-anim': a.messageAnimation,
    'data-chat-bg': a.chatBackground,
    'data-chat-bg-color': a.chatBackgroundColor,
  };
}

/** `<html>` üzerine yazılacak CSS değişkenleri (sayısal değerler birimsiz). */
export function appearanceVars(a: AppearanceSettings): Record<string, string> {
  return {
    '--chat-bg-opacity': String(clampOpacity(a.chatBackgroundOpacity) / 100),
    '--chat-bg-blur': `${clampBlur(a.chatBackgroundBlur)}px`,
    '--chat-bg-image': cssBackgroundImage(a.backgroundImage),
  };
}

/** Uygulama köküne (document.documentElement) görünüm tercihlerini yazar. */
export interface AppearanceTarget {
  setAttribute(name: string, value: string): void;
  style: { setProperty(name: string, value: string): void };
}

export function applyAppearance(root: AppearanceTarget, a: AppearanceSettings): void {
  for (const [k, v] of Object.entries(appearanceAttrs(a))) root.setAttribute(k, v);
  for (const [k, v] of Object.entries(appearanceVars(a))) root.style.setProperty(k, v);
}

/** Store/ayar taslağından yalnız görünüm alanlarını seçer. */
export function pickAppearance(
  src: Partial<Record<keyof AppearanceSettings, unknown>>,
): AppearanceSettings {
  return normalizeAppearance(src);
}
