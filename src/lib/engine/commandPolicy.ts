/**
 * Komut çalıştırma kademesi (global kullanıcı ayarı) — **saf** modül.
 *
 * `ApprovalMode` (yazma onayı: manual / auto-read / auto-edit) ile
 * `CommandPolicy` (komut yetkisi) iki AYRI eksendir:
 *   - ApprovalMode: dosya yazma izni.
 *   - CommandPolicy: kabuk komutu çalıştırma izni.
 * Birleşimde **en kısıtlayıcı** olan kazanır; kademe yalnızca daraltır.
 *
 * Kademeler (dar olandan genişe):
 *   off             → komut çalıştırma tamamen kapalı (kill-switch)
 *   readonly        → yalnızca güvenli inceleme komutları (`_readOnly` tablosu)
 *   ask             → varsayılan: allowlist içi onaylı, allowlist dışı onay kartıyla
 *   auto-allowlist  → allowlist içi komutlar onaysız; allowlist dışı yine onaylı
 *   full-access     → onay sorulmaz: allowlist ayrımı yapılmaz, her komut koşar;
 *                     dosya yazmaları da (auto-read dışında) onaysız uygulanır
 *
 * DEĞİŞMEZ: Sert kilitler (rm kuralları, komut-çalıştıran flag'ler, dosya/cwd
 * jail'i) hiçbir kademede gevşemez — bu modül onlara hiç dokunmaz, karar
 * `policy.ts` içinde onlardan SONRA verilir. `full-access` de bu kilitleri
 * AÇAMAZ; yalnızca allowlist/onay kapısını kaldırır.
 */
import { t } from '../i18n/core';
import type { CommandPolicy, PolicyDecision, PolicyDecisionCode } from './types';

/** Geçerli kademeler — UI, komut ve persist doğrulaması buradan okur (tek kaynak). */
export const COMMAND_POLICIES: readonly CommandPolicy[] = [
  'off',
  'readonly',
  'ask',
  'auto-allowlist',
  'full-access',
];

/**
 * Varsayılan kademe: `ask` = bugünkü davranış (allowlist içi onaylı, dışı onay
 * kartına düşer). Eski kayıtlarda alan yoksa bu değer kullanılır → migrasyon
 * davranış değişikliği üretmez.
 */
export const DEFAULT_COMMAND_POLICY: CommandPolicy = 'ask';

/** Kademesi olan araçlar (kabuk komutu çalıştıran tek ikili). */
export const COMMAND_TOOL_NAMES: readonly string[] = ['exec', 'exec_readonly'];

export function isValidCommandPolicy(value: unknown): value is CommandPolicy {
  return typeof value === 'string' && (COMMAND_POLICIES as readonly string[]).includes(value);
}

/**
 * Kalıcı kayıttan gelen değeri normalize eder.
 *
 * Bozuk/eski kayıt (`'ASK'`, `' kapalı '`, bilinmeyen) → `fallback`.
 * **Bilinmeyen değer güvenli tarafa düşer** (varsayılan `ask`) — kademe
 * yetkiyi daraltan bir eksen olduğu için bilinmeyen değeri `off`'a çevirmek
 * kullanıcıyı sessizce kilitleyebilirdi.
 */
export function normalizeCommandPolicy(
  value: unknown,
  fallback: CommandPolicy = DEFAULT_COMMAND_POLICY,
): CommandPolicy {
  if (isValidCommandPolicy(value)) return value;
  if (typeof value === 'string') {
    const lowered = value.trim().toLowerCase();
    if (isValidCommandPolicy(lowered)) return lowered;
  }
  return fallback;
}

/** Araç bir kabuk komutu aracı mı? (`exec` / `exec_readonly`) */
export function isCommandTool(name: unknown): boolean {
  return typeof name === 'string' && COMMAND_TOOL_NAMES.includes(name);
}

/**
 * Kademe bu aracı **tamamen** kapatıyor mu?
 *
 * `off`  → her iki komut aracı da kapalı.
 * `readonly` → `exec` kapalı, `exec_readonly` açık (yalnız güvenli inceleme).
 *
 * Worker/alt-ajan/ACP gibi "araç hiç sunulmasın mı" kararları bu yardımcıyı
 * kullanır; komut bazlı ince karar `commandPolicyGate` içindedir.
 */
export function commandPolicyBlocksTool(policy: CommandPolicy, toolName: unknown): boolean {
  if (!isCommandTool(toolName)) return false;
  if (policy === 'off') return true;
  if (policy === 'readonly') return toolName === 'exec';
  return false;
}

