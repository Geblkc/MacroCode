/**
 * Faz F — Alt-agent bağlamı ve sonuç sınırı (saf, senkron).
 *
 * **Sorunlar:**
 * 1. `runSubagent(task, history, …)` koordinatörün **tüm** geçmişini alt-agenta
 *    veriyordu (200 mesaja kadar, tool sonuçlarıyla birlikte). Dar bir keşif
 *    görevi için alt-agent, koordinatörün tüm bağlamını yeniden ödüyordu:
 *    aynı bilgi ikinci kez input token olarak faturalandırılıyor.
 * 2. Bütçe aşılırsa **özetleyici model** çağrılıyordu — yani alt-agent'ı
 *    başlatmak için önce ekstra bir LLM çağrısı (gecikme + maliyet). Oysa
 *    alt-agentın işi zaten özet çıkarmak: geçmişin eskisini atmak yeterli.
 * 3. Dönen özet **sınırsızdı**; uzun bir rapor koordinatörün bağlamını
 *    şişirip compaction'ı tetikleyebiliyordu (bir adım ileri, iki adım geri).
 *
 * **Çözüm:** alt-agent için geçmiş **kırpılır** (özetleyici çağrısı yok),
 * atlanan kısım tek satırlık bir notla bildirilir ve sonuç karakter sınırına
 * çekilir. Tool çifti bütünlüğü `splitAtCompactionPoint` ile korunur.
 */
import type { CustomModel } from '../../types';
import { approxHistoryTokens, windowFor } from './tokens';
import { splitAtCompactionPoint } from './compact';
import type { AgentHistoryItem } from './agent';

/** Alt-agent bağlamı için token bütçesi tavanı. */
export const SUBAGENT_CONTEXT_MAX_TOKENS = 12_000;
/** Alt-agent bağlamı için token bütçesi tabanı (küçük pencerelerde bile işe yarasın). */
export const SUBAGENT_CONTEXT_MIN_TOKENS = 2_000;
/** Alt-agentın koordinatöre döndürebileceği azami karakter. */
export const SUBAGENT_RESULT_MAX_CHARS = 4_000;

/**
 * Alt-agent bağlam bütçesi (token).
 *
 * Koordinatörün compaction limitinden **bağımsız** ve çok daha küçük: alt-agent
 * dar bir soruyu yanıtlar, tüm geçmişi bilmek zorunda değil. Pencereye göre
 * ölçeklenir (pencere × %5), taban/tavanla sınırlanır.
 */
export function subagentContextBudget(model?: string, customs: CustomModel[] = []): number {
  if (!model) return SUBAGENT_CONTEXT_MIN_TOKENS * 2;
  const win = windowFor(model, customs);
  if (win <= 0) return SUBAGENT_CONTEXT_MIN_TOKENS * 2;
  const scaled = Math.floor(win * 0.05);
  return Math.min(SUBAGENT_CONTEXT_MAX_TOKENS, Math.max(SUBAGENT_CONTEXT_MIN_TOKENS, scaled));
}

/** Eski bağlamın atlandığını bildiren tek satırlık not. */
export function omittedContextNote(droppedMessages: number): string {
  return (
    `[SYSTEM] ${droppedMessages} earlier message(s) of the parent conversation were omitted ` +
    'to save context. Base your findings on what you can read yourself.'
  );
}

export interface SubagentContextResult {
  /** Kırpılmış geçmiş (tool çifti bütünlüğü korunur). */
  history: AgentHistoryItem[];
  /** Atılan mesaj sayısı (0 = geçmiş olduğu gibi kaldı). */
  dropped: number;
  /** Kırpılmış geçmişin tahmini token maliyeti. */
  tokens: number;
}

/**
 * Alt-agent için geçmişi kırpar.
 *
 * `budget` = alt-agenta verilecek azami token. Geçmiş bütçeye sığıyorsa
 * **aynı dizi** döner (kimlik eşitliği): gereksiz kopya yok, `compacted`
 * bayrağı da yanlış yere yanmaz.
 */
export function buildSubagentContext(
  history: AgentHistoryItem[],
  budget: number,
): SubagentContextResult {
  const tokens = approxHistoryTokens(history);
  if (history.length === 0 || budget <= 0 || tokens <= budget) {
    return { history, dropped: 0, tokens };
  }
  // Not da token yer: bütçeden düşülür ki toplam aşmasın.
  const noteCost = approxHistoryTokens([{ content: omittedContextNote(999) }]);
  let keepBudget = Math.max(1, budget - noteCost);
  let keep = history;
  let drop: AgentHistoryItem[] = [];
  // `splitAtCompactionPoint` sondan `keepBudget` kadar tutar ama **son mesajı
  // her zaman** korur ve sınırı bir mesaj kadar aşabilir. Bu yüzden sonuç
  // bütçeyi aşarsa kalan kısım üzerinde bir kez daha bölünür (en fazla 3 tur:
  // tek dev mesaj durumunda döngü anlamsız).
  for (let pass = 0; pass < 3; pass++) {
    const split = splitAtCompactionPoint(keep, keepBudget);
    if (split.drop.length === 0) break;
    drop = [...drop, ...split.drop];
    keep = split.keep;
    const total = noteCost + approxHistoryTokens(keep);
    if (total <= budget) break;
    keepBudget = Math.max(1, keepBudget - (total - budget));
  }
  if (drop.length === 0) return { history, dropped: 0, tokens };
  return {
    history: [
      { role: 'system', content: omittedContextNote(drop.length) },
      ...keep,
    ] as AgentHistoryItem[],
    dropped: drop.length,
    tokens: approxHistoryTokens(keep),
  };
}

export interface CappedResult {
  text: string;
  truncated: boolean;
}

/**
 * Alt-agent sonucunu sınırlar (satır sınırında keser).
 *
 * Neden gerekli: sonuç koordinatörün **tool_result** mesajı olarak geçmişe
 * girer; sınırsız bir rapor koordinatörde compaction tetikleyebilir.
 * Kesildiği açıkça yazılır ki model eksik bilgiyle tam sanıp devam etmesin.
 */
export function capSubagentResult(
  text: string,
  maxChars = SUBAGENT_RESULT_MAX_CHARS,
): CappedResult {
  const raw = (text ?? '').trim();
  if (raw.length <= maxChars) return { text: raw, truncated: false };
  const slice = raw.slice(0, Math.max(0, maxChars - 40));
  const nl = slice.lastIndexOf('\n');
  const cut = nl > maxChars * 0.6 ? slice.slice(0, nl) : slice;
  return {
    text: `${cut.trimEnd()}\n…[subagent result truncated at ${maxChars} chars]`,
    truncated: true,
  };
}
