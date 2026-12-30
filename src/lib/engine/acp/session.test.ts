import { describe, expect, it } from 'vitest';
import { openAcpSession, type AcpSessionEvent } from './session';
import type { AcpTransport } from './client';
import type { AcpHostImpl } from './host';
import type { CommandPolicy } from '../types';

/**
 * Sahte ACP ajanı: el sıkışma + oturum açma + prompt turlarını taklit eder.
 * `onLine` ile test her gelen isteğe özel yanıt üretebilir.
 */
function fakeAgent(handler: (msg: JsonMsg, send: (obj: unknown) => void) => void) {
  const incoming: string[] = [];
  const waiters: Array<(l: string) => void> = [];
  let closed = false;
  const send = (obj: unknown) => push(obj);
  function push(obj: unknown) {
    const line = typeof obj === 'string' ? obj : JSON.stringify(obj);
    const w = waiters.shift();
    if (w) w(line);
    else incoming.push(line);
  }
  const transport: AcpTransport = {
    async send(text) {
      const msg = JSON.parse(text) as JsonMsg;
      handler(msg, send);
    },
    async read() {
      if (incoming.length > 0) return incoming.shift() as string;
      if (closed) throw new Error('akış kapandı');
      return new Promise<string>((resolve, reject) => {
        waiters.push((l) => {
          if (l === '\u0000CLOSE') reject(new Error('akış kapandı'));
          else resolve(l);
        });
      });
    },
    async close() {
      closed = true;
      while (waiters.length > 0) waiters.shift()?.('\u0000CLOSE');
    },
  };
  return { transport, push, send };
}

interface JsonMsg {
  jsonrpc?: string;
  id?: number | string;
  method?: string;
  params?: unknown;
  result?: unknown;
  error?: unknown;
}

/** `transport.close` çağrı sayacı — el sıkışma temizliği testleri için. */
function countCloses(transport: AcpTransport): () => number {
  let n = 0;
  const original = transport.close.bind(transport);
  transport.close = async () => {
    n += 1;
    await original();
  };
  return () => n;
}

const INC: AcpHostImpl = {
  async readFile() {
    return { content: 'dosya içeriği' };
  },
  async writeFile() {},
  async exec() {
    return { output: '', exitCode: 0, truncated: false, cancelled: false, timedOut: false };
  },
  async cancelExec() {},
};

/** Standart sahte ajan: initialize → session/new → session/prompt. */
function standardAgent(extra?: (msg: JsonMsg, send: (o: unknown) => void) => boolean) {
  return fakeAgent((msg, send) => {
    if (extra?.(msg, send)) return;
    if (msg.method === 'initialize') {
      send({
        jsonrpc: '2.0',
        id: msg.id,
        result: {
          protocolVersion: 1,
          agentCapabilities: { loadSession: true },
          agentInfo: { name: 'fake', version: '0.1', title: 'Sahte Ajan' },
        },
      });
      return;
    }
    if (msg.method === 'session/new') {
      send({ jsonrpc: '2.0', id: msg.id, result: { sessionId: 'sess-1' } });
      return;
    }
    if (msg.method === 'session/prompt') {
      // Metin akışı + araç çağrısı yayınla, sonra tura 'end_turn' ile bitir.
      send({
        jsonrpc: '2.0',
        method: 'session/update',
        params: {
          sessionId: 'sess-1',
          update: {
            sessionUpdate: 'agent_message_chunk',
            content: { type: 'text', text: 'Merha' },
          },
        },
      });
      send({
        jsonrpc: '2.0',
        method: 'session/update',
        params: {
          sessionId: 'sess-1',
          update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'ba' } },
        },
      });
      send({
        jsonrpc: '2.0',
        method: 'session/update',
        params: {
          sessionId: 'sess-1',
          update: {
            sessionUpdate: 'tool_call',
            toolCallId: 't1',
            title: 'Dosya oku',
            kind: 'read',
            status: 'in_progress',
          },
        },
      });
      send({
        jsonrpc: '2.0',
        method: 'session/update',
        params: {
          sessionId: 'sess-1',
          update: { sessionUpdate: 'tool_call_update', toolCallId: 't1', status: 'completed' },
        },
      });
      send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn' } });
      return;
    }
    if (msg.method === 'session/cancel') return;
  });
}

