import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Çok-köklü çalışma: usage kaydının `project` etiketi turun kendi kökünden
// gelmeli (açık workspace değil). DB katmanı yalnız `appendUsageEvent` için
// yakalanır; testin geri kalanı gerçek store'la çalışır.
const { usageMock } = vi.hoisted(() => ({
  usageMock: vi.fn(async (..._args: unknown[]) => true),
}));
vi.mock('../lib/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/db')>();
  return { ...actual, appendUsageEvent: (...args: unknown[]) => usageMock(...args) };
});

import {
  liveCommandPolicy,
  makeRunEventHandler,
  readAgentModeForSession,
  TOOL_LINE_FLUSH_MS,
  type AgentToolLine,
} from './useAgent';
import { useSessionStore } from '../store/session';
import { useSettingsStore } from '../store/settings';
import { useWorkspaceStore } from '../store/workspace';
import type { AgentActivityPatch } from '../store/agentActivity';
import { buildAgentHistory, toProviderMessages } from '../lib/engine/agent';

const SESSION_ID = 's1';
const ASSISTANT_ID = 'a0';

function seed(): void {
  const now = 1;
  useSessionStore.setState({
    sessions: [
      {
        id: SESSION_ID,
        name: 'test',
        createdAt: now,
        updatedAt: now,
        agentMode: 'build',
        provider: 'anthropic',
        model: 'x',
        systemPrompt: '',
        messages: [
          { id: 'u0', role: 'user', content: 'soru', timestamp: now },
          {
            id: ASSISTANT_ID,
            role: 'assistant',
            content: '',
            timestamp: now,
            provider: 'anthropic',
            model: 'x',
          },
        ],
      },
    ],
    activeSessionId: SESSION_ID,
    streamingSessions: { [SESSION_ID]: true },
  });
}

function msgs() {
  return useSessionStore.getState().sessions.find((s) => s.id === SESSION_ID)!.messages;
}

function handler(onActivity?: (patch: AgentActivityPatch) => void) {
  return makeRunEventHandler({
    sessionId: SESSION_ID,
    assistantId: ASSISTANT_ID,
    provider: 'anthropic',
    model: 'x',
    callNames: new Map(),
    emit: () => {},
    activity: onActivity ? { runId: 'run-1', update: onActivity } : undefined,
  });
}

