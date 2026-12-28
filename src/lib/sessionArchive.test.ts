import { describe, expect, it } from 'vitest';
import type { Session } from '../types';
import {
  applyStubMeta,
  archiveMetaOf,
  isSessionStub,
  makeSessionStub,
  normalizeSessionPreview,
  previewFromMessages,
  sessionMessageCountOf,
  sessionPreviewOf,
  stubFromArchiveMeta,
} from './sessionArchive';

function fullSession(over: Partial<Session> = {}): Session {
  return {
    id: 's1',
    name: 'Sohbet',
    createdAt: 10,
    updatedAt: 20,
    messages: [
      { id: 'm1', role: 'user', content: '  ilk   mesaj\n  devam  ', timestamp: 1 },
      { id: 'm2', role: 'assistant', content: 'yanıt', timestamp: 2 },
    ],
    provider: 'openai',
    model: 'gpt-x',
    systemPrompt: 'sys',
    agentMode: 'plan',
    workspace: '/p/a',
    team: { profiles: [] },
    teamTasks: [],
    compaction: { at: 1, items: [] },
    ...over,
  };
}

describe('sessionArchive — hafif stub yardımcıları', () => {
  it('önizleme tek satıra indirgenir ve 100 karakterde kesilir', () => {
    expect(normalizeSessionPreview('  a\n b\tc  ')).toBe('a b c');
    expect(normalizeSessionPreview('x'.repeat(150))).toHaveLength(100);
    expect(previewFromMessages([])).toBe('');
    expect(previewFromMessages([{ id: 'a', role: 'assistant', content: 'x', timestamp: 1 }])).toBe(
      '',
    );
  });

  it('makeSessionStub gövdeyi düşürür, metadata + sayı + önizleme korur', () => {
    const full = fullSession({ deletedAt: 99 });
    const stub = makeSessionStub(full);
    expect(stub).not.toBe(full);
    expect(isSessionStub(stub)).toBe(true);
    expect(stub.bodyUnloaded).toBe(true);
    expect(stub.messages).toEqual([]);
    expect(stub.messageCount).toBe(2);
    expect(stub.preview).toBe('ilk mesaj devam');
    expect(stub.name).toBe('Sohbet');
    expect(stub.workspace).toBe('/p/a');
    expect(stub.provider).toBe('openai');
    expect(stub.model).toBe('gpt-x');
    expect(stub.agentMode).toBe('plan');
    expect(stub.deletedAt).toBe(99);
    expect(stub.createdAt).toBe(10);
    expect(stub.updatedAt).toBe(20);
    // Gövdeye özgü büyük alanlar stub'a taşınmaz.
    expect(stub.team).toBeUndefined();
    expect(stub.teamTasks).toBeUndefined();
    expect(stub.compaction).toBeUndefined();
    // Zaten stub ise aynı referans.
    expect(makeSessionStub(stub)).toBe(stub);
  });

  it('stub üzerinden sayı/önizleme/arşiv meta okunabilir; tam oturumda hesaplanır', () => {
    const stub = makeSessionStub(fullSession());
    expect(sessionMessageCountOf(stub)).toBe(2);
    expect(sessionPreviewOf(stub)).toBe('ilk mesaj devam');
    const meta = archiveMetaOf(stub);
    expect(meta).toMatchObject({
      id: 's1',
      name: 'Sohbet',
      workspace: '/p/a',
      provider: 'openai',
      model: 'gpt-x',
      agentMode: 'plan',
      messageCount: 2,
      preview: 'ilk mesaj devam',
    });

    const full = fullSession();
    expect(sessionMessageCountOf(full)).toBe(2);
    expect(sessionPreviewOf(full)).toBe('ilk mesaj devam');
    expect(archiveMetaOf(full).deletedAt).toBeUndefined();

    // Meta → stub roundtrip aynı alanları taşır.
    const again = stubFromArchiveMeta(meta);
    expect(again.bodyUnloaded).toBe(true);
    expect(again.id).toBe('s1');
    expect(again.workspace).toBe('/p/a');
    expect(again.messageCount).toBe(2);
    expect(again.preview).toBe('ilk mesaj devam');
    expect(again.deletedAt).toBeUndefined();
  });

  it('kapsamsız (workspace alanı olmayan) oturumun stub’ında alan eklenmez', () => {
    const { workspace: _drop, ...rest } = fullSession();
    const stub = makeSessionStub(rest as Session);
    expect('workspace' in stub).toBe(false);
    expect(archiveMetaOf(stub).workspace).toBe('');
  });

  it('applyStubMeta stub metadata’sını yüklenen gövdeye uygular, gövdeyi korur', () => {
    const loaded = fullSession({
      name: 'eski ad',
      workspace: '/p/old',
      model: 'eski-model',
      deletedAt: undefined,
      compaction: { at: 5, items: [] },
    });
    const stub = {
      ...makeSessionStub(fullSession()),
      name: 'yeni ad',
      workspace: '/p/new',
      model: 'yeni-model',
      agentMode: 'ask' as const,
      updatedAt: 55,
      deletedAt: 77,
    };
    const merged = applyStubMeta(loaded, stub);
    expect(merged.name).toBe('yeni ad');
    expect(merged.workspace).toBe('/p/new');
    expect(merged.model).toBe('yeni-model');
    expect(merged.agentMode).toBe('ask');
    expect(merged.updatedAt).toBe(55);
    expect(merged.deletedAt).toBe(77);
    // Gövde alanları korunur.
    expect(merged.messages).toHaveLength(2);
    expect(merged.compaction).toEqual({ at: 5, items: [] });
    expect(merged.team).toEqual({ profiles: [] });
    expect(isSessionStub(merged)).toBe(false);
  });

  it('applyStubMeta stub’da workspace/agentMode yoksa gövdedekini siler (stub tek doğruluk)', () => {
    const { workspace: _w, agentMode: _m, ...noScope } = fullSession();
    const loaded = fullSession({ workspace: '/p/old', agentMode: 'build' });
    const stub = makeSessionStub(noScope as Session);
    const merged = applyStubMeta(loaded, stub);
    expect('workspace' in merged).toBe(false);
    expect(merged.agentMode).toBeUndefined();
  });
});
