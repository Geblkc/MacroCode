import { describe, expect, it } from 'vitest';
import {
  ACP_PROTOCOL_VERSION,
  autoPermissionOutcome,
  clientCapabilities,
  commandPolicyAutoAllowsExec,
  contentBlockText,
  contentBlocksText,
  createErrorResponse,
  createNotification,
  createRequest,
  createResponse,
  makeAcpAgentId,
  parseIncoming,
  parseInitializeResult,
  parsePermissionRequest,
  parsePromptResult,
  parseReadTextFileParams,
  parseSessionNewResult,
  parseSessionUpdate,
  parseTerminalCreateParams,
  parseWriteTextFileParams,
  rejectOptionId,
  toolCallContentSummary,
  type AcpPermissionRequest,
} from './protocol';

describe('ACP — JSON-RPC zarfları', () => {
  it('istek/yanıt/bildirim zarfı üretir', () => {
    expect(createRequest(1, 'initialize', { a: 1 })).toEqual({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { a: 1 },
    });
    expect(createNotification('session/cancel', { sessionId: 's' })).toEqual({
      jsonrpc: '2.0',
      method: 'session/cancel',
      params: { sessionId: 's' },
    });
    expect(createResponse(2, { ok: true })).toEqual({
      jsonrpc: '2.0',
      id: 2,
      result: { ok: true },
    });
    expect(createErrorResponse(3, -32601, 'yok')).toEqual({
      jsonrpc: '2.0',
      id: 3,
      error: { code: -32601, message: 'yok' },
    });
  });

  it('gelen satırı istek/yanıt/bildirim olarak sınıflandırır', () => {
    expect(parseIncoming('{"jsonrpc":"2.0","id":1,"result":{}}')).toMatchObject({
      kind: 'response',
      id: 1,
    });
    expect(
      parseIncoming('{"jsonrpc":"2.0","id":9,"method":"fs/read_text_file","params":{}}'),
    ).toMatchObject({ kind: 'request', id: 9, method: 'fs/read_text_file' });
    expect(parseIncoming('{"jsonrpc":"2.0","method":"session/update","params":{}}')).toMatchObject({
      kind: 'notification',
      method: 'session/update',
    });
  });

  it('bozuk JSON ve yanlış sürüm → null', () => {
    expect(parseIncoming('{bozuk')).toBeNull();
    expect(parseIncoming('{"jsonrpc":"1.0","id":1}')).toBeNull();
    expect(parseIncoming('{"jsonrpc":"2.0"}')).toBeNull();
    expect(parseIncoming('null')).toBeNull();
  });

  it('yanıt hatasını taşır', () => {
    const m = parseIncoming('{"jsonrpc":"2.0","id":4,"error":{"code":-32603,"message":"patladı"}}');
    expect(m).toMatchObject({ kind: 'response', id: 4, error: { code: -32603 } });
  });
});

describe('ACP — içerik blokları', () => {
  it('metin bloğunu düz metne çevirir', () => {
    expect(contentBlockText({ type: 'text', text: 'merhaba' })).toBe('merhaba');
  });

  it('görüntü/ses/kaynak yer tutucularını üretir', () => {
    expect(contentBlockText({ type: 'image', data: 'x', mimeType: 'image/png' })).toBe('[image]');
    expect(contentBlockText({ type: 'audio' })).toBe('[audio]');
    expect(contentBlockText({ type: 'resource_link', uri: 'u', name: 'dosya.ts' })).toBe(
      '[resource_link: dosya.ts]',
    );
    expect(contentBlockText({ type: 'resource', resource: { uri: 'u', text: 'içerik' } })).toBe(
      'içerik',
    );
  });

  it('bilinmeyen blok tipini köşeli parantezle gösterir', () => {
    expect(contentBlockText({ type: 'video' })).toBe('[video]');
    expect(contentBlockText(null)).toBe('');
  });

  it('blok dizisini satır satır birleştirir', () => {
    expect(
      contentBlocksText([
        { type: 'text', text: 'a' },
        { type: 'text', text: 'b' },
        { type: 'image' },
      ]),
    ).toBe('a\nb\n[image]');
    expect(contentBlocksText('düz metin')).toBe('düz metin');
    expect(contentBlocksText(undefined)).toBe('');
  });
});