describe('openAcpSession — el sıkışma ve oturum', () => {
  it('initialize + session/new yapar ve ajan bilgisini döndürür', async () => {
    const agent = standardAgent();
    const events: AcpSessionEvent[] = [];
    const session = await openAcpSession({
      command: 'fake',
      cwd: '/work/proje',
      approvalMode: 'manual',
      transport: agent.transport,
      hostImpl: INC,
      onEvent: (e) => events.push(e),
    });
    expect(session.sessionId).toBe('sess-1');
    expect(session.agentName).toBe('Sahte Ajan');
    expect(session.agentVersion).toBe('0.1');
    expect(session.capabilities).toEqual({ loadSession: true });
    await session.dispose();
  });

  it('prompt akışını olaylara çevirir', async () => {
    const agent = standardAgent();
    const events: AcpSessionEvent[] = [];
    const session = await openAcpSession({
      command: 'fake',
      cwd: '/work/proje',
      approvalMode: 'manual',
      transport: agent.transport,
      hostImpl: INC,
      onEvent: (e) => events.push(e),
    });
    const res = await session.prompt('merhaba');
    expect(res).toEqual({ stopReason: 'end_turn' });
    const kinds = events.map((e) => e.k);
    expect(kinds).toContain('user_message');
    expect(kinds).toContain('agent_message');
    expect(kinds).toContain('tool_call');
    expect(kinds).toContain('tool_call_update');
    expect(kinds).toContain('prompt_done');
    // Metin parçaları birleşir.
    const text = events
      .filter((e): e is Extract<AcpSessionEvent, { k: 'agent_message' }> => e.k === 'agent_message')
      .map((e) => e.delta)
      .join('');
    expect(text).toBe('Merhaba');
    await session.dispose();
  });

  it('ajanın bilinmeyen protokol sürümü uyarı olayı üretir, oturum yine açılır', async () => {
    const agent = fakeAgent((msg, send) => {
      if (msg.method === 'initialize') {
        send({
          jsonrpc: '2.0',
          id: msg.id,
          result: { protocolVersion: 2, agentInfo: { name: 'f', version: '1' } },
        });
        return;
      }
      if (msg.method === 'session/new') {
        send({ jsonrpc: '2.0', id: msg.id, result: { sessionId: 's2' } });
        return;
      }
    });
    const events: AcpSessionEvent[] = [];
    const session = await openAcpSession({
      command: 'fake',
      cwd: '/work/proje',
      approvalMode: 'manual',
      transport: agent.transport,
      hostImpl: INC,
      onEvent: (e) => events.push(e),
    });
    expect(session.sessionId).toBe('s2');
    expect(events.some((e) => e.k === 'notice')).toBe(true);
    await session.dispose();
  });

  it('session/new hatası oturumu düşürür ve transportu kapatır', async () => {
    const agent = fakeAgent((msg, send) => {
      if (msg.method === 'initialize') {
        send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1 } });
        return;
      }
      if (msg.method === 'session/new') {
        send({ jsonrpc: '2.0', id: msg.id, error: { code: -32603, message: 'oturum açılamadı' } });
        return;
      }
    });
    const closed = countCloses(agent.transport);
    await expect(
      openAcpSession({
        command: 'fake',
        cwd: '/work/proje',
        approvalMode: 'manual',
        transport: agent.transport,
        hostImpl: INC,
        onEvent: () => {},
      }),
    ).rejects.toThrow(/oturum açılamadı/);
    // Ajan süreci/okuma kanalı sızmasın: el sıkışma hatası transportu kapatır.
    expect(closed()).toBeGreaterThan(0);
  });

  it('session/new yanıtı bozuksa oturum düşer ve transport kapanır', async () => {
    const agent = fakeAgent((msg, send) => {
      if (msg.method === 'initialize') {
        send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1 } });
        return;
      }
      if (msg.method === 'session/new') {
        // sessionId alanı yok → parseSessionNewResult fırlatır.
        send({ jsonrpc: '2.0', id: msg.id, result: {} });
        return;
      }
    });
    const closed = countCloses(agent.transport);
    await expect(
      openAcpSession({
        command: 'fake',
        cwd: '/work/proje',
        approvalMode: 'manual',
        transport: agent.transport,
        hostImpl: INC,
        onEvent: () => {},
      }),
    ).rejects.toThrow();
    expect(closed()).toBeGreaterThan(0);
  });
});

