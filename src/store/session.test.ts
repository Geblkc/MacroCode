import { beforeEach, describe, expect, it } from 'vitest';
import { isSessionArchived, normalizePersistedSessions, useSessionStore } from './session';
import { useWorkspaceStore } from './workspace';
import type { Message } from '../types';

function msg(
  over: Partial<Message> & { id: string; role: Message['role']; content: string },
): Message {
  return { timestamp: 1, ...over } as Message;
}

describe('Faz 1 G1 — session tool geçmişi persist', () => {
  beforeEach(() => {
    useSessionStore.setState({ sessions: [], activeSessionId: null });
  });

  it('tool alanları addMessage + partialize roundtrip korunur', () => {
    const s = useSessionStore.getState().createSession();
    useSessionStore.getState().addMessage(
      s.id,
      msg({
        id: 'a1',
        role: 'assistant',
        content: 'bakıyorum',
        toolCalls: [{ id: 'c1', name: 'read_file', args: { path: 'a.ts' } }],
      }),
    );
    useSessionStore
      .getState()
      .addToolMessages(s.id, [
        { role: 'system', content: 'içerik', toolCallId: 'c1', toolName: 'read_file' },
      ]);
    const sess = useSessionStore.getState().sessions.find((x) => x.id === s.id)!;
    expect(sess.messages).toHaveLength(2);
    expect(sess.messages[0].toolCalls?.[0].id).toBe('c1');
    expect(sess.messages[1].toolCallId).toBe('c1');
    // partialize simülasyonu: JSON roundtrip
    const json = JSON.stringify(sess);
    const back = JSON.parse(json) as typeof sess;
    expect(back.messages[0].toolCalls?.[0].name).toBe('read_file');
    expect(back.messages[1].toolName).toBe('read_file');
  });

  it('eski kayıt (alan yok) sorunsuz açılır', () => {
    const s = useSessionStore.getState().createSession();
    useSessionStore.getState().addMessage(s.id, msg({ id: 'm1', role: 'user', content: 'selam' }));
    const sess = useSessionStore.getState().sessions.find((x) => x.id === s.id)!;
    expect(sess.messages[0].toolCalls).toBeUndefined();
    expect(sess.messages[0].toolCallId).toBeUndefined();
    expect(sess.messages[0].isError).toBeUndefined();
  });

  it('appendToolCalls assistant mesajına ekler', () => {
    const s = useSessionStore.getState().createSession();
    useSessionStore.getState().addMessage(s.id, msg({ id: 'a9', role: 'assistant', content: '' }));
    useSessionStore
      .getState()
      .appendToolCalls(s.id, 'a9', [{ id: 'c9', name: 'exec', args: { cmd: 'ls' } }]);
    const m = useSessionStore.getState().sessions.find((x) => x.id === s.id)!.messages[0];
    expect(m.toolCalls).toHaveLength(1);
    expect(m.toolCalls?.[0].name).toBe('exec');
  });

  it('Faz 4: reasoning ve thinking kalıcı katmanda taşınır', () => {
    const s = useSessionStore.getState().createSession();
    useSessionStore
      .getState()
      .addMessage(s.id, msg({ id: 'a1', role: 'assistant', content: 'yanıt' }));
    useSessionStore.getState().appendReasoning(s.id, 'a1', 'önce ');
    useSessionStore.getState().appendReasoning(s.id, 'a1', 'düşündüm');
    useSessionStore
      .getState()
      .setAssistantThinking(s.id, 'a1', [{ thinking: 'plan', signature: 'sig' }]);
    useSessionStore.getState().setMessageUsage(s.id, 'a1', { input: 10, output: 5, reasoning: 3 });
    const m = useSessionStore.getState().sessions.find((x) => x.id === s.id)!.messages[0];
    expect(m.reasoning).toBe('önce düşündüm');
    expect(m.thinking).toEqual([{ thinking: 'plan', signature: 'sig' }]);
    expect(m.tokens).toMatchObject({ input: 10, output: 5, reasoning: 3 });
    // JSON roundtrip korur
    const back = JSON.parse(JSON.stringify(m)) as typeof m;
    expect(back.reasoning).toBe('önce düşündüm');
    expect(back.thinking?.[0].signature).toBe('sig');
  });
});

