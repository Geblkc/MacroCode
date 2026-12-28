import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Session } from '../types';

const dbMock = vi.hoisted(() => ({ loadSessionBodyFromDb: vi.fn() }));

vi.mock('../lib/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/db')>();
  return { ...actual, loadSessionBodyFromDb: dbMock.loadSessionBodyFromDb };
});

import { isSessionStub, sessionMessageCountOf } from '../lib/sessionArchive';
import { isSessionArchived, useSessionStore } from './session';
import { useWorkspaceStore } from './workspace';

function fullSession(over: Partial<Session> & { id: string }): Session {
  return {
    name: over.id,
    createdAt: 1,
    updatedAt: 1,
    messages: [],
    provider: 'anthropic',
    model: 'claude',
    systemPrompt: '',
    ...over,
  };
}

beforeEach(() => {
  dbMock.loadSessionBodyFromDb.mockReset();
  useSessionStore.setState({ sessions: [], activeSessionId: null, streamingSessions: {} });
  useWorkspaceStore.setState({
    root: '',
    label: '',
    approvalMode: 'manual',
    recent: [],
    activeByScope: {},
    approvalModeByScope: {},
  });
});

describe('Faz 11 (P2-13) — arşiv gövdesini bellekten düşürme', () => {
  it('dropArchivedBodies yalnız arşivlileri stub’a çevirir, aktif oturuma dokunmaz', () => {
    const active = fullSession({
      id: 'a',
      messages: [{ id: 'm1', role: 'user', content: 'aktif', timestamp: 1 }],
    });
    const archived = fullSession({
      id: 'b',
      name: 'Arşiv',
      deletedAt: 50,
      workspace: '/p/b',
      messages: [
        { id: 'm1', role: 'user', content: 'eski sohbet', timestamp: 1 },
        { id: 'm2', role: 'assistant', content: 'yanıt', timestamp: 2 },
      ],
    });
    useSessionStore.setState({ sessions: [active, archived], activeSessionId: 'a' });

    useSessionStore.getState().dropArchivedBodies();

    const after = useSessionStore.getState().sessions;
    const a = after.find((s) => s.id === 'a')!;
    const b = after.find((s) => s.id === 'b')!;
    expect(a).toBe(active);
    expect(a.messages).toHaveLength(1);
    expect(isSessionStub(b)).toBe(true);
    expect(b.messages).toEqual([]);
    expect(b.messageCount).toBe(2);
    expect(b.preview).toBe('eski sohbet');
    expect(b.deletedAt).toBe(50);
    expect(b.name).toBe('Arşiv');
    expect(b.workspace).toBe('/p/b');

    // İkinci çağrı durum referansını değiştirmez (gereksiz yazma yok).
    const before = useSessionStore.getState().sessions;
    useSessionStore.getState().dropArchivedBodies();
    expect(useSessionStore.getState().sessions).toBe(before);
  });

  it('deleteSession + dropArchivedBodies: arşivleme sonrası gövde bellekten düşer', () => {
    const st = useSessionStore.getState();
    const s = st.createSession();
    st.addMessage(s.id, { id: 'm1', role: 'user', content: 'merhaba', timestamp: 1 });
    st.deleteSession(s.id);
    // Senkron arşivleme gövdeyi hemen silmez (DB'ye yazım öncesi güvenli).
    expect(useSessionStore.getState().sessions.find((x) => x.id === s.id)!.messages).toHaveLength(
      1,
    );

    useSessionStore.getState().dropArchivedBodies();
    const stub = useSessionStore.getState().sessions.find((x) => x.id === s.id)!;
    expect(isSessionArchived(stub)).toBe(true);
    expect(isSessionStub(stub)).toBe(true);
    expect(stub.messages).toEqual([]);
    expect(sessionMessageCountOf(stub)).toBe(1);
    expect(stub.preview).toBe('merhaba');
  });
});

