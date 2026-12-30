/**
 * Headless CLI çıkış kodları — sözleşme (docs/HEADLESS.md ile aynı).
 */
export const EXIT_CODES = {
  /** Başarılı final yanıtı. */
  OK: 0,
  /** Model/API/ağ hatası veya araç hatasıyla tamamlanamama. */
  ERROR: 1,
  /** Geçersiz argüman/config. */
  INVALID_ARGS: 2,
  /** `--max-steps` sınırına ulaşılması. */
  MAX_STEPS: 3,
  /** Onay politikası nedeniyle güvenlik dışı araç isteği. */
  APPROVAL_REQUIRED: 4,
  /** Kullanıcı interrupt'ı (SIGINT/SIGTERM). */
  INTERRUPTED: 130,
} as const;

export type ExitCode = (typeof EXIT_CODES)[keyof typeof EXIT_CODES];