describe('Faz 7 A3 — agent mesaj bütünlüğü', () => {
  beforeEach(() => {
    useSessionStore.setState({ sessions: [], activeSessionId: null });
  });

  it('tool sonucundan sonra gelen metin aynı assistant mesajına yazılır', () => {
    const s = useSessionStore.getState().createSession();
    const st = useSessionStore.getState();
    st.addMessage(s.id, msg({ id: 'u1', role: 'user', content: 'oku' }));
    st.addMessage(s.id, msg({ id: 'a1', role: 'assistant', content: '' }));
    // 1. tur metni
    st.appendToMessage(s.id, 'a1', 'ilk tur ');
    // tool sonucu kalıcı katmana sistem mesajı olarak düşer
    st.addToolMessages(s.id, [
      { role: 'system', content: 'dosya içeriği', toolCallId: 'c1', toolName: 'read_file' },
    ]);
    // 2. tur metni — ESKİ davranış: yeni mesaj açılırdı
    st.appendToMessage(s.id, 'a1', 'ikinci tur');

    const msgs = useSessionStore.getState().sessions.find((x) => x.id === s.id)!.messages;
    const assistants = msgs.filter((m) => m.role === 'assistant');
    expect(assistants).toHaveLength(1);
    expect(assistants[0].content).toBe('ilk tur ikinci tur');
  });

  it('appendToMessage hedef mesaj yoksa aynı id ile yeni assistant mesajı açar', () => {
    const s = useSessionStore.getState().createSession();
    useSessionStore.getState().appendToMessage(s.id, 'yok', 'merhaba');
    const msgs = useSessionStore.getState().sessions.find((x) => x.id === s.id)!.messages;
    expect(msgs).toHaveLength(1);
    expect(msgs[0]).toMatchObject({ id: 'yok', role: 'assistant', content: 'merhaba' });
  });

  it('updateLastMessage boş davranışı korunur (sohbet akışı)', () => {
    const s = useSessionStore.getState().createSession();
    const st = useSessionStore.getState();
    st.addMessage(s.id, msg({ id: 'u1', role: 'user', content: 'selam' }));
    st.updateLastMessage(s.id, 'yanıt');
    const msgs = useSessionStore.getState().sessions.find((x) => x.id === s.id)!.messages;
    // son mesaj user → yeni assistant mesajı açılır
    expect(msgs[msgs.length - 1]).toMatchObject({ role: 'assistant', content: 'yanıt' });
  });
});

describe('Ağ hatasında kısmi çıktı geri alma', () => {
  beforeEach(() => {
    useSessionStore.setState({ sessions: [], activeSessionId: null });
  });

  it('hedef mesajın akış alanlarını görüntüye döndürür', () => {
    const s = useSessionStore.getState().createSession();
    const st = useSessionStore.getState();
    st.addMessage(s.id, msg({ id: 'a1', role: 'assistant', content: '' }));
    st.appendToMessage(s.id, 'a1', 'yarım cevap ');
    st.appendReasoning(s.id, 'a1', 'düşünce');
    st.appendToolCalls(s.id, 'a1', [{ id: 'c1', name: 'grep', args: {} }]);

    st.restoreMessageSnapshot(s.id, 'a1', { content: '' });
    const m = useSessionStore.getState().sessions.find((x) => x.id === s.id)!.messages[0];
    expect(m.content).toBe('');
    expect(m.reasoning).toBeUndefined();
    expect(m.toolCalls).toBeUndefined();
  });

  it('görüntüdeki alanlar korunur, diğer mesajlara dokunulmaz', () => {
    const s = useSessionStore.getState().createSession();
    const st = useSessionStore.getState();
    st.addMessage(s.id, msg({ id: 'u1', role: 'user', content: 'soru' }));
    st.addMessage(s.id, msg({ id: 'a1', role: 'assistant', content: '' }));
    st.appendToMessage(s.id, 'a1', 'önce ');
    st.appendReasoning(s.id, 'a1', 'a');
    st.appendToMessage(s.id, 'a1', 'sonra');

    st.restoreMessageSnapshot(s.id, 'a1', { content: 'önce ', reasoning: 'a' });
    const msgs = useSessionStore.getState().sessions.find((x) => x.id === s.id)!.messages;
    expect(msgs[0].content).toBe('soru');
    expect(msgs[1].content).toBe('önce ');
    expect(msgs[1].reasoning).toBe('a');
  });
});