/** Kademe kapısına giren bağlam (çağıran `policy.ts` hesaplar). */
export interface CommandGateInput {
  /** Allowlist (yerleşik + kullanıcı) komutu kabul ediyor mu? */
  listed: boolean;
  /**
   * Güvenli inceleme komutu mu? (`_readOnly` tablosu eşleşmesi — yalnız
   * `exec_readonly` için anlamlıdır.)
   */
  safeInspect: boolean;
}

/** Kademe kapısının sonucu. */
export type CommandGateResult =
  | {
      allow: true;
      /** Onay kartına düşmeden geçilebilir mi? */
      autoApproved: boolean;
      /** Allowlist dışı (onay kartında "izin listesinde değil" uyarısı). */
      unlisted: boolean;
    }
  | {
      allow: false;
      code: PolicyDecisionCode;
      reason: string;
    };

/**
 * Kademe → araç kararı (tek kaynak, saf).
 *
 * `policy.ts` `decideTool` bu fonksiyonu `exec` / `exec_readonly` dallarının
 * **son adımında** çağırır: sert kilitler (rm, komut-çalıştıran flag'ler,
 * dosya/cwd jail'i) buraya gelmeden elenmiştir, dolayısıyla kademe onları
 * asla açamaz.
 */
export function commandPolicyGate(
  policy: CommandPolicy,
  toolName: string,
  input: CommandGateInput,
): CommandGateResult {
  if (!isCommandTool(toolName)) {
    // Komut aracı olmayan çağrılar kademeden etkilenmez (savunma: çağıran
    // yanlış dala girmişse yetkiyi GENİŞLETMEK yerine serbest bırakma kararını
    // üst katmana bırakır).
    return { allow: true, autoApproved: false, unlisted: false };
  }

  if (policy === 'off') {
    return {
      allow: false,
      code: 'command_policy_off',
      reason: t('policy.commandPolicyOff'),
    };
  }

  if (policy === 'readonly') {
    if (toolName === 'exec') {
      return {
        allow: false,
        code: 'command_policy_readonly',
        reason: t('policy.commandPolicyReadonly'),
      };
    }
    // `exec_readonly`: yalnız güvenli inceleme komutları; yan etkili allowlist
    // komutları (npm test, git add…) bu kademede onayla da çalışmaz.
    if (input.safeInspect) return { allow: true, autoApproved: true, unlisted: false };
    return {
      allow: false,
      code: 'command_policy_readonly',
      reason: t('policy.commandPolicyReadonly'),
    };
  }

  if (policy === 'full-access') {
    // **Tümüne izin ver**: onay sorulmaz, allowlist ayrımı yapılmaz — allowlist
    // içi/dışı her komut onaysız koşar. `unlisted` işaretlenmez (allowlist
    // dışında olmak artık bir uyarı değil, normal durum).
    //
    // Her iki komut aracı için de geçerlidir: kullanıcı bu kademeyi açıkça
    // seçtiyse plan/ask modlarındaki `exec_readonly` de onay sormaz.
    //
    // DEĞİŞMEZ: sert kilitler (rm kuralları, komut-çalıştıran flag'ler,
    // dosya/cwd jail'i) `policy.ts` içinde bu kapıdan ÖNCE elenir — bu kademe
    // onları AÇAMAZ. Kaldırdığı tek şey allowlist + onay kartı kapısıdır.
    return { allow: true, autoApproved: true, unlisted: false };
  }

  if (toolName === 'exec_readonly') {
    // `exec_readonly` iki geniş kademede de aynı: güvenli inceleme onaysız,
    // yan etkili allowlist komutu onaylı (kullanıcı onayıyla).
    return { allow: true, autoApproved: input.safeInspect, unlisted: false };
  }

  // `exec`
  if (policy === 'auto-allowlist') {
    // Allowlist içi komut onaysız koşar; allowlist dışı yine onay kartına düşer
    // (kullanıcı o komutu bilinçli olarak allowlist'e eklemedikçe).
    return { allow: true, autoApproved: input.listed, unlisted: !input.listed };
  }

  // `ask` (varsayılan): exec hiçbir zaman otomatik onaylanmaz (O6 kararı).
  return { allow: true, autoApproved: false, unlisted: !input.listed };
}

/** Kademe reddini `PolicyDecision`'a çevirir (çağıran için kolaylık). */
export function commandPolicyDenial(
  result: Extract<CommandGateResult, { allow: false }>,
): PolicyDecision {
  return { allowed: false, reason: result.reason, code: result.code };
}

/**
 * Kademe genişlik sırası (0 = en dar). Kullanıcıya "bu bir GEVŞETME" uyarısı
 * gösterilip gösterilmeyeceğini belirlemek için kullanılır (`COMMAND_POLICIES`
 * zaten dar→geniş sıralıdır, bu sabit ondan türer).
 */
export function commandPolicyRank(policy: CommandPolicy): number {
  return COMMAND_POLICIES.indexOf(normalizeCommandPolicy(policy));
}