describe('ACP — initialize', () => {
  it('geçerli sonucu ayrıştırır', () => {
    const r = parseInitializeResult({
      protocolVersion: 1,
      agentCapabilities: { loadSession: true, promptCapabilities: { image: true } },
      authMethods: [{ id: 'a', name: 'API' }],
      agentInfo: { name: 'agent', version: '1.2.3', title: 'Ajan' },
    });
    expect(r.protocolVersion).toBe(1);
    expect(r.agentCapabilities).toEqual({
      loadSession: true,
      promptCapabilities: { image: true },
    });
    expect(r.authMethods).toEqual([{ id: 'a', name: 'API' }]);
    expect(r.agentInfo).toEqual({ name: 'agent', version: '1.2.3', title: 'Ajan' });
  });

  it('protocolVersion eksikse fırlatır', () => {
    expect(() => parseInitializeResult({})).toThrow();
    expect(() => parseInitializeResult(null)).toThrow();
  });

  it('istemci yetenekleri fs+terminal duyurur', () => {
    expect(clientCapabilities()).toEqual({
      fs: { readTextFile: true, writeTextFile: true },
      terminal: true,
    });
    expect(clientCapabilities({ fs: false, terminal: false })).toEqual({});
  });

  it('protokol sürümü sabiti 1', () => {
    expect(ACP_PROTOCOL_VERSION).toBe(1);
  });
});

describe('ACP — session/*', () => {
  it('session/new sessionId zorunlu', () => {
    expect(parseSessionNewResult({ sessionId: 's1' })).toEqual({ sessionId: 's1' });
    expect(() => parseSessionNewResult({})).toThrow();
  });

  it('session/prompt stopReason zorunlu', () => {
    expect(parsePromptResult({ stopReason: 'end_turn' })).toEqual({ stopReason: 'end_turn' });
    expect(() => parsePromptResult({})).toThrow();
  });
});

describe('ACP — session/update', () => {
  it('agent_message_chunk metnini taşır', () => {
    const u = parseSessionUpdate({
      sessionId: 's',
      update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'hi' } },
    });
    expect(u?.update).toMatchObject({ sessionUpdate: 'agent_message_chunk' });
    expect(contentBlockText((u?.update as { content: unknown }).content)).toBe('hi');
  });

  it('tool_call kimlik/title/kind/status alanlarını ayrıştırır', () => {
    const u = parseSessionUpdate({
      sessionId: 's',
      update: {
        sessionUpdate: 'tool_call',
        toolCallId: 't1',
        title: 'Dosya oku',
        kind: 'read',
        status: 'in_progress',
        locations: [{ path: 'a.ts', line: 5 }],
      },
    });
    expect(u?.update).toMatchObject({
      sessionUpdate: 'tool_call',
      toolCallId: 't1',
      title: 'Dosya oku',
      kind: 'read',
      status: 'in_progress',
      locations: [{ path: 'a.ts', line: 5 }],
    });
  });

  it('tool_call toolCallId yoksa null', () => {
    const u = parseSessionUpdate({
      sessionId: 's',
      update: { sessionUpdate: 'tool_call', title: 'x' },
    });
    expect(u).toBeNull();
  });

  it('plan girdilerini normalize eder', () => {
    const u = parseSessionUpdate({
      sessionId: 's',
      update: {
        sessionUpdate: 'plan',
        entries: [{ content: 'adım', status: 'pending' }, { content: 'b' }],
      },
    });
    expect(u?.update).toMatchObject({
      sessionUpdate: 'plan',
      entries: [
        { content: 'adım', priority: 'medium', status: 'pending' },
        { content: 'b', priority: 'medium', status: 'pending' },
      ],
    });
  });

  it('bilinmeyen güncelleme tipini yutmaz (ham tip korunur)', () => {
    const u = parseSessionUpdate({
      sessionId: 's',
      update: { sessionUpdate: 'future_thing', x: 1 },
    });
    expect(u?.update).toEqual({ sessionUpdate: 'future_thing' });
  });

  it('sessionId veya update yoksa null', () => {
    expect(parseSessionUpdate({ update: { sessionUpdate: 'plan' } })).toBeNull();
    expect(parseSessionUpdate({ sessionId: 's' })).toBeNull();
    expect(parseSessionUpdate(null)).toBeNull();
  });
});