describe('Oturum bazlı akış durumu — konuşmalar paralel çalışabilir', () => {
  beforeEach(() => {
    useSessionStore.setState({ sessions: [], activeSessionId: null, streamingSessions: {} });
  });

  it('bir oturumun akışı diğerini engellemez', () => {
    const st = useSessionStore.getState();
    const a = st.createSession();
    const b = st.createSession();

    st.setStreaming(a.id, true);
    expect(st.isStreamingFor(a.id)).toBe(true);
    expect(st.isStreamingFor(b.id)).toBe(false);

    st.setStreaming(b.id, true);
    expect(st.isStreamingFor(a.id)).toBe(true);
    expect(st.isStreamingFor(b.id)).toBe(true);
  });

  it('bir oturumun akışını kapatmak diğerini etkilemez', () => {
    const st = useSessionStore.getState();
    const a = st.createSession();
    const b = st.createSession();
    st.setStreaming(a.id, true);
    st.setStreaming(b.id, true);

    st.setStreaming(a.id, false);
    expect(st.isStreamingFor(a.id)).toBe(false);
    expect(st.isStreamingFor(b.id)).toBe(true);
    expect(useSessionStore.getState().streamingSessions).toEqual({ [b.id]: true });
  });

  it('oturum silinince akış bayrağı da kalkar', () => {
    const st = useSessionStore.getState();
    const a = st.createSession();
    st.setStreaming(a.id, true);

    st.deleteSession(a.id);
    expect(useSessionStore.getState().streamingSessions).toEqual({});
    expect(st.isStreamingFor(a.id)).toBe(false);
  });

  it('boş/bilinmeyen oturum kimliği akış sayılmaz', () => {
    const st = useSessionStore.getState();
    expect(st.isStreamingFor(null)).toBe(false);
    expect(st.isStreamingFor(undefined)).toBe(false);
    expect(st.isStreamingFor('yok')).toBe(false);
    // boş kimlik kayıt oluşturmaz
    st.setStreaming('', true);
    expect(useSessionStore.getState().streamingSessions).toEqual({});
  });
});

describe('Faz 3 — renameSession', () => {
  beforeEach(() => {
    useSessionStore.setState({ sessions: [], activeSessionId: null });
  });

  it('adı değiştirir (trim) ve diğer oturumlara dokunmaz', () => {
    const a = useSessionStore.getState().createSession();
    const b = useSessionStore.getState().createSession();
    useSessionStore.getState().renameSession(a.id, '  Yeni Ad  ');
    const sessA = useSessionStore.getState().sessions.find((x) => x.id === a.id)!;
    const sessB = useSessionStore.getState().sessions.find((x) => x.id === b.id)!;
    expect(sessA.name).toBe('Yeni Ad');
    expect(sessB.name).not.toBe('Yeni Ad');
  });

  it('boş/beyaz ad yok sayılır (mevcut ad korunur)', () => {
    const a = useSessionStore.getState().createSession();
    const before = useSessionStore.getState().sessions.find((x) => x.id === a.id)!.name;
    useSessionStore.getState().renameSession(a.id, '   ');
    expect(useSessionStore.getState().sessions.find((x) => x.id === a.id)!.name).toBe(before);
  });

  it('60 karakterde kesilir (taşma koruması)', () => {
    const a = useSessionStore.getState().createSession();
    useSessionStore.getState().renameSession(a.id, 'x'.repeat(80));
    expect(useSessionStore.getState().sessions.find((x) => x.id === a.id)!.name).toHaveLength(60);
  });

  it('bilinmeyen id hiçbir şeyi değiştirmez', () => {
    const a = useSessionStore.getState().createSession();
    const before = useSessionStore.getState().sessions.length;
    useSessionStore.getState().renameSession('yok-boyle-bir-id', 'ad');
    expect(useSessionStore.getState().sessions).toHaveLength(before);
    expect(useSessionStore.getState().sessions.find((x) => x.id === a.id)!.name).not.toBe('ad');
  });
});

