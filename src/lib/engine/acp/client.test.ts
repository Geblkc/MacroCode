import { describe, expect, it, vi } from 'vitest';
import { AcpClient, type AcpTransport } from './client';

/**
 * Bellek-içi sahte transport: `push()` ile istemciye satır beslenir, `sent`
 * istemcinin gönderdiklerini biriktirir. `read()` sırayla tüketir.
 */
function fakeTransport() {
  const incoming: string[] = [];
  const waiters: Array<(line: string) => void> = [];
  const sent: string[] = [];
  let closed = false;
  const transport: AcpTransport = {
    async send(text) {
      sent.push(text);
    },
    async read() {
      if (incoming.length > 0) return incoming.shift() as string;
      if (closed) throw new Error('akış kapandı');
      return new Promise<string>((resolve, reject) => {
        waiters.push((line) => {
          if (line === '\u0000CLOSE') reject(new Error('akış kapandı'));
          else resolve(line);
        });
      });
    },
    async close() {
      closed = true;
      while (waiters.length > 0) waiters.shift()?.('\u0000CLOSE');
    },
  };
  function push(obj: unknown) {
    const line = typeof obj === 'string' ? obj : JSON.stringify(obj);
    const waiter = waiters.shift();
    if (waiter) waiter(line);
    else incoming.push(line);
  }
  return { transport, sent, push, closeAll: () => transport.close() };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

describe('AcpClient — istek/yanıt', () => {
  it('istek gönderir, yanıtı eşleştirip döndürür', async () => {
    const ft = fakeTransport();
    const client = new AcpClient(ft.transport, { timeoutMs: 1000 });
    client.start();
    const p = client.request('initialize', { protocolVersion: 1 });
    await flush();
    expect(JSON.parse(ft.sent[0])).toEqual({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: 1 },
    });
    ft.push({ jsonrpc: '2.0', id: 1, result: { protocolVersion: 1 } });
    await expect(p).resolves.toEqual({ protocolVersion: 1 });
    await client.close();
  });

  it('JSON-RPC hatasını AcpError olarak reddeder', async () => {
    const ft = fakeTransport();
    const client = new AcpClient(ft.transport);
    client.start();
    const p = client.request('session/new', {});
    await flush();
    ft.push({ jsonrpc: '2.0', id: 1, error: { code: -32603, message: 'patladı' } });
    await expect(p).rejects.toMatchObject({ message: 'patladı', code: -32603 });
    await client.close();
  });

  it('zaman aşımı isteği reddeder', async () => {
    const ft = fakeTransport();
    const client = new AcpClient(ft.transport, { timeoutMs: 20 });
    client.start();
    await expect(client.request('session/prompt', {})).rejects.toThrow(/zaman aşımı/);
    await client.close();
  });

  it('bildirim gönderir, yanıt beklemez', async () => {
    const ft = fakeTransport();
    const client = new AcpClient(ft.transport);
    client.start();
    await client.notify('session/cancel', { sessionId: 's' });
    expect(JSON.parse(ft.sent[0])).toEqual({
      jsonrpc: '2.0',
      method: 'session/cancel',
      params: { sessionId: 's' },
    });
    await client.close();
  });
});