describe('openAcpSession — izin akışı', () => {
  const permReq = {
    sessionId: 'sess-1',
    toolCall: { toolCallId: 't1', title: 'Dosya yaz', kind: 'edit' },
    options: [
      { optionId: 'allow', name: 'İzin ver', kind: 'allow_once' },
      { optionId: 'reject', name: 'Reddet', kind: 'reject_once' },
    ],
  };

  /** Prompt sırasında ajanın izin istediği sahte ajan. */
  function permissionAgent() {
    return fakeAgent((msg, send) => {
      if (msg.method === 'initialize') {
        send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1 } });
        return;
      }
      if (msg.method === 'session/new') {
        send({ jsonrpc: '2.0', id: msg.id, result: { sessionId: 'sess-1' } });
        return;
      }
      if (msg.method === 'session/prompt') {
        // Ajan istemciden izin ister (ajan-yönlü istek, kendi id'si).
        send({
          jsonrpc: '2.0',
          id: 9001,
          method: 'session/request_permission',
          params: permReq,
        });
        return;
      }
    });
  }

  it('manual modda kullanıcı kararı istenir ve yanıt ajana iletilir', async () => {
    const agent = permissionAgent();
    const events: AcpSessionEvent[] = [];
    const session = await openAcpSession({
      command: 'fake',
      cwd: '/work/proje',
      approvalMode: 'manual',
      transport: agent.transport,
      hostImpl: INC,
      onEvent: (e) => events.push(e),
      requestPermission: async () => 'allow',
    });

    // Prompt'u başlat; ajan izin isteyince `requestPermission` 'allow' döner.
    let sentReply: string | null = null;
    let promptId: number | string | undefined;
    const originalSend = agent.transport.send;
    agent.transport.send = async (text) => {
      const parsed = JSON.parse(text) as JsonMsg;
      if (parsed.method === 'session/prompt') {
        promptId = parsed.id;
        return originalSend(text);
      }
      if (parsed.id === 9001) {
        sentReply = JSON.stringify(parsed.result);
        // İzin yanıtı geldikten sonra prompt yanıtını tamamla.
        agent.push({ jsonrpc: '2.0', id: promptId, result: { stopReason: 'end_turn' } });
        return;
      }
      return originalSend(text);
    };

    const p = session.prompt('bir şey yap');
    await p;
    expect(sentReply).toBe(JSON.stringify({ outcome: 'selected', optionId: 'allow' }));
    expect(events.some((e) => e.k === 'permission')).toBe(true);
    expect(events.some((e) => e.k === 'permission_resolved' && e.optionId === 'allow')).toBe(true);
    await session.dispose();
  });

  it('auto-edit modda kullanıcıya sormadan onaylanır', async () => {
    const agent = permissionAgent();
    let asked = false;
    let reply: string | null = null;
    const session = await openAcpSession({
      command: 'fake',
      cwd: '/work/proje',
      approvalMode: 'auto-edit',
      transport: agent.transport,
      hostImpl: INC,
      onEvent: () => {},
      requestPermission: async () => {
        asked = true;
        return 'reject';
      },
    });
    let promptId: number | string | undefined;
    const originalSend = agent.transport.send;
    agent.transport.send = async (text) => {
      const parsed = JSON.parse(text) as JsonMsg;
      if (parsed.method === 'session/prompt') {
        promptId = parsed.id;
        return originalSend(text);
      }
      if (parsed.id === 9001) {
        reply = JSON.stringify(parsed.result);
        agent.push({ jsonrpc: '2.0', id: promptId, result: { stopReason: 'end_turn' } });
        return;
      }
      return originalSend(text);
    };
    await session.prompt('yaz');
    expect(asked).toBe(false);
    expect(reply).toBe(JSON.stringify({ outcome: 'selected', optionId: 'allow' }));
    await session.dispose();
  });

  it('kullanıcı reddederse iptal sonucu döner', async () => {
    const agent = permissionAgent();
    let reply: string | null = null;
    const session = await openAcpSession({
      command: 'fake',
      cwd: '/work/proje',
      approvalMode: 'manual',
      transport: agent.transport,
      hostImpl: INC,
      onEvent: () => {},
      requestPermission: async () => 'reject',
    });
    let promptId: number | string | undefined;
    const originalSend = agent.transport.send;
    agent.transport.send = async (text) => {
      const parsed = JSON.parse(text) as JsonMsg;
      if (parsed.method === 'session/prompt') {
        promptId = parsed.id;
        return originalSend(text);
      }
      if (parsed.id === 9001) {
        reply = JSON.stringify(parsed.result);
        agent.push({ jsonrpc: '2.0', id: promptId, result: { stopReason: 'cancelled' } });
        return;
      }
      return originalSend(text);
    };
    await session.prompt('yaz');
    expect(reply).toBe(JSON.stringify({ outcome: 'selected', optionId: 'reject' }));
    await session.dispose();
  });

  it('requestPermission verilmezse iptal yanıtı gider', async () => {
    const agent = permissionAgent();
    let reply: string | null = null;
    const session = await openAcpSession({
      command: 'fake',
      cwd: '/work/proje',
      approvalMode: 'manual',
      transport: agent.transport,
      hostImpl: INC,
      onEvent: () => {},
    });
    let promptId: number | string | undefined;
    const originalSend = agent.transport.send;
    agent.transport.send = async (text) => {
      const parsed = JSON.parse(text) as JsonMsg;
      if (parsed.method === 'session/prompt') {
        promptId = parsed.id;
        return originalSend(text);
      }
      if (parsed.id === 9001) {
        reply = JSON.stringify(parsed.result);
        agent.push({ jsonrpc: '2.0', id: promptId, result: { stopReason: 'cancelled' } });
        return;
      }
      return originalSend(text);
    };
    await session.prompt('yaz');
    expect(reply).toBe(JSON.stringify({ outcome: 'cancelled' }));
    await session.dispose();
  });
});