describe('Oturum geçmişi — arşivleme / geri yükleme', () => {
  beforeEach(() => {
    useSessionStore.setState({ sessions: [], activeSessionId: null });
  });

  it('silme oturumu arşive taşır, veriyi korur ve aktif oturumu değiştirir', () => {
    const st = useSessionStore.getState();
    const a = st.createSession();
    const b = st.createSession();
    st.addMessage(a.id, msg({ id: 'm1', role: 'user', content: 'merhaba' }));
    const updatedAt = useSessionStore.getState().sessions.find((s) => s.id === a.id)!.updatedAt;

    st.deleteSession(a.id);

    const archived = useSessionStore.getState().sessions.find((s) => s.id === a.id)!;
    expect(archived.deletedAt).toBeTypeOf('number');
    expect(archived.updatedAt).toBe(updatedAt);
    expect(archived.messages).toHaveLength(1);
    expect(isSessionArchived(archived)).toBe(true);
    expect(useSessionStore.getState().activeSessionId).toBe(b.id);
  });

  it('arşivlenmiş oturum aktif yapılamaz ve getActiveSession ile döndürülmez', () => {
    const st = useSessionStore.getState();
    const a = st.createSession();
    const b = st.createSession();
    st.deleteSession(a.id);

    st.setActiveSession(a.id);
    expect(useSessionStore.getState().activeSessionId).toBe(b.id);
    expect(st.getActiveSession()?.id).toBe(b.id);
  });

  it('restoreSession arşivden çıkarır ve aktif oturum yapar', () => {
    const st = useSessionStore.getState();
    const a = st.createSession();
    st.createSession();
    st.deleteSession(a.id);
    st.addMessage(a.id, msg({ id: 'm1', role: 'user', content: 'korunur' }));

    st.restoreSession(a.id);

    const restored = useSessionStore.getState().sessions.find((s) => s.id === a.id)!;
    expect(restored.deletedAt).toBeUndefined();
    expect(restored.messages).toHaveLength(1);
    expect(isSessionArchived(restored)).toBe(false);
    expect(useSessionStore.getState().activeSessionId).toBe(a.id);
    expect(st.getActiveSession()?.id).toBe(a.id);
  });

  it('purgeSession arşivdeki oturumu kalıcı siler', () => {
    const st = useSessionStore.getState();
    const a = st.createSession();
    st.deleteSession(a.id);

    st.purgeSession(a.id);

    expect(useSessionStore.getState().sessions.some((s) => s.id === a.id)).toBe(false);
    expect(st.getActiveSession()).toBeNull();
  });

  it('bilinmeyen oturum geri yüklenemez', () => {
    const st = useSessionStore.getState();
    const a = st.createSession();
    st.deleteSession(a.id);
    st.restoreSession('yok-boyle-bir-id');
    expect(useSessionStore.getState().activeSessionId).not.toBe('yok-boyle-bir-id');
    expect(isSessionArchived(useSessionStore.getState().sessions[0])).toBe(true);
  });
});

// ── Workspace kapsamı: localStorage merge yolu (`normalizePersistedSessions`) ──

describe('Workspace kapsamı — persist merge normalizasyonu', () => {
  const base = {
    id: 's1',
    name: 'test',
    createdAt: 1,
    updatedAt: 1,
    messages: [],
    provider: 'anthropic' as const,
    model: 'claude',
    systemPrompt: '',
  };

  it('kapsam normalize edilir (ayraç/ters eğik çizgi → tek kapsam)', () => {
    const out = normalizePersistedSessions([
      { ...base, workspace: '/p/a/' },
      { ...base, id: 's2', workspace: 'C:\\x\\y' },
      { ...base, id: 's3', workspace: '  /p/b  ' },
    ]);
    expect(out.map((s) => s.workspace)).toEqual(['/p/a', 'C:/x/y', '/p/b']);
  });

  it('bozuk/boş kapsam alandan SİLİNİR (genel kova, değer uydurulmaz)', () => {
    for (const bad of ['', '   ', '/', 42, null, {}, []]) {
      const out = normalizePersistedSessions([{ ...base, workspace: bad as unknown as string }]);
      expect(out[0].workspace).toBeUndefined();
      expect('workspace' in out[0]).toBe(false);
    }
  });

  it('alan yoksa eklenmez ve gereksiz kopya üretilmez', () => {
    const input = { ...base };
    const out = normalizePersistedSessions([input]);
    expect('workspace' in out[0]).toBe(false);
    // Hiçbir normalizasyon gerekmediyse aynı referans korunur (ucuz yol).
    expect(out[0]).toBe(input);
  });

  it('Faz 10: görsel referansları hidrasyonda referans olarak kalır (data URL’ye çevrilmez)', () => {
    const withRef = {
      ...base,
      messages: [
        {
          id: 'm1',
          role: 'user' as const,
          content: 'bak',
          timestamp: 1,
          images: ['img:abc123'],
        },
      ],
    };
    const out = normalizePersistedSessions([withRef]);
    expect(out[0].messages[0].images).toEqual(['img:abc123']);
    // Referans taşıyan oturum aynen korunur (gereksiz kopya yok).
    expect(out[0]).toBe(withRef);
  });

  it('Faz 11: arşiv stub’ı (bodyUnloaded) localStorage merge’ünde aynen korunur', () => {
    const stub = {
      ...base,
      deletedAt: 50,
      bodyUnloaded: true,
      messageCount: 2,
      preview: 'eski sohbet',
      messages: [],
    };
    const out = normalizePersistedSessions([stub]);
    expect(out[0].bodyUnloaded).toBe(true);
    expect(out[0].messages).toEqual([]);
    expect(out[0].messageCount).toBe(2);
    expect(out[0].deletedAt).toBe(50);
  });

  it('agentMode normalizasyonu hâlâ çalışıyor (regresyon)', () => {
    const out = normalizePersistedSessions([
      { ...base, agentMode: ' PLAN ' as never },
      { ...base, id: 's2', agentMode: 'turbo' as never },
      { ...base, id: 's3', agentMode: 'ask' as never },
    ]);
    expect(out.map((s) => s.agentMode)).toEqual(['plan', 'plan', 'ask']);
  });
});