describe('AcpClient — ajan-yönlü istekler (tam çift yönlü)', () => {
  it('kayıtlı işleyiciyi çağırıp sonucu yanıt olarak gönderir', async () => {
    const ft = fakeTransport();
    const client = new AcpClient(ft.transport);
    const handler = vi.fn(async (params: unknown) => ({ ok: params }));
    client.setRequestHandler('fs/read_text_file', handler);
    client.start();

    ft.push({
      jsonrpc: '2.0',
      id: 77,
      method: 'fs/read_text_file',
      params: { sessionId: 's', path: '/r/a.ts' },
    });
    await flush();
    expect(handler).toHaveBeenCalledWith({ sessionId: 's', path: '/r/a.ts' });
    const reply = JSON.parse(ft.sent.find((s) => s.includes('77')) as string);
    expect(reply).toEqual({
      jsonrpc: '2.0',
      id: 77,
      result: { ok: { sessionId: 's', path: '/r/a.ts' } },
    });
    await client.close();
  });

  it('işleyici yoksa methodNotFound hata yanıtı gönderir', async () => {
    const ft = fakeTransport();
    const client = new AcpClient(ft.transport);
    client.start();
    ft.push({ jsonrpc: '2.0', id: 5, method: 'bilinmeyen/istek', params: {} });
    await flush();
    const reply = JSON.parse(ft.sent.find((s) => s.includes('"id":5')) as string);
    expect(reply.error.code).toBe(-32601);
    await client.close();
  });

  it('işleyici hatası error yanıtına dönüşür', async () => {
    const ft = fakeTransport();
    const client = new AcpClient(ft.transport);
    client.setRequestHandler('fs/write_text_file', async () => {
      throw new Error('jail dışı');
    });
    client.start();
    ft.push({ jsonrpc: '2.0', id: 6, method: 'fs/write_text_file', params: {} });
    await flush();
    const reply = JSON.parse(ft.sent.find((s) => s.includes('"id":6')) as string);
    expect(reply.error).toMatchObject({ code: -32603, message: 'jail dışı' });
    await client.close();
  });

  it('bildirim dinleyicisini çağırır', async () => {
    const ft = fakeTransport();
    const client = new AcpClient(ft.transport);
    const heard: unknown[] = [];
    client.onNotification('session/update', (p) => heard.push(p));
    client.start();
    ft.push({ jsonrpc: '2.0', method: 'session/update', params: { a: 1 } });
    await flush();
    expect(heard).toEqual([{ a: 1 }]);
    await client.close();
  });

  it('bilinmeyen bildirim yoksayılır, döngü düşmez', async () => {
    const ft = fakeTransport();
    const client = new AcpClient(ft.transport);
    const heard: unknown[] = [];
    client.onNotification('session/update', (p) => heard.push(p));
    client.start();
    ft.push({ jsonrpc: '2.0', method: 'bilinmeyen', params: {} });
    ft.push({ jsonrpc: '2.0', method: 'session/update', params: { ok: true } });
    await flush();
    expect(heard).toEqual([{ ok: true }]);
    await client.close();
  });

  it('bozuk satırlar döngüyü düşürmez', async () => {
    const ft = fakeTransport();
    const client = new AcpClient(ft.transport);
    const heard: unknown[] = [];
    client.onNotification('session/update', (p) => heard.push(p));
    client.start();
    ft.push('{bozuk json');
    ft.push('{"jsonrpc":"1.0","id":1}');
    ft.push({ jsonrpc: '2.0', method: 'session/update', params: { ok: true } });
    await flush();
    expect(heard).toEqual([{ ok: true }]);
    await client.close();
  });
});

describe('AcpClient — eşzamanlı ajan istekleri', () => {
  it('uzun süren ajan isteği bildirim/yanıt akışını bloklamaz', async () => {
    const ft = fakeTransport();
    const client = new AcpClient(ft.transport);
    let release: () => void = () => {};
    client.setRequestHandler(
      'terminal/wait_for_exit',
      () =>
        new Promise((resolve) => {
          release = () => resolve({ exitCode: 0 });
        }),
    );
    const heard: unknown[] = [];
    client.onNotification('session/update', (p) => heard.push(p));
    client.start();

    // Ajan uzun bir istek gönderir (henüz yanıtlanmadı).
    ft.push({ jsonrpc: '2.0', id: 11, method: 'terminal/wait_for_exit', params: {} });
    await flush();
    // Beklerken bildirim akmaya devam etmeli.
    ft.push({ jsonrpc: '2.0', method: 'session/update', params: { ok: 1 } });
    await flush();
    expect(heard).toEqual([{ ok: 1 }]);
    // Ayrıca istemci yanıtı da işlenebilmeli.
    const p = client.request('initialize', {});
    await flush();
    ft.push({ jsonrpc: '2.0', id: 1, result: { protocolVersion: 1 } });
    await expect(p).resolves.toEqual({ protocolVersion: 1 });

    release();
    await flush();
    const reply = JSON.parse(ft.sent.find((s) => s.includes('"id":11')) as string);
    expect(reply.result).toEqual({ exitCode: 0 });
    await client.close();
  });
});

