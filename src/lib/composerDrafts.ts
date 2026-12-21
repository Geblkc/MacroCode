/**
 * Oturum bazlı composer taslakları (modül düzeyi).
 *
 * `InputBar` görünüm değişiminde unmount olsa da yarım kalan metin/ekler
 * yaşamaya devam eder. Kayıt **oturum başına** tutulur; oturum kalıcı olarak
 * silindiğinde (`purgeSession`) buradaki kaydın da düşmesi gerekir — aksi
 * hâlde silinen oturumların taslakları süreç ömrü boyunca bellekte birikir.
 */
export interface ComposerDraft {
  value: string;
  pending: string[];
}

const composerDrafts = new Map<string, ComposerDraft>();

export function loadComposerDraft(key: string): ComposerDraft {
  return composerDrafts.get(key) ?? { value: '', pending: [] };
}

export function saveComposerDraft(key: string, draft: ComposerDraft): void {
  if (!draft.value && draft.pending.length === 0) composerDrafts.delete(key);
  else composerDrafts.set(key, draft);
}

/** Oturum kalıcı olarak silindiğinde taslağını da düşür. */
export function clearComposerDraft(key: string): void {
  composerDrafts.delete(key);
}

/** Yalnız test/teşhis için: kayıtlı taslak sayısı. */
export function composerDraftCount(): number {
  return composerDrafts.size;
}