describe('ACP — tool_call içerik özeti', () => {
  it('content/diff/terminal parçalarını birleştirir', () => {
    const s = toolCallContentSummary([
      { type: 'content', content: { type: 'text', text: 'çıktı' } },
      { type: 'diff', path: 'a.ts', oldText: 'eski', newText: 'yeni' },
      { type: 'terminal', terminalId: 'term-1' },
    ]);
    expect(s).toContain('çıktı');
    expect(s).toContain('[diff a.ts]');
    expect(s).toContain('[terminal term-1]');
  });

  it('dizi değilse boş döner', () => {
    expect(toolCallContentSummary(undefined)).toBe('');
    expect(toolCallContentSummary({})).toBe('');
  });
});

describe('ACP — session/request_permission', () => {
  const req: AcpPermissionRequest = {
    sessionId: 's',
    toolCall: { toolCallId: 't1', title: 'dosya yaz', kind: 'edit' },
    options: [
      { optionId: 'a1', name: 'İzin ver', kind: 'allow_once' },
      { optionId: 'a2', name: 'Hep izin ver', kind: 'allow_always' },
      { optionId: 'r1', name: 'Reddet', kind: 'reject_once' },
    ],
  };

  it('izin isteğini ayrıştırır', () => {
    expect(parsePermissionRequest(req)).toEqual(req);
  });

  it('optionId veya sessionId yoksa null', () => {
    expect(parsePermissionRequest({ ...req, sessionId: '' })).toBeNull();
    expect(
      parsePermissionRequest({
        sessionId: 's',
        toolCall: {},
        options: [],
      }),
    ).toBeNull();
  });

  it('manual modda otomatik karar yok', () => {
    expect(autoPermissionOutcome('manual', req)).toBeNull();
  });

  it('auto-edit tüm allow seçeneklerini onaylar', () => {
    expect(autoPermissionOutcome('auto-edit', req)).toEqual({
      outcome: 'selected',
      optionId: 'a1',
    });
  });

  it('auto-read yalnızca salt-okunur çağrıları onaylar', () => {
    expect(autoPermissionOutcome('auto-read', req)).toBeNull();
    const readReq: AcpPermissionRequest = {
      ...req,
      toolCall: { ...req.toolCall, kind: 'read' },
    };
    expect(autoPermissionOutcome('auto-read', readReq)).toEqual({
      outcome: 'selected',
      optionId: 'a1',
    });
  });

  it('reddetme seçeneğini bulur', () => {
    expect(rejectOptionId(req)).toBe('r1');
    expect(rejectOptionId({ ...req, options: [] })).toBeNull();
  });
});