// ── Workspace kapsamı: oturum store davranışı ──────────────────────────────

describe('Workspace kapsamı — oturum damgası ve aktif seçim', () => {
  beforeEach(() => {
    useSessionStore.setState({ sessions: [], activeSessionId: null });
    useWorkspaceStore.setState({
      root: '',
      label: '',
      approvalMode: 'manual',
      recent: [],
      activeByScope: {},
      approvalModeByScope: {},
    });
  });

  it('createSession açık klasörün kapsamını damgalar', () => {
    useWorkspaceStore.getState().setWorkspace('/p/a', 'a');
    const s = useSessionStore.getState().createSession();
    expect(s.workspace).toBe('/p/a');
  });

  it('kök yokken genel kovaya damgalanır (alan yine yazılır)', () => {
    const s = useSessionStore.getState().createSession();
    expect(s.workspace).toBe('');
    expect('workspace' in s).toBe(true);
  });

  it('createSession kapsamın son aktif oturumunu hatırlatır', () => {
    useWorkspaceStore.getState().setWorkspace('/p/a', 'a');
    const s = useSessionStore.getState().createSession();
    expect(useWorkspaceStore.getState().activeByScope).toEqual({ '/p/a': s.id });
  });

  it('setActiveSession kapsamın hatırlanan oturumunu günceller', () => {
    useWorkspaceStore.getState().setWorkspace('/p/a', 'a');
    const st = useSessionStore.getState();
    const a = st.createSession();
    const b = st.createSession();
    st.setActiveSession(a.id);
    expect(useWorkspaceStore.getState().activeByScope['/p/a']).toBe(a.id);
    // Arşivlenmiş oturum hatırlanmaz (aktif de yapılamaz).
    st.deleteSession(b.id);
    expect(useWorkspaceStore.getState().activeByScope['/p/a']).toBe(a.id);
  });

  it('activateScope hatırlananı, yoksa en yeniyi seçer', () => {
    useWorkspaceStore.getState().setWorkspace('/p/a', 'a');
    const st = useSessionStore.getState();
    const a = st.createSession();
    const b = st.createSession();
    expect(st.activateScope('/p/a')).toBe(b.id);
    // Hatırlanan kayıt geçerliyse o kazanır.
    useWorkspaceStore.getState().rememberActive('/p/a', a.id);
    expect(useSessionStore.getState().activateScope('/p/a')).toBe(a.id);
  });

  it('activateScope kapsamda sohbet yoksa null döner ve OTURUM OLUŞTURMAZ', () => {
    useWorkspaceStore.getState().setWorkspace('/p/a', 'a');
    const before = useSessionStore.getState().sessions.length;
    expect(useSessionStore.getState().activateScope('/p/a')).toBeNull();
    expect(useSessionStore.getState().sessions).toHaveLength(before);
  });

  it('activateScope kapsam dışındaki oturuma geçmez', () => {
    useWorkspaceStore.getState().setWorkspace('/p/a', 'a');
    const st = useSessionStore.getState();
    const a = st.createSession();
    useWorkspaceStore.getState().setWorkspace('/p/b', 'b');
    expect(useSessionStore.getState().activateScope('/p/b')).toBeNull();
    // Aktif oturum A'da kaldı (kapsam dışına sızmadı).
    expect(useSessionStore.getState().activeSessionId).toBe(a.id);
  });

  it('activateScope argümansız çağrıda açık klasörü kullanır', () => {
    useWorkspaceStore.getState().setWorkspace('/p/a', 'a');
    const a = useSessionStore.getState().createSession();
    useWorkspaceStore.getState().setWorkspace('/p/b', 'b');
    expect(useSessionStore.getState().activateScope()).toBeNull();
    useWorkspaceStore.getState().setWorkspace('/p/a', 'a');
    expect(useSessionStore.getState().activateScope()).toBe(a.id);
  });

  it('setSessionWorkspace sohbeti elle taşır (karar 1a)', () => {
    useWorkspaceStore.getState().setWorkspace('/p/a', 'a');
    const st = useSessionStore.getState();
    const s = st.createSession();
    st.setSessionWorkspace(s.id, '/p/b');
    expect(useSessionStore.getState().sessions[0].workspace).toBe('/p/b');
    // Kapsam araması yeni kapsama göre yapılır.
    expect(useSessionStore.getState().activateScope('/p/b')).toBe(s.id);
  });

  it('setSessionWorkspace aynı kapsama taşımada durum referansını korur', () => {
    useWorkspaceStore.getState().setWorkspace('/p/a', 'a');
    const s = useSessionStore.getState().createSession();
    const before = useSessionStore.getState().sessions;
    useSessionStore.getState().setSessionWorkspace(s.id, '/p/a/');
    expect(useSessionStore.getState().sessions).toBe(before);
  });

  it('setSessionWorkspace kapsamı normalize eder', () => {
    const s = useSessionStore.getState().createSession();
    useSessionStore.getState().setSessionWorkspace(s.id, 'C:\\Proje\\');
    expect(useSessionStore.getState().sessions[0].workspace).toBe('C:/Proje');
  });

  it('arşivleme ve kalıcı silme hatırlanan kaydı temizler', () => {
    useWorkspaceStore.getState().setWorkspace('/p/a', 'a');
    const st = useSessionStore.getState();
    const a = st.createSession();
    const b = st.createSession();
    expect(useWorkspaceStore.getState().activeByScope['/p/a']).toBe(b.id);
    st.deleteSession(b.id);
    expect(useWorkspaceStore.getState().activeByScope['/p/a']).toBeUndefined();
    // Hatırlanan kayıt yokken kapsam içinde devralacak oturum seçilir.
    expect(useSessionStore.getState().activeSessionId).toBe(a.id);
    st.purgeSession(a.id);
    expect(useWorkspaceStore.getState().activeByScope['/p/a']).toBeUndefined();
  });

  it('arşivlenen aktif oturumun yerini AYNI kapsamdaki oturum alır', () => {
    useWorkspaceStore.getState().setWorkspace('/p/a', 'a');
    const st = useSessionStore.getState();
    const a = st.createSession();
    const b = st.createSession();
    useWorkspaceStore.getState().setWorkspace('/p/b', 'b');
    const other = useSessionStore.getState().createSession();
    useSessionStore.getState().setActiveSession(b.id);
    useSessionStore.getState().deleteSession(b.id);
    // B kapsamındaki `other` devralmamalı; A kapsamındaki `a` devralmalı.
    expect(useSessionStore.getState().activeSessionId).toBe(a.id);
    expect(useSessionStore.getState().activeSessionId).not.toBe(other.id);
  });
});