describe('v1.0 — nihai cevap araç çıktılarının altında', () => {
  beforeEach(seed);

  it('tool sonrası metin dizinin sonundaki yeni assistant mesajına yazılır', () => {
    const h = handler();
    h({ k: 'text', delta: 'bakıyorum' });
    h({ k: 'tool_call', call: { id: 'c1', name: 'read_file', args: { path: 'a.ts' } } });
    h({ k: 'tool_result', id: 'c1', ok: true, output: 'içerik' });
    h({ k: 'text', delta: 'nihai cevap' });
    h.flush();

    const all = msgs();
    expect(all.map((m) => m.role)).toEqual(['user', 'assistant', 'system', 'assistant']);
    expect(all[1].content).toBe('bakıyorum');
    expect(all[1].toolCalls?.[0].id).toBe('c1');
    expect(all[2].toolCallId).toBe('c1');
    expect(all[3].content).toBe('nihai cevap');
    expect(h.targetId()).toBe(all[3].id);
  });

  it('provider geçmişinde çağrı → sonuç → cevap sırası korunur', () => {
    const h = handler();
    h({ k: 'text', delta: 'bakıyorum' });
    h({ k: 'tool_call', call: { id: 'c1', name: 'read_file', args: { path: 'a.ts' } } });
    h({ k: 'tool_result', id: 'c1', ok: true, output: 'içerik' });
    h({ k: 'text', delta: 'nihai cevap' });
    h.flush();

    const history = buildAgentHistory(msgs(), 'unused');
    expect(toProviderMessages(history).map((m) => m.role)).toEqual([
      'user',
      'assistant',
      'tool',
      'assistant',
    ]);
  });

  it('araç sonucu araya girmediyse cevap tek mesajda kalır', () => {
    const h = handler();
    h({ k: 'text', delta: 'merhaba ' });
    h({ k: 'text', delta: 'dünya' });
    h.flush();

    expect(msgs()).toHaveLength(2);
    expect(msgs()[1].content).toBe('merhaba dünya');
    expect(h.targetId()).toBe(ASSISTANT_ID);
  });

  it('birden fazla araç turunda her sonuç kendi çağrısını izler', () => {
    const h = handler();
    h({ k: 'text', delta: 'bir' });
    h({ k: 'tool_call', call: { id: 'c1', name: 'read_file', args: { path: 'a.ts' } } });
    h({ k: 'tool_result', id: 'c1', ok: true, output: 'A' });
    h({ k: 'tool_call', call: { id: 'c2', name: 'read_file', args: { path: 'b.ts' } } });
    h({ k: 'tool_result', id: 'c2', ok: true, output: 'B' });
    h({ k: 'text', delta: 'iki' });
    h.flush();

    const all = msgs();
    expect(all.map((m) => m.role)).toEqual([
      'user',
      'assistant',
      'system',
      'assistant',
      'system',
      'assistant',
    ]);
    expect(all[3].toolCalls?.[0].id).toBe('c2');
    expect(all[4].toolCallId).toBe('c2');
    expect(all[5].content).toBe('iki');
  });

  it('aktivite aşamasını model, araç ve sonuç olaylarıyla eşleştirir', () => {
    const patches: AgentActivityPatch[] = [];
    const h = handler((patch) => patches.push(patch));

    h({ k: 'turn_start' });
    h({ k: 'text', delta: 'yanıt' });
    h({ k: 'tool_call', call: { id: 'c1', name: 'read_file', args: { path: 'a.ts' } } });
    h({ k: 'tool_result', id: 'c1', ok: true, output: 'A' });
    h.flush();

    expect(patches.map((p) => p.phase)).toEqual(['thinking', 'writing', 'tool', 'finalizing']);
    expect(patches[2].tool).toEqual({
      id: 'c1',
      name: 'read_file',
      target: 'a.ts',
    });
  });
});

describe('Faz 3 — canlı araç çıktısı birleştirme', () => {
  beforeEach(seed);

  function collectingHandler() {
    const lines: AgentToolLine[] = [];
    const h = makeRunEventHandler({
      sessionId: SESSION_ID,
      assistantId: ASSISTANT_ID,
      provider: 'anthropic',
      model: 'x',
      callNames: new Map(),
      emit: (line) => lines.push(line),
    });
    return { h, lines };
  }

  it('pencere içindeki parçaları tek satırda birleştirir', () => {
    vi.useFakeTimers();
    try {
      const { h, lines } = collectingHandler();
      h({ k: 'tool_call', call: { id: 'c1', name: 'exec', args: { cmd: 'ls' } } });
      const afterCall = lines.length;

      h({ k: 'tool_stream', id: 'c1', stream: 'stdout', data: 'a' });
      h({ k: 'tool_stream', id: 'c1', stream: 'stdout', data: 'b' });
      expect(lines.length).toBe(afterCall); // pencere dolmadı

      vi.advanceTimersByTime(TOOL_LINE_FLUSH_MS);
      expect(lines.length).toBe(afterCall + 1);
      const tool = lines[lines.length - 1].tool;
      expect(tool?.output).toBe('ab');
      expect(tool?.status).toBe('run');
    } finally {
      vi.useRealTimers();
    }
  });

  it('tool_result öncesinde bekleyen çıktıyı hemen yazar', () => {
    vi.useFakeTimers();
    try {
      const { h, lines } = collectingHandler();
      h({ k: 'tool_call', call: { id: 'c1', name: 'exec', args: { cmd: 'ls' } } });
      h({ k: 'tool_stream', id: 'c1', stream: 'stdout', data: 'canlı' });
      h({ k: 'tool_result', id: 'c1', ok: true, output: 'canlı bitti' });

      // Sonuç beklemeden önce canlı satır, hemen ardından sonuç satırı.
      expect(lines.map((l) => l.tool?.status)).toEqual(['run', 'run', 'ok']);
      expect(lines[1].tool?.output).toBe('canlı');
      expect(lines[2].tool?.output).toBe('canlı bitti');
    } finally {
      vi.useRealTimers();
    }
  });

  it('flush bekleyen canlı çıktıyı kaybetmez', () => {
    vi.useFakeTimers();
    try {
      const { h, lines } = collectingHandler();
      h({ k: 'tool_call', call: { id: 'c1', name: 'exec', args: { cmd: 'ls' } } });
      h({ k: 'tool_stream', id: 'c1', stream: 'stdout', data: 'x' });
      h.flush();
      expect(lines[lines.length - 1].tool?.output).toBe('x');
    } finally {
      vi.useRealTimers();
    }
  });
});

