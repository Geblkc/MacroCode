/**
 * D1 — yarım kalan delegasyon tespiti.
 *
 * Faz 1/2 kararı: koşan worker ve delegasyonlar **yeniden başlatmada
 * kurtarılmaz** (kilit uygulama durumudur, run'lar bellekte yaşar). Kullanıcı
 * bunu bilmediğinde "ajan işi bitmedi ama devam etmiyor" durumunda kalıyordu.
 *
 * Bu modül saf bir **tespit** yapar: oturumun transkriptinde sonuçlanmamış bir
 * `delegate` çağrısı var mı? Varsa boot sırasında dürüst bir bildirim
 * gösterilir ("kesilen delegasyon var; yeniden gönderin"). İdempotent resume
 * (görev tekrarı + sonuç ayrıştırma) bilinçli olarak **yapılmaz**: aynı yazma
 * görevini iki kez koşturmak çakışma riskini geri getirir.
 */
import type { Message } from '../types';

export interface InterruptedDelegation {
  /** `delegate` çağrısının tool id'si. */
  callId: string;
  /** Çağrının yapıldığı ajan (lead) kimliği — şimdilik yalnız `lead`. */
  agentId: string;
  /** Görev özetleri (rapor satırı için kısa). */
  tasks: string[];
  /** Çağrının zaman damgası. */
  ts: number;
}

/** `delegate` çağrısının argümanlarından görev özetlerini çıkarır. */
function taskSummary(args: unknown): string[] {
  if (!args || typeof args !== 'object') return [];
  const raw = (args as { tasks?: unknown }).tasks;
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const agent = String((item as { agent?: unknown }).agent ?? '').trim();
    const task = String((item as { task?: unknown }).task ?? '').trim();
    const line = [agent, task].filter(Boolean).join(': ');
    if (line) out.push(line.slice(0, 80));
  }
  return out;
}

/**
 * Sonuçlanmamış `delegate` çağrılarını bulur.
 *
 * "Sonuçlanmamış" = transkriptte `delegate` çağrısı var ama aynı id ile bir
 * `tool_result` yok. Bir sonraki kullanıcı turu kesin bir sınırdır: yeni
 * kullanıcı mesajından **önceki** sonuçsuz çağrı, uygulamanın kapandığı
 * turda kesilmiş demektir.
 */
export function findInterruptedDelegations(messages: readonly Message[]): InterruptedDelegation[] {
  const calls = new Map<string, InterruptedDelegation>();
  const answered = new Set<string>();
  const dequeued = new Set<string>();

  for (const m of messages) {
    if (m.role === 'user') {
      // Yeni kullanıcı turu: önceki turda cevaplanmayan çağrılar kesilmiştir
      // ve artık "geçmiş" sayılır (kalıcı uyarı üretmesin).
      for (const id of calls.keys()) {
        if (!answered.has(id)) dequeued.add(id);
      }
      continue;
    }
    // Tool sonucu: `system` rolü + `toolCallId` (bkz. types Message).
    if (m.role === 'system') {
      if (m.toolCallId) answered.add(String(m.toolCallId));
      continue;
    }
    for (const tool of m.toolCalls ?? []) {
      if (String(tool.name) !== 'delegate') continue;
      calls.set(String(tool.id), {
        callId: String(tool.id),
        agentId: m.agentId ?? 'lead',
        tasks: taskSummary(tool.args),
        ts: tool.ts ?? m.timestamp ?? 0,
      });
    }
  }

  return [...calls.values()].filter((c) => !answered.has(c.callId) && !dequeued.has(c.callId));
}

/** Bildirim metni için tek satırlık özet (i18n metni çağıranda üretilir). */
export function describeInterrupted(delegation: InterruptedDelegation): string {
  const head = delegation.tasks[0] ?? delegation.callId.slice(0, 8);
  const more = delegation.tasks.length > 1 ? ` (+${delegation.tasks.length - 1})` : '';
  return `${head}${more}`;
}
