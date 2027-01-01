/**
 * MacroCode çekirdek motor — ortak tipler.
 * UI'dan bağımsız (React/Zustand import yasak).
 */

import { secureRandomId } from '../randomId';

export type Workspace = {
  /** Mutlak kök dizin (ör: /home/user/proj). Rust tarafında jail için kullanılır. */
  root: string;
  /** İnsan görünen ad (klasör adı). */
  label: string;
};

export type JsonSchema = Record<string, unknown>;

export type ToolName =
  | 'read_file'
  | 'read_files'
  | 'list_dir'
  | 'grep'
  | 'glob'
  | 'lsp_diagnostics'
  | 'lsp_definition'
  | 'lsp_references'
  | 'lsp_hover'
  | 'propose_patch'
  | 'edit_file'
  | 'write_file'
  | 'create_snapshot'
  | 'exec'
  | 'exec_readonly'
  | 'todo'
  | 'plan'
  | 'subagent'
  | 'delegate'
  | 'team_task'
  | 'merge_worker';

export interface ToolDefinition {
  name: ToolName;
  description: string;
  /** JSON-Schema (OpenAI function-calling bazlı). */
  parameters: JsonSchema;
}

export interface ToolCall {
  /** Provider'ın verdiği id; yoksa üretilir. */
  id: string;
  name: ToolName | string;
  args: Record<string, unknown>;
}

export interface AgentMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  /** assistant tool çağrısı yaptıysa. */
  toolCalls?: ToolCall[];
  /** tool sonucuysa hangi çağrıya ait. */
  toolCallId?: string;
}

/**
 * Kullanım sayacı (token maliyeti). `cacheRead`/`cacheWrite` input'un içindedir
 * (Faz 7: prompt cache token takibi).
 */
export interface UsageLike {
  input: number;
  output: number;
  reasoning?: number;
  cacheRead?: number;
  cacheWrite?: number;
}

export type AgentEvent =
  /** Yeni bir provider/model turu başladı; UI "düşünüyor" durumuna geçebilir. */
  | { k: 'turn_start' }
  | { k: 'text'; delta: string }
  | { k: 'reasoning'; delta: string }
  | { k: 'thinking'; blocks: Array<{ thinking: string; signature: string }> }
  | { k: 'tool_call'; call: ToolCall }
  | {
      k: 'tool_stream';
      id: string;
      /** Canlı çıktı kanalı (stdout/stderr). */
      stream: 'stdout' | 'stderr';
      /** Artımlı parça (kümülatif değil). */
      data: string;
    }
  | { k: 'tool_result'; id: string; ok: boolean; output: string }
  | { k: 'tool_preview'; id: string; output: string }
  /** Tek bir API adımının (isteğin) gerçek kullanımı — bağlam göstergesi için. */
  | { k: 'usage'; usage: UsageLike }
  /**
   * Akış **sırasında** gelen ara (kümülatif) kullanım — ör. Anthropic
   * `message_start`'ta girdiyi hemen bildirir. Canlı tok/s sayacını
   * mutabakata çevirir; istatistik/usage kaydı **açmaz** (adım sonu `usage`
   * olayı muhasebenin tek kaynağıdır).
   */
  | { k: 'usage_progress'; usage: UsageLike }
  /** Kullanıcıya terminalde gösterilecek bilgi/uyarı satırı. */
  | { k: 'notice'; text: string }
  | { k: 'done'; usage?: UsageLike };
export type ApprovalMode = 'manual' | 'auto-read' | 'auto-edit';

/**
 * Komut çalıştırma kademesi (global kullanıcı ayarı).
 *
 * `ApprovalMode`'dan (yazma onayı) BAĞIMSIZ bir eksendir: kabuk komutu
 * çalıştırma (`exec` / `exec_readonly`) yetkisini kademelendirir.
 *
 * - `off`             → komut çalıştırma tamamen kapalı (kill-switch).
 * - `readonly`        → yalnızca güvenli inceleme komutları (`_readOnly`), `exec` yok.
 * - `ask`             → varsayılan: allowlist içi onaylı, allowlist dışı onay kartıyla.
 * - `auto-allowlist`  → allowlist içi komutlar onaysız koşar; allowlist dışı yine onaylı.
 * - `full-access`     → **onay sorulmaz**: allowlist içi/dışı ayrımı yapılmaz, her
 *                        komut onaysız koşar. Yalnız sert kilitler (rm kuralları,
 *                        komut-çalıştıran flag'ler, dosya/cwd jail'i) geçerli kalır.
 *
 * Sert kilitler hiçbir kademede gevşemez — `full-access` de onları açamaz.
 */
export type CommandPolicy = 'off' | 'readonly' | 'ask' | 'auto-allowlist' | 'full-access';

/** Politika reddinin makine-okunur kodu (audit + model hata metni). */
export type PolicyDecisionCode = 'command_policy_off' | 'command_policy_readonly';

export interface PolicyDecision {
  allowed: boolean;
  /** false ise kullanıcıya gösterilecek gerekçe. */
  reason?: string;
  /** true ise onay sorulmadan geçilebilir (read gibi). */
  autoApproved?: boolean;
  /**
   * true ise komut izin listesinde değil (allowlist dışı). Bu durumda komut
   * onay kartına düşer; kullanıcı onaylarsa çalıştırılır.
   */
  unlisted?: boolean;
  /**
   * Reddin sınıflandırılmış kodu (varsa). `command_policy_*` → kullanıcının
   * komut kademesi engelledi (onayla da geçilmez; ayar değişmedikçe kesin).
   */
  code?: PolicyDecisionCode;
}

export interface PendingPatch {
  id: string;
  path: string;
  /** Yeni dosya içeriğinin tamamı. */
  content: string;
  /** Önizleme için üretilmiş basit diff. */
  preview: string;
  createdAt: number;
  /**
   * Öneri anındaki dosya içeriğinin hash'i (tazelik kontrolü): apply anında
   * dosya değişmişse yama eski içeriğe dayalı demektir ve uygulanmaz.
   * Eski kayıtlarda olmayabilir — yoksa kontrol atlanır.
   */
  baseHash?: string;
  /**
   * Faz 10 (D2a): yamanın üretildiği workspace kökü.
   * `/root` değişirse yama eski köke aittir; yeni köke uygulanmamalı
   * (eskiden aynı göreli yol yeni workspace'te yanlış dosyayı ezdiyordu).
   */
  root?: string;
}

export function createToolCallId(): string {
  return `call-${secureRandomId()}`;
}