// ── Komut kademesi: canlı okuyucu (store taze hali) ─────────────────────────

describe('komut kademesi — canlı okuyucu', () => {
  afterEach(() => {
    useSettingsStore.setState({ commandPolicy: 'ask' });
  });

  it('store o an hangi kademedeyse onu döndürür (önbellek yok)', () => {
    useSettingsStore.setState({ commandPolicy: 'off' });
    expect(liveCommandPolicy()).toBe('off');
    // Aynı tur içinde kullanıcı gevşetirse sonraki okuma ANINDA yeni değeri verir.
    useSettingsStore.setState({ commandPolicy: 'auto-allowlist' });
    expect(liveCommandPolicy()).toBe('auto-allowlist');
    useSettingsStore.setState({ commandPolicy: 'full-access' });
    expect(liveCommandPolicy()).toBe('full-access');
  });

  it('bozuk/eksik kayıt güvenli varsayılana (`ask`) düşer', () => {
    useSettingsStore.setState({ commandPolicy: 'bozuk' as never });
    expect(liveCommandPolicy()).toBe('ask');
    useSettingsStore.setState({ commandPolicy: undefined as never });
    expect(liveCommandPolicy()).toBe('ask');
  });

  it('setCommandPolicy → okuyucu aynı değeri görür (tek kaynak)', () => {
    useSettingsStore.getState().setCommandPolicy('readonly');
    expect(liveCommandPolicy()).toBe('readonly');
    useSettingsStore.getState().setCommandPolicy('ask');
    expect(liveCommandPolicy()).toBe('ask');
  });
});

// ── Bölüm 8: bayat session yerine taze mod ───────────────────────────────────

describe('Bölüm 8 — gönderimde taze agent modu okunur', () => {
  beforeEach(seed);

  it('store o an hangi moddaysa onu döndürür', () => {
    expect(readAgentModeForSession(SESSION_ID)).toBe('build');
    useSessionStore.getState().setAgentMode(SESSION_ID, 'plan');
    expect(readAgentModeForSession(SESSION_ID)).toBe('plan');
    useSessionStore.getState().setAgentMode(SESSION_ID, 'ask');
    expect(readAgentModeForSession(SESSION_ID)).toBe('ask');
  });

  it('bozuk/eksik kayıtta güvenli varsayılana düşer', () => {
    useSessionStore.setState((s) => ({
      sessions: s.sessions.map((sess) =>
        sess.id === SESSION_ID ? { ...sess, agentMode: 'PLAN ' as unknown as 'plan' } : sess,
      ),
    }));
    // `'PLAN '` normalize edilir → plan (build'e sessizce düşmez).
    expect(readAgentModeForSession(SESSION_ID)).toBe('plan');

    useSessionStore.setState((s) => ({
      sessions: s.sessions.map((sess) =>
        sess.id === SESSION_ID ? { ...sess, agentMode: 'turbo' as unknown as 'build' } : sess,
      ),
    }));
    expect(readAgentModeForSession(SESSION_ID)).toBe('build');

    useSessionStore.setState((s) => ({
      sessions: s.sessions.map((sess) => {
        const { agentMode: _drop, ...rest } = sess;
        return rest as typeof sess;
      }),
    }));
    expect(readAgentModeForSession(SESSION_ID)).toBe('build');

    // Bilinmeyen oturum kimliği de çökmez.
    expect(readAgentModeForSession('yok')).toBe('build');
  });
});

