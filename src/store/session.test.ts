import { beforeEach, describe, expect, it } from 'vitest';
import { isSessionArchived, useSessionStore } from './session';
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