describe('Kapsam geçişi — ensureActiveForScope (klasör değişince oturumlar tazelenir)', () => {
  beforeEach(() => {
    useSessionStore.setState({ sessions: [], activeSessionId: null });
    useWorkspaceStore.setState({
      root: '',
      label: '',
      approvalMode: 'manual',
      recent: [],
      activeByScope: {},
      approvalModeByScope: {},
    });
  });

  it('kapsam boşken TEMİZ bir oturum açar ve onu damgalar', () => {
    useWorkspaceStore.getState().setWorkspace('/p/a', 'a');
    const before = useSessionStore.getState().sessions.length;
    const id = useSessionStore.getState().ensureActiveForScope('/p/b');
    const st = useSessionStore.getState();
    expect(st.activeSessionId).toBe(id);
    expect(st.sessions).toHaveLength(before + 1);
    expect(st.sessions.find((s) => s.id === id)?.workspace).toBe('/p/b');
    expect(st.sessions.find((s) => s.id === id)?.messages).toEqual([]);
  });

  it('kapsamın hatırlanan oturumuna döner (klasöre geri dönüş)', () => {
    useWorkspaceStore.getState().setWorkspace('/p/a', 'a');
    const a = useSessionStore.getState().createSession();
    // Başka klasöre geç: yeni kapsam boş → yeni oturum açılır.
    useWorkspaceStore.getState().setWorkspace('/p/b', 'b');
    const bSessionId = useSessionStore.getState().ensureActiveForScope('/p/b');
    expect(useSessionStore.getState().activeSessionId).toBe(bSessionId);
    // A klasörüne dön → A'nın son oturumu geri gelir, YENİ oturum açılmaz.
    useWorkspaceStore.getState().setWorkspace('/p/a', 'a');
    const countBefore = useSessionStore.getState().sessions.length;
    const back = useSessionStore.getState().ensureActiveForScope('/p/a');
    expect(back).toBe(a.id);
    expect(useSessionStore.getState().sessions).toHaveLength(countBefore);
  });

  it('aktif oturum zaten kapsamdaysa dokunmaz (referans korunur)', () => {
    useWorkspaceStore.getState().setWorkspace('/p/a', 'a');
    const a = useSessionStore.getState().createSession();
    const before = useSessionStore.getState().sessions;
    const id = useSessionStore.getState().ensureActiveForScope('/p/a/');
    expect(id).toBe(a.id);
    expect(useSessionStore.getState().sessions).toBe(before);
  });

  it('rememberActive genel kovayı da hatırlatır (son kullanılan genel oturum)', () => {
    const st = useSessionStore.getState();
    const a = st.createSession();
    const b = st.createSession();
    st.setActiveSession(a.id);
    expect(useWorkspaceStore.getState().activeByScope['']).toBe(a.id);
    // Genel kovaya dönüşte hatırlanan oturum seçilir (en yeni değil).
    expect(st.activateScope('')).toBe(a.id);
    expect(useSessionStore.getState().activeSessionId).toBe(a.id);
    expect(b.id).not.toBe(a.id);
  });

  it('createBootSession her açılışta taze boş oturum açar, eskileri korur', () => {
    useWorkspaceStore.getState().setWorkspace('/p/a', 'a');
    const st = useSessionStore.getState();
    const old = st.createSession();
    st.addMessage(old.id, msg({ id: 'm1', role: 'user', content: 'eski sohbet' }));
    const before = useSessionStore.getState().sessions.length;

    const fresh = useSessionStore.getState().createBootSession();
    const after = useSessionStore.getState();
    expect(fresh.id).not.toBe(old.id);
    expect(fresh.messages).toEqual([]);
    expect(fresh.workspace).toBe('/p/a');
    expect(after.activeSessionId).toBe(fresh.id);
    // Eski oturum silinmedi; yalnız yenisi eklendi.
    expect(after.sessions).toHaveLength(before + 1);
    expect(after.sessions.find((s) => s.id === old.id)?.messages).toHaveLength(1);

    // Ardışık açılışlar ayrı taze oturumlar açar.
    const second = useSessionStore.getState().createBootSession();
    expect(second.id).not.toBe(fresh.id);
    expect(useSessionStore.getState().activeSessionId).toBe(second.id);
  });

  it('createBootSession kök yokken genel kovaya damgalar', () => {
    const fresh = useSessionStore.getState().createBootSession();
    expect(fresh.workspace).toBe('');
    expect(useSessionStore.getState().activeSessionId).toBe(fresh.id);
  });

  it('arşivlenmiş hatırlanan kayıt geri getirilmez; yeni oturum açılır', () => {
    useWorkspaceStore.getState().setWorkspace('/p/a', 'a');
    const a = useSessionStore.getState().createSession();
    useSessionStore.getState().deleteSession(a.id);
    const id = useSessionStore.getState().ensureActiveForScope('/p/a');
    expect(id).not.toBe(a.id);
    expect(useSessionStore.getState().sessions.find((s) => s.id === id)?.workspace).toBe('/p/a');
  });

  it('argümansız çağrı açık klasörün kapsamını kullanır', () => {
    useWorkspaceStore.getState().setWorkspace('/p/a', 'a');
    const a = useSessionStore.getState().createSession();
    useWorkspaceStore.getState().clearWorkspace();
    const general = useSessionStore.getState().ensureActiveForScope();
    expect(useSessionStore.getState().sessions.find((s) => s.id === general)?.workspace).toBe('');
    // Klasöre dönüş: A oturumu geri gelir.
    useWorkspaceStore.getState().setWorkspace('/p/a', 'a');
    expect(useSessionStore.getState().ensureActiveForScope()).toBe(a.id);
  });

  it('createSession verilen kapsamı damgalar (açık kökten bağımsız)', () => {
    useWorkspaceStore.getState().setWorkspace('/p/a', 'a');
    const s = useSessionStore.getState().createSession('/p/z/');
    expect(s.workspace).toBe('/p/z');
    expect(useSessionStore.getState().activeSessionId).toBe(s.id);
  });
});