// ── Çok-köklü çalışma: usage kaydının project etiketi ────────────────────────

describe('çok-köklü çalışma — usage projesi koşu kökünden gelir', () => {
  beforeEach(() => {
    usageMock.mockClear();
    seed();
    useWorkspaceStore.setState({
      root: '/p/baska',
      label: 'baska',
      approvalMode: 'manual',
      approvalModeByScope: {},
      recent: [],
    });
  });

  function usageHandler(workspaceRoot?: string) {
    return makeRunEventHandler({
      sessionId: SESSION_ID,
      assistantId: ASSISTANT_ID,
      provider: 'anthropic',
      model: 'x',
      callNames: new Map(),
      emit: () => {},
      ...(workspaceRoot ? { workspaceRoot } : {}),
    });
  }

  it('açık workspace farklı olsa da turun kökü etiketlenir', async () => {
    const h = usageHandler('/p/oturum');
    h({ k: 'usage', usage: { input: 10, output: 5 } });
    h.flush();
    await vi.waitFor(() => expect(usageMock).toHaveBeenCalledTimes(1));
    expect(usageMock.mock.calls[0][0]).toMatchObject({ project: 'oturum' });
  });

  it('workspaceRoot verilmezse eski davranış: açık kökün adı', async () => {
    const h = usageHandler();
    h({ k: 'usage', usage: { input: 1, output: 1 } });
    h.flush();
    await vi.waitFor(() => expect(usageMock).toHaveBeenCalledTimes(1));
    expect(usageMock.mock.calls[0][0]).toMatchObject({ project: 'baska' });
  });

  it('kök yolu Windows ayracıyla da son parçayı etiketler', async () => {
    const h = usageHandler('C:\\Proje\\Alfa');
    h({ k: 'usage', usage: { input: 2, output: 2 } });
    h.flush();
    await vi.waitFor(() => expect(usageMock).toHaveBeenCalledTimes(1));
    expect(usageMock.mock.calls[0][0]).toMatchObject({ project: 'Alfa' });
  });
});

describe('ölçüm — ttft, latency, toolMs', () => {
  beforeEach(() => {
    seed();
    usageMock.mockClear();
  });
  afterEach(() => vi.restoreAllMocks());

  it('usage kaydına gerçek ttft/latency/toolMs yazar', async () => {
    let clock = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => clock);
    const h = handler();
    h({ k: 'turn_start' });
    clock = 1100;
    h({ k: 'text', delta: 'merhaba' });
    clock = 1500;
    h({ k: 'usage', usage: { input: 10, output: 5 } });
    clock = 1600;
    h({ k: 'tool_call', call: { id: 't1', name: 'read_file', args: { path: 'a.ts' } } });
    clock = 1850;
    h({ k: 'tool_result', id: 't1', ok: true, output: 'x' });
    clock = 1900;
    h({ k: 'turn_start' });
    clock = 2000;
    h({ k: 'usage', usage: { input: 12, output: 6 } });
    h.flush();
    await vi.waitFor(() => expect(usageMock).toHaveBeenCalledTimes(2));
    expect(usageMock.mock.calls[0][0]).toMatchObject({ ttftMs: 100, latencyMs: 500, toolMs: 0 });
    expect(usageMock.mock.calls[1][0]).toMatchObject({ ttftMs: 0, latencyMs: 100, toolMs: 250 });
  });
});