/**
 * `to`, `from`'a göre **gevşetiyor** mu? (yetki genişliyor)
 *
 * UI gevşetmede onay ister: `off → ask` sessizce olmaz. Daraltma (ask → off)
 * onay sormaz — kısıtlamak her zaman güvenli taraftır.
 */
export function isCommandPolicyLoosening(from: CommandPolicy, to: CommandPolicy): boolean {
  return commandPolicyRank(to) > commandPolicyRank(from);
}

/** Kademe rozetinin kısa ipucu/açıklaması için i18n anahtarı. */
export function commandPolicyDescKey(
  policy: CommandPolicy,
):
  | 'policy.commandPolicyDesc.off'
  | 'policy.commandPolicyDesc.readonly'
  | 'policy.commandPolicyDesc.ask'
  | 'policy.commandPolicyDesc.auto'
  | 'policy.commandPolicyDesc.full' {
  switch (policy) {
    case 'off':
      return 'policy.commandPolicyDesc.off';
    case 'readonly':
      return 'policy.commandPolicyDesc.readonly';
    case 'auto-allowlist':
      return 'policy.commandPolicyDesc.auto';
    case 'full-access':
      return 'policy.commandPolicyDesc.full';
    case 'ask':
    default:
      return 'policy.commandPolicyDesc.ask';
  }
}

/**
 * Onay kartı bu çağrı için kilitli mi? Kilitliyse gerekçe metni döner.
 *
 * Kart yalnız `commandPolicyBlocksTool` aracı **tamamen** kapattığında
 * kilitlenir: `off` → `exec` + `exec_readonly`, `readonly` → `exec`.
 * (`readonly` kademesinde `exec_readonly`'nin yan etkili allowlist komutu
 * onay kartına hiç düşmez — zaten reddedilir; güvenli inceleme de onaysızdır.)
 *
 * Run döngüsü aynı kararı `decideTool` ile verir; kart kullanıcıya bunu
 * **önceden** gösterir: "onayladım ama çalışmadı" durumu oluşmaz.
 */
export function commandPolicyLockReason(policy: CommandPolicy, callName: unknown): string | null {
  if (!commandPolicyBlocksTool(policy, callName)) return null;
  if (policy === 'off') return t('policy.commandPolicyOff');
  return t('policy.commandPolicyReadonly');
}

/**
 * `/permissions` argümanının yorumu — saf fonksiyon (App/store bağımlılığı yok).
 *
 * - argümansız → `{ kind: 'show' }` (mevcut kademeyi yaz)
 * - `off|readonly|ask|auto|auto-allowlist|full|full-access|all|yolo` → `{ kind: 'set', policy }`
 * - bilinmeyen → `{ kind: 'invalid' }`
 *
 * `normalizeCommandPolicy` bilinmeyen değeri güvenli varsayılana (`ask`)
 * çevirdiği için burada **açık** eşleme kullanılır: kullanıcı yazım hatası
 * yaptığında sessizce kademe değişmez, hata görür.
 */
export function parseCommandPolicyArg(
  arg: string,
): { kind: 'show' } | { kind: 'set'; policy: CommandPolicy } | { kind: 'invalid' } {
  const value = arg.trim().toLowerCase();
  if (!value) return { kind: 'show' };
  // `full` / `all` / `yolo` → **tümüne izin ver** (onay sorulmaz).
  if (value === 'full' || value === 'full-access' || value === 'all' || value === 'yolo') {
    return { kind: 'set', policy: 'full-access' };
  }
  if (value === 'auto' || value === 'auto-allowlist') {
    return { kind: 'set', policy: 'auto-allowlist' };
  }
  if (value === 'read-only' || value === 'readonly') {
    return { kind: 'set', policy: 'readonly' };
  }
  if (value === 'off' || value === 'none' || value === 'disabled') {
    return { kind: 'set', policy: 'off' };
  }
  if (value === 'ask' || value === 'default') return { kind: 'set', policy: 'ask' };
  return { kind: 'invalid' };
}

/** Kademe etiketi için i18n anahtarı (UI/komut aynı anahtarı kullanır). */
export function commandPolicyLabelKey(
  policy: CommandPolicy,
):
  | 'policy.commandPolicy.off'
  | 'policy.commandPolicy.readonly'
  | 'policy.commandPolicy.ask'
  | 'policy.commandPolicy.auto'
  | 'policy.commandPolicy.full' {
  switch (policy) {
    case 'off':
      return 'policy.commandPolicy.off';
    case 'readonly':
      return 'policy.commandPolicy.readonly';
    case 'auto-allowlist':
      return 'policy.commandPolicy.auto';
    case 'full-access':
      return 'policy.commandPolicy.full';
    case 'ask':
    default:
      return 'policy.commandPolicy.ask';
  }
}