describe('AcpClient — per-istek zaman aşımı', () => {
  it('çağıran timeoutMs: 0 verirse sınırsız bekler', async () => {
    const ft = fakeTransport();
    const client = new AcpClient(ft.transport, { timeoutMs: 10 });
    client.start();
    const p = client.request('session/prompt', {}, { timeoutMs: 0 });
    await new Promise((r) => setTimeout(r, 40));
    ft.push({ jsonrpc: '2.0', id: 1, result: { stopReason: 'end_turn' } });
    await expect(p).resolves.toEqual({ stopReason: 'end_turn' });
    await client.close();
  });

  it('abortPending sonrası gecikmeli yanıt yutulur (çökme/sızıntı yok)', async () => {
    const ft = fakeTransport();
    const client = new AcpClient(ft.transport);
    client.start();
    const prompt = client.request('session/prompt', {});
    await flush();
    client.abortPending('session/prompt', 'iptal');
    await expect(prompt).rejects.toThrow(/iptal/);
    // Ajan yine de geç yanıt gönderir — bilinmeyen id sessizce yutulmalı.
    ft.push({ jsonrpc: '2.0', id: 1, result: { stopReason: 'end_turn' } });
    await flush();
    // Döngü hâlâ canlı: yeni bir istek yanıtlanabilmeli.
    const next = client.request('initialize', {});
    await flush();
    ft.push({ jsonrpc: '2.0', id: 2, result: { protocolVersion: 1 } });
    await expect(next).resolves.toEqual({ protocolVersion: 1 });
    await client.close();
  });

  it('abortPending yalnızca hedef metodu reddeder', async () => {
    const ft = fakeTransport();
    const client = new AcpClient(ft.transport);
    client.start();
    const prompt = client.request('session/prompt', {});
    const other = client.request('initialize', {});
    await flush();
    expect(client.abortPending('session/prompt', 'iptal')).toBe(1);
    await expect(prompt).rejects.toThrow(/iptal/);
    ft.push({ jsonrpc: '2.0', id: 2, result: { protocolVersion: 1 } });
    await expect(other).resolves.toEqual({ protocolVersion: 1 });
    await client.close();
  });
});

describe('AcpClient — kapanış', () => {
  it('okuma döngüsü kapanınca bekleyen çağrılar reddedilir', async () => {
    const ft = fakeTransport();
    const client = new AcpClient(ft.transport);
    client.start();
    const pending = client.request('session/prompt', {});
    await flush();
    await ft.closeAll();
    await expect(pending).rejects.toThrow(/kapandı/);
    await client.close();
  });

  it('kapanış dinleyicileri çağrılır', async () => {
    const ft = fakeTransport();
    const client = new AcpClient(ft.transport);
    const reasons: string[] = [];
    client.onClose((e) => reasons.push(e.message));
    client.start();
    await ft.closeAll();
    await flush();
    expect(reasons.length).toBeGreaterThan(0);
    await client.close();
  });

  it('kapalı istemciye istek hemen reddedilir', async () => {
    const ft = fakeTransport();
    const client = new AcpClient(ft.transport);
    await client.close();
    await expect(client.request('initialize', {})).rejects.toThrow(/kapalı/);
  });

  it('close iki kez çağrılması zararsızdır', async () => {
    const ft = fakeTransport();
    const client = new AcpClient(ft.transport);
    await client.close();
    await client.close();
  });
});