describe('Faz 11 (P2-13) — stub oturumu DB’den geri yükleme', () => {
  const stub = (): Session =>
    fullSession({
      id: 'arch',
      name: 'stub adı',
      updatedAt: 42,
      deletedAt: 99,
      workspace: '/p/a',
      provider: 'openai',
      model: 'gpt-x',
      agentMode: 'plan',
      bodyUnloaded: true,
      messageCount: 2,
      preview: 'eski sohbet',
      messages: [],
    });

  it('restoreSession gövdeyi DB’den yükler, stub metadata’sını uygular ve aktif yapar', async () => {
    useSessionStore.setState({ sessions: [stub()], activeSessionId: null });
    dbMock.loadSessionBodyFromDb.mockResolvedValue(
      fullSession({
        id: 'arch',
        name: 'eski adı',
        updatedAt: 10,
        workspace: '/p/old',
        model: 'eski-model',
        messages: [
          { id: 'm1', role: 'user', content: 'eski sohbet', timestamp: 1 },
          { id: 'm2', role: 'assistant', content: 'yanıt', timestamp: 2 },
        ],
        systemPrompt: 'orijinal sys',
      }),
    );

    const ok = await useSessionStore.getState().restoreSession('arch');
    expect(ok).toBe(true);
    expect(dbMock.loadSessionBodyFromDb).toHaveBeenCalledWith('arch');
    const restored = useSessionStore.getState().sessions.find((s) => s.id === 'arch')!;
    expect(restored.deletedAt).toBeUndefined();
    expect(isSessionStub(restored)).toBe(false);
    expect(restored.messages).toHaveLength(2);
    expect(restored.systemPrompt).toBe('orijinal sys');
    // Stub üzerindeki güncel metadata (ad/kapsam/model/mod) korunur.
    expect(restored.name).toBe('stub adı');
    expect(restored.updatedAt).toBe(42);
    expect(restored.workspace).toBe('/p/a');
    expect(restored.model).toBe('gpt-x');
    expect(restored.agentMode).toBe('plan');
    expect(useSessionStore.getState().activeSessionId).toBe('arch');
    expect(useSessionStore.getState().getActiveSession()?.id).toBe('arch');
    expect(useWorkspaceStore.getState().activeByScope['/p/a']).toBe('arch');
  });

  it('gövde DB’de bulunamazsa oturum arşivde stub olarak kalır ve false döner', async () => {
    useSessionStore.setState({ sessions: [stub()], activeSessionId: null });
    dbMock.loadSessionBodyFromDb.mockResolvedValue(null);

    const ok = await useSessionStore.getState().restoreSession('arch');
    expect(ok).toBe(false);
    const still = useSessionStore.getState().sessions.find((s) => s.id === 'arch')!;
    expect(isSessionArchived(still)).toBe(true);
    expect(isSessionStub(still)).toBe(true);
    expect(useSessionStore.getState().activeSessionId).toBeNull();
  });

  it('gövde yüklenirken oturum kalıcı silinmişse geri yüklenmez', async () => {
    useSessionStore.setState({ sessions: [stub()], activeSessionId: null });
    let release!: (v: Session) => void;
    dbMock.loadSessionBodyFromDb.mockReturnValue(
      new Promise<Session>((resolve) => {
        release = resolve;
      }),
    );

    const pending = useSessionStore.getState().restoreSession('arch');
    useSessionStore.getState().purgeSession('arch');
    release(
      fullSession({
        id: 'arch',
        messages: [{ id: 'm1', role: 'user', content: 'x', timestamp: 1 }],
      }),
    );
    await expect(pending).resolves.toBe(false);
    expect(useSessionStore.getState().sessions.some((s) => s.id === 'arch')).toBe(false);
  });

  it('bellekte gövdesi olan oturumda restoreSession senkron çalışır', async () => {
    const s = fullSession({
      id: 'loaded',
      deletedAt: 5,
      messages: [{ id: 'm1', role: 'user', content: 'bellekte', timestamp: 1 }],
    });
    useSessionStore.setState({ sessions: [s], activeSessionId: null });
    const pending = useSessionStore.getState().restoreSession('loaded');
    // async olmayan yol: await etmeden önce bile durum güncel.
    const restored = useSessionStore.getState().sessions.find((x) => x.id === 'loaded')!;
    expect(restored.deletedAt).toBeUndefined();
    expect(restored.messages).toHaveLength(1);
    expect(useSessionStore.getState().activeSessionId).toBe('loaded');
    await expect(pending).resolves.toBe(true);
    expect(dbMock.loadSessionBodyFromDb).not.toHaveBeenCalled();
  });

  it('bilinmeyen oturum false döner', async () => {
    await expect(useSessionStore.getState().restoreSession('yok')).resolves.toBe(false);
  });
});
