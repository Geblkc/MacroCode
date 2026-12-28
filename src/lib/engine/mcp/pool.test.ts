import { describe, expect, it } from 'vitest';
import {
  MCP_POOL_IDLE_TIMEOUT_MS,
  closeMcpPool,
  configureMcp,
  mcpBudgetSnapshot,
  mcpToolBudget,
  mcpToolsForAgent,
  peekMcpToolTokens,
  pruneMcpPool,
  runMcpTool,
  sweepIdleMcpPool,
} from './pool';
import type { McpTransport } from './client';
import type { McpServerConfig } from '../../../types';

/**
 * Faz A test transport'u: `initialize` + `tools/list` sabit yanıt verir.
 * Bilinmeyen method hata fırlatır (beklenmeyen çağrı sessizce geçmesin).
 */
function scriptedTransport(tools: Array<{ name: string; description?: string }>): McpTransport {
  const outbox: string[] = [];
  return {
    async send(text: string): Promise<void> {
      outbox.push(text);
    },
    async read(): Promise<string> {
      const req = JSON.parse(outbox[outbox.length - 1]) as { id: number | string; method: string };
      if (req.method === 'initialize') {
        return JSON.stringify({
          jsonrpc: '2.0',
          id: req.id,
          result: { protocolVersion: '2024-11-05', serverInfo: { name: 'test' } },
        });
      }
      if (req.method === 'tools/list') {
        return JSON.stringify({
          jsonrpc: '2.0',
          id: req.id,
          result: {
            tools: tools.map((t, i) => ({
              name: t.name,
              description: t.description ?? `araç ${i}`,
              inputSchema: {
                type: 'object',
                properties: {
                  q: { type: 'string', description: 'sorgu' },
                  limit: { type: 'number' },
                },
              },
            })),
          },
        });
      }
      throw new Error(`beklenmeyen method: ${req.method}`);
    },
    async close(): Promise<void> {},
  };
}

function server(over: Partial<McpServerConfig> = {}): McpServerConfig {
  return {
    id: 'mcp_buyuk',
    name: 'büyük',
    transport: 'http',
    url: 'http://127.0.0.1:9/mcp',
    enabled: true,
    allowedTools: null,
    ...over,
  };
}

describe('Faz 5 — MCP havuzu', () => {
  it('sunucu yoksa boş liste, bilinmeyen çağrı hata verir', async () => {
    configureMcp({ servers: [], secrets: {} });
    await expect(mcpToolsForAgent()).resolves.toEqual([]);
    await expect(runMcpTool({ id: 'c', name: 'mcp:yok:oku', args: {} })).rejects.toThrow(
      /yok\/kapalı/,
    );
    await expect(runMcpTool({ id: 'c', name: 'bozuk-ad', args: {} })).rejects.toThrow(
      /bozuk mcp adı/,
    );
    await closeMcpPool();
  });

  it('kapalı sunucu atlanır, izin filtresi korunur', async () => {
    configureMcp({
      servers: [
        {
          id: 'mcp_kapali',
          name: 'kapalı',
          transport: 'http',
          url: 'http://127.0.0.1:9/mcp',
          enabled: false,
          allowedTools: null,
        },
      ],
      secrets: {},
    });
    await expect(mcpToolsForAgent()).resolves.toEqual([]);
    await expect(runMcpTool({ id: 'c', name: 'mcp:mcp_kapali:oku', args: {} })).rejects.toThrow(
      /yok\/kapalı/,
    );
    await closeMcpPool();
  });

  it('ulaşılamaz sunucu listeyi kırmaz (boş döner)', async () => {
    configureMcp({
      servers: [
        {
          id: 'mcp_olu',
          name: 'ölü',
          transport: 'http',
          url: 'http://127.0.0.1:9/mcp',
          enabled: true,
          allowedTools: null,
        },
      ],
      secrets: {},
    });
    await expect(mcpToolsForAgent()).resolves.toEqual([]);
    await expect(runMcpTool({ id: 'c', name: 'mcp:mcp_olu:oku', args: {} })).rejects.toThrow(
      /bağlanamadı/,
    );
    await closeMcpPool();
  });
});