describe('Faz 1 — takım tanımı ve ajan etiketleri', () => {
  beforeEach(() => {
    useSessionStore.setState({ sessions: [], activeSessionId: null });
  });

  it('setSessionTeam profilleri süzer ve kaldırınca alanı siler', () => {
    const s = useSessionStore.getState().createSession();
    useSessionStore.getState().setSessionTeam(s.id, {
      profiles: [
        {
          id: 'Reviewer',
          name: 'Reviewer',
          provider: 'anthropic',
          model: 'claude-opus-5-5',
          mode: 'ask',
        },
        { id: '', name: 'bozuk', provider: 'openai', model: '' } as never,
        { id: 'reviewer', name: 'yinelenen', provider: 'openai', model: 'gpt-5', mode: 'ask' },
      ],
    });
    const sess = useSessionStore.getState().sessions.find((x) => x.id === s.id)!;
    expect(sess.team?.profiles).toHaveLength(1);
    expect(sess.team?.profiles[0].id).toBe('reviewer');

    useSessionStore.getState().setSessionTeam(s.id, null);
    const cleared = useSessionStore.getState().sessions.find((x) => x.id === s.id)!;
    expect(cleared.team).toBeUndefined();
  });

  it('setTeamTasks panoyu normalize eder, boş listeyle temizler', () => {
    const s = useSessionStore.getState().createSession();
    useSessionStore.getState().setTeamTasks(s.id, [
      {
        id: 'T1',
        title: '  Research  ',
        status: 'pending',
        dependsOn: [],
        createdAt: 1,
        updatedAt: 1,
      },
      { id: 't1', title: 'duplicate' } as never,
      {
        id: 't2',
        title: 'Write',
        status: 'pending',
        dependsOn: ['t1', 'missing'],
        createdAt: 1,
        updatedAt: 1,
      },
    ]);
    const sess = useSessionStore.getState().sessions.find((x) => x.id === s.id)!;
    expect(sess.teamTasks?.map((t) => t.id)).toEqual(['t1', 't2']);
    expect(sess.teamTasks?.[1].dependsOn).toEqual(['t1']);
    // Persist merge yolu da panoyu normalize eder.
    const persisted = normalizePersistedSessions([
      {
        id: 's1',
        name: 'x',
        createdAt: 1,
        updatedAt: 1,
        messages: [],
        provider: 'anthropic',
        model: 'claude',
        systemPrompt: '',
        teamTasks: [{ id: 'bad id', title: '' } as never, { id: 'ok', title: 'OK' } as never],
      },
    ]);
    expect(persisted[0].teamTasks?.map((t) => t.id)).toEqual(['ok']);
    useSessionStore.getState().setTeamTasks(s.id, []);
    expect(
      useSessionStore.getState().sessions.find((x) => x.id === s.id)?.teamTasks,
    ).toBeUndefined();
  });

  it('addToolMessages ajan etiketlerini taşır', () => {
    const s = useSessionStore.getState().createSession();
    useSessionStore.getState().addToolMessages(s.id, [
      {
        role: 'system',
        content: 'sonuç',
        toolCallId: 'c1',
        agentId: 'reviewer',
        agentName: 'Reviewer',
        runId: 'r1',
      },
    ]);
    const m = useSessionStore.getState().sessions.find((x) => x.id === s.id)!.messages[0];
    expect(m.agentId).toBe('reviewer');
    expect(m.agentName).toBe('Reviewer');
    expect(m.runId).toBe('r1');
  });

  it('addMessage ajan etiketlerini korur (JSON roundtrip)', () => {
    const s = useSessionStore.getState().createSession();
    useSessionStore.getState().addMessage(
      s.id,
      msg({
        id: 'w1',
        role: 'assistant',
        content: 'rapor',
        agentId: 'reviewer',
        agentName: 'Reviewer',
        runId: 'r1',
      }),
    );
    const sess = useSessionStore.getState().sessions.find((x) => x.id === s.id)!;
    const back = JSON.parse(JSON.stringify(sess)) as typeof sess;
    expect(back.messages[0].agentId).toBe('reviewer');
  });
});