describe('openAcpSession — ajanın fs istekleri', () => {
  it('ajan fs/read_text_file istediğinde host cevap verir', async () => {
    const agent = fakeAgent((msg, send) => {
      if (msg.method === 'initialize') {
        send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1 } });
        return;
      }
      if (msg.method === 'session/new') {
        send({ jsonrpc: '2.0', id: msg.id, result: { sessionId: 's' } });
        return;
      }
      if (msg.method === 'session/prompt') {
        send({
          jsonrpc: '2.0',
          id: 501,
          method: 'fs/read_text_file',
          params: { sessionId: 's', path: '/work/proje/a.ts' },
        });
        return;
      }
    });
    const session = await openAcpSession({
      command: 'fake',
      cwd: '/work/proje',
      approvalMode: 'manual',
      transport: agent.transport,
      hostImpl: INC,
      onEvent: () => {},
    });
    let fsReply: string | null = null;
    let promptId: number | string | undefined;
    const originalSend = agent.transport.send;
    agent.transport.send = async (text) => {
      const parsed = JSON.parse(text) as JsonMsg;
      if (parsed.method === 'session/prompt') {
        promptId = parsed.id;
        return originalSend(text);
      }
      if (parsed.id === 501) {
        fsReply = JSON.stringify(parsed.result);
        agent.push({ jsonrpc: '2.0', id: promptId, result: { stopReason: 'end_turn' } });
        return;
      }
      return originalSend(text);
    };
    await session.prompt('oku');
    expect(fsReply).toBe(JSON.stringify({ content: 'dosya içeriği' }));
    await session.dispose();
  });

  it('jail dışı fs isteği error yanıtı alır', async () => {
    const agent = fakeAgent((msg, send) => {
      if (msg.method === 'initialize') {
        send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1 } });
        return;
      }
      if (msg.method === 'session/new') {
        send({ jsonrpc: '2.0', id: msg.id, result: { sessionId: 's' } });
        return;
      }
      if (msg.method === 'session/prompt') {
        send({
          jsonrpc: '2.0',
          id: 502,
          method: 'fs/read_text_file',
          params: { sessionId: 's', path: '/etc/passwd' },
        });
        return;
      }
    });
    const session = await openAcpSession({
      command: 'fake',
      cwd: '/work/proje',
      approvalMode: 'manual',
      transport: agent.transport,
      hostImpl: INC,
      onEvent: () => {},
    });
    let gotError = false;
    let promptId: number | string | undefined;
    const originalSend = agent.transport.send;
    agent.transport.send = async (text) => {
      const parsed = JSON.parse(text) as JsonMsg;
      if (parsed.method === 'session/prompt') {
        promptId = parsed.id;
        return originalSend(text);
      }
      if (parsed.id === 502) {
        gotError = !!parsed.error;
        agent.push({ jsonrpc: '2.0', id: promptId, result: { stopReason: 'end_turn' } });
        return;
      }
      return originalSend(text);
    };
    await session.prompt('oku');
    expect(gotError).toBe(true);
    await session.dispose();
  });

  /** Prompt sırasında `fs/write_text_file` isteyen sahte ajan. */
  function writeRequestAgent() {
    return fakeAgent((msg, send) => {
      if (msg.method === 'initialize') {
        send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1 } });
        return;
      }
      if (msg.method === 'session/new') {
        send({ jsonrpc: '2.0', id: msg.id, result: { sessionId: 's' } });
        return;
      }
      if (msg.method === 'session/prompt') {
        send({
          jsonrpc: '2.0',
          id: 503,
          method: 'fs/write_text_file',
          params: { sessionId: 's', path: '/work/proje/src/a.ts', content: 'yeni içerik' },
        });
        return;
      }
    });
  }

  /** Ajanın 503 numaralı fs yanıtını yakalar; sonra turu kapatır. */
  function captureWriteReply(agent: ReturnType<typeof fakeAgent>): {
    reply: () => string | null;
    error: () => unknown;
  } {
    let reply: string | null = null;
    let error: unknown = null;
    let promptId: number | string | undefined;
    const originalSend = agent.transport.send;
    agent.transport.send = async (text) => {
      const parsed = JSON.parse(text) as JsonMsg;
      if (parsed.method === 'session/prompt') {
        promptId = parsed.id;
        return originalSend(text);
      }
      if (parsed.id === 503) {
        if (parsed.error) error = parsed.error;
        reply = JSON.stringify(parsed.result);
        agent.push({ jsonrpc: '2.0', id: promptId, result: { stopReason: 'end_turn' } });
        return;
      }
      return originalSend(text);
    };
    return { reply: () => reply, error: () => error };
  }

  it('auto-read: ajan fs/write_text_file isterse hata alır, dosya yazılmaz', async () => {
    const agent = writeRequestAgent();
    let writeCalls = 0;
    const session = await openAcpSession({
      command: 'fake',
      cwd: '/work/proje',
      approvalMode: 'auto-read',
      transport: agent.transport,
      hostImpl: {
        ...INC,
        async writeFile() {
          writeCalls += 1;
        },
      },
      onEvent: () => {},
    });
    const captured = captureWriteReply(agent);
    await session.prompt('yaz');
    expect(captured.error()).toBeTruthy();
    expect(writeCalls).toBe(0);
    await session.dispose();
  });

  it('manual: kullanıcı onaylarsa fs/write_text_file yazılır', async () => {
    const agent = writeRequestAgent();
    let written: { rel?: string; content?: string } = {};
    const session = await openAcpSession({
      command: 'fake',
      cwd: '/work/proje',
      approvalMode: 'manual',
      transport: agent.transport,
      hostImpl: {
        ...INC,
        async writeFile(rel, content) {
          written = { rel, content };
        },
      },
      requestPermission: async () => 'allow',
      onEvent: () => {},
    });
    const captured = captureWriteReply(agent);
    await session.prompt('yaz');
    expect(captured.error()).toBeNull();
    expect(written).toEqual({ rel: 'src/a.ts', content: 'yeni içerik' });
    await session.dispose();
  });

  it('manual: kullanıcı reddederse fs/write_text_file yazılmaz', async () => {
    const agent = writeRequestAgent();
    let writeCalls = 0;
    const session = await openAcpSession({
      command: 'fake',
      cwd: '/work/proje',
      approvalMode: 'manual',
      transport: agent.transport,
      hostImpl: {
        ...INC,
        async writeFile() {
          writeCalls += 1;
        },
      },
      requestPermission: async () => null,
      onEvent: () => {},
    });
    const captured = captureWriteReply(agent);
    await session.prompt('yaz');
    expect(captured.error()).toBeTruthy();
    expect(writeCalls).toBe(0);
    await session.dispose();
  });
});