describe('Faz A — MCP tool şeması token bütçesi', () => {
  it('sunucu yokken rapor boş, peek 0', async () => {
    configureMcp({ servers: [], secrets: {} });
    const report = await mcpToolBudget();
    expect(report).toMatchObject({ total: 0, toolCount: 0, servers: [] });
    expect(peekMcpToolTokens()).toBe(0);
    await closeMcpPool();
  });

  it('kapalı/ölü sunucular rapora girmez (agent setiyle aynı)', async () => {
    configureMcp({
      servers: [
        server({ id: 'mcp_kapali', name: 'kapalı', enabled: false }),
        server({ id: 'mcp_olu', name: 'ölü' }),
      ],
      secrets: {},
    });
    const report = await mcpToolBudget();
    expect(report.servers).toEqual([]);
    expect(report.total).toBe(0);
    await closeMcpPool();
  });

  it('sunucu bazında ölçer: tool sayısı + token, maliyete göre sıralar', async () => {
    configureMcp({
      servers: [
        server({ id: 'mcp_kucuk', name: 'küçük' }),
        server({ id: 'mcp_buyuk', name: 'büyük' }),
      ],
      secrets: {},
      transportFactory: (srv) =>
        srv.id === 'mcp_buyuk'
          ? scriptedTransport([{ name: 'ara' }, { name: 'yaz' }, { name: 'sil' }])
          : scriptedTransport([{ name: 'oku' }]),
    });
    const report = await mcpToolBudget();
    expect(report.toolCount).toBe(4);
    expect(report.total).toBeGreaterThan(0);
    expect(report.servers.map((s) => s.name)).toEqual(['büyük', 'küçük']);
    expect(report.servers[0]).toMatchObject({ id: 'mcp_buyuk', toolCount: 3 });
    expect(report.servers[0].tokens).toBeGreaterThan(report.servers[1].tokens);
    // Önek kırılımı sunucu bazında ayrışır.
    expect(report.budget.byPrefix.map((p) => p.prefix)).toEqual([
      'mcp:mcp_buyuk:',
      'mcp:mcp_kucuk:',
    ]);
    // peek, ölçülen ölçümü yansıtır (cache'li).
    expect(peekMcpToolTokens()).toBe(report.total);
    await closeMcpPool();
  });

  it('izin filtresi ölçüme de uygulanır (kullanılmayan araç ödenmez)', async () => {
    configureMcp({
      servers: [server({ id: 'mcp_s', name: 's', allowedTools: ['oku'] })],
      secrets: {},
      transportFactory: () => scriptedTransport([{ name: 'oku' }, { name: 'yaz' }]),
    });
    const report = await mcpToolBudget();
    expect(report.toolCount).toBe(1);
    expect(report.servers[0].toolCount).toBe(1);
    await closeMcpPool();
  });

  it('Faz 7 (P0-A): mcpBudgetSnapshot havuzu okur, IPC atmaz', async () => {
    let spawned = 0;
    const make = (): McpTransport => {
      spawned += 1;
      return scriptedTransport([{ name: 'oku' }]);
    };
    configureMcp({
      servers: [server({ id: 'mcp_s', name: 's' })],
      secrets: {},
      transportFactory: make,
    });
    // Havuz boşken rapor boş.
    expect(mcpBudgetSnapshot()).toMatchObject({ total: 0, toolCount: 0, servers: [] });
    await mcpToolsForAgent();
    expect(spawned).toBe(1);
    const report = mcpBudgetSnapshot();
    expect(report.toolCount).toBe(1);
    expect(report.total).toBeGreaterThan(0);
    expect(report.servers[0]).toMatchObject({ id: 'mcp_s', name: 's', toolCount: 1 });
    // Ölçüm yeni bağlantı açmaz.
    expect(spawned).toBe(1);
    // Agent'ın aldığı set ile aynı ölçüm (mcpToolBudget ile eşdeğer).
    const awaited = await mcpToolBudget();
    expect(report.total).toBe(awaited.total);
    expect(report.toolCount).toBe(awaited.toolCount);
    await closeMcpPool();
  });

  it('pruneMcpPool: artık etkin olmayan sunucunun bağlantısını kapatır', async () => {
    let closed = 0;
    const make = (): McpTransport => {
      const base = scriptedTransport([{ name: 'oku' }]);
      return {
        ...base,
        async close() {
          closed += 1;
        },
      };
    };
    configureMcp({
      servers: [server({ id: 'mcp_a', name: 'a' }), server({ id: 'mcp_b', name: 'b' })],
      secrets: {},
      transportFactory: make,
    });
    // İkisini de havuza bağla.
    const tools = await mcpToolsForAgent();
    expect(tools.length).toBe(2);
    expect(closed).toBe(0);
    // Yalnız `mcp_a` etkin → `mcp_b` kapatılmalı, a havuzda kalmalı.
    await pruneMcpPool(['mcp_a']);
    expect(closed).toBe(1);
    expect(peekMcpToolTokens()).toBeGreaterThan(0);
    await closeMcpPool();
    expect(closed).toBe(2);
  });

  it('mcpToolsForAgent: listeden çıkarılan sunucuyu kapatır', async () => {
    let closed = 0;
    const make = (): McpTransport => {
      const base = scriptedTransport([{ name: 'oku' }]);
      return {
        ...base,
        async close() {
          closed += 1;
        },
      };
    };
    configureMcp({
      servers: [server({ id: 'mcp_a', name: 'a' }), server({ id: 'mcp_b', name: 'b' })],
      secrets: {},
      transportFactory: make,
    });
    await mcpToolsForAgent();
    expect(closed).toBe(0);
    // b devre dışı bırakıldı → sonraki çağrı havuzdan düşürür.
    configureMcp({
      servers: [
        server({ id: 'mcp_a', name: 'a' }),
        server({ id: 'mcp_b', name: 'b', enabled: false }),
      ],
      secrets: {},
      transportFactory: make,
    });
    const tools = await mcpToolsForAgent();
    expect(tools.length).toBe(1);
    expect(closed).toBe(1);
    await closeMcpPool();
  });
});