describe('ACP — komut kademesi (commandPolicy) izin kapısı', () => {
  const execReq: AcpPermissionRequest = {
    sessionId: 's',
    toolCall: { toolCallId: 't2', title: 'npm test', kind: 'execute' },
    options: [
      { optionId: 'a1', name: 'İzin ver', kind: 'allow_once' },
      { optionId: 'r1', name: 'Reddet', kind: 'reject_once' },
    ],
  };
  const readReq: AcpPermissionRequest = {
    sessionId: 's',
    toolCall: { toolCallId: 't3', title: 'dosya oku', kind: 'read' },
    options: [{ optionId: 'a1', name: 'İzin ver', kind: 'allow_once' }],
  };

  it('kademe verilmezse (ask) davranış değişmez', () => {
    expect(autoPermissionOutcome('auto-edit', execReq)).toEqual({
      outcome: 'selected',
      optionId: 'a1',
    });
  });

  it('`off`/`readonly`: execute otomatik onaylanmaz (iptal)', () => {
    for (const policy of ['off', 'readonly'] as const) {
      expect(autoPermissionOutcome('auto-edit', execReq, policy)).toEqual({
        outcome: 'cancelled',
      });
      // `auto-read` zaten execute'u onaylamıyordu.
      expect(autoPermissionOutcome('auto-read', execReq, policy)).toBeNull();
    }
  });

  it('`off`/`readonly`: salt-okunur (`read`) çağrılar etkilenmez', () => {
    for (const policy of ['off', 'readonly'] as const) {
      expect(autoPermissionOutcome('auto-read', readReq, policy)).toEqual({
        outcome: 'selected',
        optionId: 'a1',
      });
    }
  });

  it('`ask`/`auto-allowlist`/`full-access`: execute yine otomatik onaylanır', () => {
    for (const policy of ['ask', 'auto-allowlist', 'full-access'] as const) {
      expect(autoPermissionOutcome('auto-edit', execReq, policy)).toEqual({
        outcome: 'selected',
        optionId: 'a1',
      });
    }
  });

  it('full-access manual modda komut ve yazma izinlerini onaysız onaylar; auto-read yine sınırlı', () => {
    const writeReq: AcpPermissionRequest = {
      ...execReq,
      toolCall: { toolCallId: 't4', title: 'dosya yaz', kind: 'edit' },
    };
    expect(autoPermissionOutcome('manual', execReq, 'full-access')).toEqual({
      outcome: 'selected',
      optionId: 'a1',
    });
    expect(autoPermissionOutcome('manual', writeReq, 'full-access')).toEqual({
      outcome: 'selected',
      optionId: 'a1',
    });
    // Diğer kademelerde manual mod onay ister.
    expect(autoPermissionOutcome('manual', writeReq, 'ask')).toBeNull();
    // auto-read salt-okunur kalır.
    expect(autoPermissionOutcome('auto-read', writeReq, 'full-access')).toBeNull();
  });

  it('commandPolicyAutoAllowsExec yalnızca geniş kademelerde true', () => {
    expect(commandPolicyAutoAllowsExec('off')).toBe(false);
    expect(commandPolicyAutoAllowsExec('readonly')).toBe(false);
    expect(commandPolicyAutoAllowsExec('ask')).toBe(true);
    expect(commandPolicyAutoAllowsExec('auto-allowlist')).toBe(true);
    expect(commandPolicyAutoAllowsExec('full-access')).toBe(true);
  });
});

describe('ACP — fs/* ve terminal/* parametreleri', () => {
  it('fs/read_text_file parametreleri', () => {
    expect(
      parseReadTextFileParams({ sessionId: 's', path: '/r/a.ts', line: 2, limit: 10 }),
    ).toEqual({ sessionId: 's', path: '/r/a.ts', line: 2, limit: 10 });
    expect(parseReadTextFileParams({ sessionId: 's', path: '' })).toBeNull();
    expect(parseReadTextFileParams({ sessionId: 's' })).toBeNull();
  });

  it('fs/write_text_file parametreleri', () => {
    expect(parseWriteTextFileParams({ sessionId: 's', path: '/r/a.ts', content: 'x' })).toEqual({
      sessionId: 's',
      path: '/r/a.ts',
      content: 'x',
    });
    expect(parseWriteTextFileParams({ sessionId: 's', path: '/r/a.ts' })).toBeNull();
  });

  it('terminal/create parametreleri', () => {
    const p = parseTerminalCreateParams({
      sessionId: 's',
      command: 'npm',
      args: ['test', 42],
      cwd: '/r',
      env: [
        { name: 'A', value: '1' },
        { name: 'BAD', value: 5 },
      ],
      outputByteLimit: 1024,
    });
    expect(p).toEqual({
      sessionId: 's',
      command: 'npm',
      args: ['test'],
      cwd: '/r',
      env: [{ name: 'A', value: '1' }],
      outputByteLimit: 1024,
    });
    expect(parseTerminalCreateParams({ sessionId: 's' })).toBeNull();
  });
});

describe('ACP — ajan kimliği', () => {
  it('slug üretir ve keystore kuralına uyar', () => {
    expect(makeAcpAgentId('Claude Code')).toBe('acp_claude-code');
    expect(makeAcpAgentId('Şahin Ajanı')).toBe('acp_sahin-ajani');
    // Keystore kuralı: custom_<id> → toplam 48 karakter sınırı.
    expect(`custom_${makeAcpAgentId('x'.repeat(100))}`.length).toBeLessThanOrEqual(48);
  });

  it('boş adda varsayılan slug', () => {
    expect(makeAcpAgentId('   ')).toBe('acp_agent');
    expect(makeAcpAgentId('!!!')).toBe('acp_agent');
  });
});