describe('openAcpSession — komut kademesi (commandPolicy)', () => {
  const permExecReq = {
    sessionId: 'sess-1',
    toolCall: { toolCallId: 't1', title: 'npm test', kind: 'execute' },
    options: [
      { optionId: 'allow', name: 'İzin ver', kind: 'allow_once' },
      { optionId: 'reject', name: 'Reddet', kind: 'reject_once' },
    ],
  };

  /** Prompt sırasında `execute` izni isteyen sahte ajan. */
  function execPermissionAgent() {
    return fakeAgent((msg, send) => {
      if (msg.method === 'initialize') {
        send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1 } });
        return;
      }
      if (msg.method === 'session/new') {
        send({ jsonrpc: '2.0', id: msg.id, result: { sessionId: 'sess-1' } });
        return;
      }
      if (msg.method === 'session/prompt') {
        send({
          jsonrpc: '2.0',
          id: 9101,
          method: 'session/request_permission',
          params: permExecReq,
        });
      }
    });
  }

  async function runExecPermission(commandPolicy: CommandPolicy): Promise<string | null> {
    const agent = execPermissionAgent();
    let reply: string | null = null;
    const session = await openAcpSession({
      command: 'fake',
      cwd: '/work/proje',
      approvalMode: 'auto-edit',
      commandPolicy,
      transport: agent.transport,
      hostImpl: INC,
      onEvent: () => {},
    });
    let promptId: number | string | undefined;
    const originalSend = agent.transport.send;
    agent.transport.send = async (text) => {
      const parsed = JSON.parse(text) as JsonMsg;
      if (parsed.method === 'session/prompt') {
        promptId = parsed.id;
        return originalSend(text);
      }
      if (parsed.id === 9101) {
        reply = JSON.stringify(parsed.result);
        agent.push({ jsonrpc: '2.0', id: promptId, result: { stopReason: 'end_turn' } });
        return;
      }
      return originalSend(text);
    };
    await session.prompt('komut çalıştır');
    await session.dispose();
    return reply;
  }

  it('`off`/`readonly`: execute izni otomatik onaylanmaz (iptal)', async () => {
    for (const policy of ['off', 'readonly'] as const) {
      expect(await runExecPermission(policy)).toBe(JSON.stringify({ outcome: 'cancelled' }));
    }
  });

  it('`ask`: auto-edit execute çağrısını yine otomatik onaylar', async () => {
    expect(await runExecPermission('ask')).toBe(
      JSON.stringify({ outcome: 'selected', optionId: 'allow' }),
    );
  });

  it('`off` kademesi terminal isteklerini de reddeder', async () => {
    const agent = fakeAgent((msg, send) => {
      if (msg.method === 'initialize') {
        send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1 } });
        return;
      }
      if (msg.method === 'session/new') {
        send({ jsonrpc: '2.0', id: msg.id, result: { sessionId: 'sess-1' } });
        return;
      }
      if (msg.method === 'session/prompt') {
        send({
          jsonrpc: '2.0',
          id: 9201,
          method: 'terminal/create',
          params: { sessionId: 'sess-1', command: 'ls', args: [] },
        });
      }
    });
    const session = await openAcpSession({
      command: 'fake',
      cwd: '/work/proje',
      approvalMode: 'manual',
      commandPolicy: 'off',
      transport: agent.transport,
      hostImpl: INC,
      onEvent: () => {},
    });
    let gotError = false;
    let promptId: number | string | undefined;
    const originalSend = agent.transport.send;
    agent.transport.send = async (text) => {
      const parsed = JSON.parse(text) as JsonMsg;
      if (parsed.method === 'session/prompt') {
        promptId = parsed.id;
        return originalSend(text);
      }
      if (parsed.id === 9201) {
        gotError = !!parsed.error;
        agent.push({ jsonrpc: '2.0', id: promptId, result: { stopReason: 'end_turn' } });
        return;
      }
      return originalSend(text);
    };
    await session.prompt('ls');
    expect(gotError).toBe(true);
    await session.dispose();
  });
});