describe('Faz 3 — MCP havuzu kök başına', () => {
  it('iki kök ayrı bağlantı açar; A kökünün araçları B kökünde görünmez', async () => {
    const spawned: string[] = [];
    const make = (): McpTransport => {
      spawned.push('x');
      return scriptedTransport([{ name: 'oku' }]);
    };
    configureMcp({
      servers: [server({ id: 'mcp_s', name: 's' })],
      secrets: {},
      root: '/p/a',
      transportFactory: make,
    });
    configureMcp({
      servers: [server({ id: 'mcp_s', name: 's' })],
      secrets: {},
      root: '/p/b',
      transportFactory: make,
    });

    const toolsA = await mcpToolsForAgent('/p/a');
    expect(toolsA.length).toBe(1);
    expect(spawned.length).toBe(1);

    // B kökü kendi bağlantısını açar (anahtar kök içeriyor).
    const toolsB = await mcpToolsForAgent('/p/b');
    expect(toolsB.length).toBe(1);
    expect(spawned.length).toBe(2);

    // Tekrar A kökü → cache'li, yeni bağlantı yok.
    await mcpToolsForAgent('/p/a');
    expect(spawned.length).toBe(2);

    // Bütçe anlık görüntüsü kök başına ayrı: A'nın 1 aracı B'ye sayılmaz.
    expect(mcpBudgetSnapshot('/p/a').toolCount).toBe(1);
    expect(mcpBudgetSnapshot('/p/b').toolCount).toBe(1);
    await closeMcpPool();
  });

  it('bir kökün bağlantısını kapatmak diğerini etkilemez', async () => {
    const closed: string[] = [];
    const make = (tag: string) => (): McpTransport => {
      const base = scriptedTransport([{ name: 'oku' }]);
      return {
        ...base,
        async close() {
          closed.push(tag);
        },
      };
    };
    configureMcp({
      servers: [server({ id: 'mcp_s', name: 's' })],
      secrets: {},
      root: '/p/a',
      transportFactory: make('a'),
    });
    configureMcp({
      servers: [server({ id: 'mcp_s', name: 's' })],
      secrets: {},
      root: '/p/b',
      transportFactory: make('b'),
    });
    await mcpToolsForAgent('/p/a');
    await mcpToolsForAgent('/p/b');

    // Yalnız B kökünün sunucusu devre dışı: A'nın bağlantısı açık kalmalı.
    configureMcp({
      servers: [server({ id: 'mcp_s', name: 's', enabled: false })],
      secrets: {},
      root: '/p/b',
      transportFactory: make('b'),
    });
    await mcpToolsForAgent('/p/b');
    expect(closed).toEqual(['b']);
    expect(peekMcpToolTokens('/p/a')).toBeGreaterThan(0);
    expect(peekMcpToolTokens('/p/b')).toBe(0);
    await closeMcpPool();
  });

  it('pruneMcpPool sunucuyu tüm köklerden düşürür (ayarlardan kalktı)', async () => {
    let closed = 0;
    const make = (): McpTransport => {
      const base = scriptedTransport([{ name: 'oku' }]);
      return {
        ...base,
        async close() {
          closed += 1;
        },
      };
    };
    for (const root of ['/p/a', '/p/b']) {
      configureMcp({
        servers: [server({ id: 'mcp_s', name: 's' })],
        secrets: {},
        root,
        transportFactory: make,
      });
      await mcpToolsForAgent(root);
    }
    expect(closed).toBe(0);
    await pruneMcpPool([]);
    expect(closed).toBe(2);
    await closeMcpPool();
  });

  it('runMcpTool köküyle çağrılır: yanlış kökte sunucu yok/kapalı', async () => {
    configureMcp({
      servers: [server({ id: 'mcp_s', name: 's' })],
      secrets: {},
      root: '/p/a',
      transportFactory: () => scriptedTransport([{ name: 'oku' }]),
    });
    // B kökü yapılandırılmadı → sunucu yok.
    await expect(runMcpTool({ id: 'c', name: 'mcp:mcp_s:oku', args: {} }, '/p/b')).rejects.toThrow(
      /yok\/kapalı/,
    );
    // A kökünde çağrı listeyi kullanır (aracı çalıştırma scripted transport'ta
    // hata verir; en azından "yok/kapalı" demediğini doğruluyoruz).
    await expect(
      runMcpTool({ id: 'c', name: 'mcp:mcp_s:oku', args: {} }, '/p/a'),
    ).rejects.not.toThrow(/yok\/kapalı/);
    await closeMcpPool();
  });

  it('kök verilmezse son yapılandırılan köke düşer (eski imza korunur)', async () => {
    let spawned = 0;
    const make = (): McpTransport => {
      spawned += 1;
      return scriptedTransport([{ name: 'oku' }]);
    };
    configureMcp({
      servers: [server({ id: 'mcp_s', name: 's' })],
      secrets: {},
      transportFactory: make,
      root: '/p/a',
    });
    await mcpToolsForAgent();
    expect(spawned).toBe(1);
    // Parametresiz anlık görüntü son köke bakar.
    expect(mcpBudgetSnapshot().toolCount).toBe(1);
    await closeMcpPool();
  });

  it('kök eşleşmesi sonek değil tam kök: /x/p/a ile /p/a karışmaz', async () => {
    let closed = 0;
    const make = (): McpTransport => {
      const base = scriptedTransport([{ name: 'oku' }]);
      return {
        ...base,
        async close() {
          closed += 1;
        },
      };
    };
    configureMcp({
      servers: [server({ id: 'mcp_s', name: 's' })],
      secrets: {},
      root: '/x/p/a',
      transportFactory: make,
    });
    configureMcp({
      servers: [server({ id: 'mcp_s', name: 's' })],
      secrets: {},
      root: '/p/a',
      transportFactory: make,
    });
    await mcpToolsForAgent('/x/p/a');
    await mcpToolsForAgent('/p/a');
    expect(closed).toBe(0);
    // `/p/a` kökünde sunucu devre dışı → yalnız onun bağlantısı kapanır;
    // `/x/p/a` (sonek olarak `/p/a` ile bitiyor!) etkilenmemeli.
    configureMcp({
      servers: [server({ id: 'mcp_s', name: 's', enabled: false })],
      secrets: {},
      root: '/p/a',
      transportFactory: make,
    });
    await mcpToolsForAgent('/p/a');
    expect(closed).toBe(1);
    expect(peekMcpToolTokens('/x/p/a')).toBeGreaterThan(0);
    expect(peekMcpToolTokens('/p/a')).toBe(0);
    await closeMcpPool();
  });

  it('klasörsüz (root="") kova ayrı anahtardır ve bulunabilir', async () => {
    let spawned = 0;
    const make = (): McpTransport => {
      spawned += 1;
      return scriptedTransport([{ name: 'oku' }]);
    };
    configureMcp({
      servers: [server({ id: 'mcp_s', name: 's' })],
      secrets: {},
      root: '',
      transportFactory: make,
    });
    // `''` → UNSCOPED anahtarı; parametresiz ve açık `''` çağrısı aynı bağlamı bulur.
    expect((await mcpToolsForAgent('')).length).toBe(1);
    expect((await mcpToolsForAgent()).length).toBe(1);
    expect(spawned).toBe(1);
    // Farklı kök bu kovayı etkilemez.
    configureMcp({
      servers: [server({ id: 'mcp_s', name: 's' })],
      secrets: {},
      root: '/p/a',
      transportFactory: make,
    });
    await mcpToolsForAgent('/p/a');
    expect(spawned).toBe(2);
    expect(peekMcpToolTokens('')).toBeGreaterThan(0);
    expect(peekMcpToolTokens('/p/a')).toBeGreaterThan(0);
    await closeMcpPool();
  });

  it('Windows sürücü yolu harf büyüklüğünde aynı kovaya düşer', async () => {
    let spawned = 0;
    const make = (): McpTransport => {
      spawned += 1;
      return scriptedTransport([{ name: 'oku' }]);
    };
    configureMcp({
      servers: [server({ id: 'mcp_s', name: 's' })],
      secrets: {},
      root: 'C:/Proje/Alfa',
      transportFactory: make,
    });
    await mcpToolsForAgent('c:/proje/alfa');
    expect(spawned).toBe(1);
    await mcpToolsForAgent('C:\\Proje\\Alfa');
    expect(spawned).toBe(1);
    await closeMcpPool();
  });

  it('Faz 10: boşta kalan havuz girdileri süpürülür, kullanılanlar kalır', async () => {
    const closed: string[] = [];
    const make = (tag: string) => (): McpTransport => {
      const base = scriptedTransport([{ name: 'oku' }]);
      return {
        ...base,
        async close() {
          closed.push(tag);
        },
      };
    };
    configureMcp({
      servers: [server({ id: 'mcp_s', name: 's' })],
      secrets: {},
      root: '/p/a',
      transportFactory: make('a'),
    });
    configureMcp({
      servers: [server({ id: 'mcp_s', name: 's' })],
      secrets: {},
      root: '/p/b',
      transportFactory: make('b'),
    });
    await mcpToolsForAgent('/p/a');
    await mcpToolsForAgent('/p/b');
    // Son kullanımı geçmişte kalmış gibi süpür: ikisi de boşta → kapanır.
    const removed = await sweepIdleMcpPool(Date.now() + MCP_POOL_IDLE_TIMEOUT_MS + 1000);
    expect(removed).toBe(2);
    expect(closed.sort()).toEqual(['a', 'b']);
    expect(peekMcpToolTokens('/p/a')).toBe(0);
    expect(peekMcpToolTokens('/p/b')).toBe(0);
    // Boşta olmayan girdiye dokunulmaz.
    await mcpToolsForAgent('/p/a');
    const removedFresh = await sweepIdleMcpPool(Date.now());
    expect(removedFresh).toBe(0);
    expect(closed).toEqual(['a', 'b']);
    await closeMcpPool();
  });

  it('aynı kök için değişen secret seti yeni bağlantı açar', async () => {
    let spawned = 0;
    const make = (): McpTransport => {
      spawned += 1;
      return scriptedTransport([{ name: 'oku' }]);
    };
    configureMcp({
      servers: [server({ id: 'mcp_s', name: 's' })],
      secrets: { mcp_s: { TOKEN: 'a' } },
      root: '/p/a',
      transportFactory: make,
    });
    await mcpToolsForAgent('/p/a');
    configureMcp({
      servers: [server({ id: 'mcp_s', name: 's' })],
      // Farklı anahtar seti: fingerprint anahtar listesine bakar (değere değil).
      secrets: { mcp_s: { TOKEN: 'a', EK: 'b' } },
      root: '/p/a',
      transportFactory: make,
    });
    await mcpToolsForAgent('/p/a');
    expect(spawned).toBe(2);
    await closeMcpPool();
  });
});