describe('openAcpSession — cancel ve dispose', () => {
  it('cancel session/cancel bildirimi gönderir', async () => {
    const agent = standardAgent();
    const sent: string[] = [];
    const originalSend = agent.transport.send;
    agent.transport.send = async (text) => {
      sent.push(text);
      return originalSend(text);
    };
    const session = await openAcpSession({
      command: 'fake',
      cwd: '/work/proje',
      approvalMode: 'manual',
      transport: agent.transport,
      hostImpl: INC,
      onEvent: () => {},
    });
    await session.cancel();
    expect(sent.some((s) => s.includes('session/cancel'))).toBe(true);
    await session.dispose();
  });

  it('dispose sonrası prompt reddedilir', async () => {
    const agent = standardAgent();
    const session = await openAcpSession({
      command: 'fake',
      cwd: '/work/proje',
      approvalMode: 'manual',
      transport: agent.transport,
      hostImpl: INC,
      onEvent: () => {},
    });
    await session.dispose();
    await expect(session.prompt('x')).rejects.toThrow(/kapalı/);
  });

  it('transport kapılınca closed olayı yayınlanır', async () => {
    const agent = standardAgent();
    const events: AcpSessionEvent[] = [];
    const session = await openAcpSession({
      command: 'fake',
      cwd: '/work/proje',
      approvalMode: 'manual',
      transport: agent.transport,
      hostImpl: INC,
      onEvent: (e) => events.push(e),
    });
    await agent.transport.close();
    await new Promise((r) => setTimeout(r, 5));
    expect(events.some((e) => e.k === 'closed')).toBe(true);
    await session.dispose();
  });
});
