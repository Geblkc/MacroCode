/**
 * Deterministik çok-sağlayıcı E2E (CI) — sahte provider FETCH katmanı.
 *
 * `teamLivePilot.test.ts` gerçek API anahtarları ister ve CI'da atlanır. Bu
 * dosya aynı motor yolunu (`createAgentRun` + `runDelegation` + gerçek
 * provider stream ayrıştırıcıları) sahte bir `globalThis.fetch` ile sürer:
 * Anthropic lead → OpenAI yazar + DeepSeek okuyucu. Ağ/anahtar yoktur;
 * istek URL'si, başlıkları, gövdesi ve SSE yanıtları deterministiktir.
 *
 * Kapsam: çok-sağlayıcı delegasyon + dosya yazma/okuma, A1 çakışma reddi,
 * A2 yazma kapsamı kapısı, sağlayıcı hatası izolasyonu + 429 Retry-After.
 * Sahte fetch bilinmeyen bir URL'ye giden isteği reddeder (dış ağ yok).
 */
import { afterEach, describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { createAgentRun, type AgentDeps } from './agent';
import type { AgentEvent, ToolCall } from './types';
import {
  buildWorkerSystemPrompt,
  normalizeTeamSpec,
  teamRosterPrompt,
  workerApprovalMode,
  workerApprovalNotice,
  workerBlockedTools,
  workerEffectiveMode,
  workerWriteAllowed,
  type TeamDeps,
  type TeamWorkerRequest,
  type TeamWorkerResult,
} from './team';
import { buildSubagentContext, subagentContextBudget } from './subagentContext';
import { capSubagentResult } from './subagentContext';
import { resolveModels } from '../providers';
import { formatProviderError } from '../providers/common';
import type { AgentProfile } from '../../types';

const LEAD_MODEL = 'claude-opus-5-5';
const WRITER_MODEL = 'gpt-6.1-sol';
const READER_MODEL = 'deepseek-chat';
const LEAD_PROVIDER = 'anthropic' as const;
const WRITER_PROVIDER = 'openai' as const;
const READER_PROVIDER = 'deepseek' as const;

const PROFILES: AgentProfile[] = normalizeTeamSpec({
  profiles: [
    {
      id: 'writer',
      name: 'Writer',
      provider: WRITER_PROVIDER,
      model: WRITER_MODEL,
      mode: 'build',
      write: true,
      writePaths: ['src'],
    },
    {
      id: 'reader',
      name: 'Reader',
      provider: READER_PROVIDER,
      model: READER_MODEL,
      mode: 'ask',
    },
  ],
})!.profiles;

// ── Sahte provider altyapısı ─────────────────────────────────────────────────

interface CapturedRequest {
  url: string;
  host: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
}
type RouteHandler = (req: CapturedRequest) => Response | Promise<Response>;

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

function installFetch(routes: Record<string, RouteHandler>): CapturedRequest[] {
  const log: CapturedRequest[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url =
      typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const parsed = new URL(url);
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((value, key) => {
      headers[key.toLowerCase()] = value;
    });
    let body: Record<string, unknown> = {};
    if (typeof init?.body === 'string') {
      try {
        body = JSON.parse(init.body) as Record<string, unknown>;
      } catch {
        body = {};
      }
    }
    const req: CapturedRequest = { url, host: parsed.hostname, headers, body };
    log.push(req);
    const handler = routes[parsed.hostname];
    if (!handler) throw new TypeError(`unexpected network request in deterministic E2E: ${url}`);
    return handler(req);
  }) as typeof fetch;
  return log;
}

function sse(lines: string[]): Response {
  const enc = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const line of lines) controller.enqueue(enc.encode(`${line}\n`));
      controller.close();
    },
  });
  return new Response(body, {
    status: 200,
    headers: { 'content-type': 'text/event-stream' },
  });
}

function errorResponse(status: number, message: string, extraHeaders?: Record<string, string>) {
  return new Response(JSON.stringify({ error: { message } }), {
    status,
    headers: { 'content-type': 'application/json', ...extraHeaders },
  });
}

// OpenAI-uyumlu (OpenAI / DeepSeek) SSE yanıtları.
function openAiText(text: string): Response {
  return sse([
    `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}`,
    `data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 12, completion_tokens: 4 } })}`,
    'data: [DONE]',
  ]);
}

function openAiToolCall(id: string, name: string, args: Record<string, unknown>): Response {
  return sse([
    `data: ${JSON.stringify({
      choices: [
        {
          delta: {
            tool_calls: [
              {
                index: 0,
                id,
                type: 'function',
                function: { name, arguments: JSON.stringify(args) },
              },
            ],
          },
        },
      ],
    })}`,
    `data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 20, completion_tokens: 8 } })}`,
    'data: [DONE]',
  ]);
}

// Anthropic Messages SSE yanıtları.
function anthropicText(text: string): Response {
  return sse([
    `data: ${JSON.stringify({
      type: 'message_start',
      message: { usage: { input_tokens: 30, output_tokens: 0 } },
    })}`,
    `data: ${JSON.stringify({
      type: 'content_block_delta',
      index: 0,
      delta: { type: 'text_delta', text },
    })}`,
    `data: ${JSON.stringify({ type: 'message_delta', usage: { output_tokens: 9 } })}`,
    `data: ${JSON.stringify({ type: 'message_stop' })}`,
  ]);
}

function anthropicToolUse(id: string, name: string, args: Record<string, unknown>): Response {
  return sse([
    `data: ${JSON.stringify({
      type: 'message_start',
      message: { usage: { input_tokens: 40, output_tokens: 0 } },
    })}`,
    `data: ${JSON.stringify({
      type: 'content_block_start',
      index: 0,
      content_block: { type: 'tool_use', id, name },
    })}`,
    `data: ${JSON.stringify({
      type: 'content_block_delta',
      index: 0,
      delta: { type: 'input_json_delta', partial_json: JSON.stringify(args) },
    })}`,
    `data: ${JSON.stringify({ type: 'message_delta', usage: { output_tokens: 12 } })}`,
    `data: ${JSON.stringify({ type: 'message_stop' })}`,
  ]);
}

interface ChatMessage {
  role?: string;
  content?: unknown;
}

function messagesOf(req: CapturedRequest): ChatMessage[] {
  return Array.isArray(req.body.messages) ? (req.body.messages as ChatMessage[]) : [];
}

function lastMessage(req: CapturedRequest): ChatMessage | undefined {
  const msgs = messagesOf(req);
  return msgs[msgs.length - 1];
}

function hasOpenAiToolResult(req: CapturedRequest): boolean {
  return lastMessage(req)?.role === 'tool';
}

function toolNames(req: CapturedRequest): string[] {
  const tools = req.body.tools;
  if (!Array.isArray(tools)) return [];
  return tools
    .map((t) => {
      const item = t as { name?: unknown; function?: { name?: unknown } };
      return String(item.function?.name ?? item.name ?? '');
    })
    .filter(Boolean);
}

function anthropicToolResultTexts(req: CapturedRequest): string[] {
  const last = lastMessage(req);
  if (!Array.isArray(last?.content)) return [];
  return last.content
    .filter((b): b is { type: string; content?: unknown } => {
      return (
        Boolean(b) && typeof b === 'object' && (b as { type?: unknown }).type === 'tool_result'
      );
    })
    .map((b) => (typeof b.content === 'string' ? b.content : JSON.stringify(b.content ?? '')));
}

// ── Pilot dosya araçları (Tauri yok; kök tmp ile sınırlı) ────────────────────

function safePath(root: string, raw: unknown): string {
  const rel = String(raw ?? '')
    .replace(/\\/g, '/')
    .replace(/^\.\//, '');
  if (!rel || rel.startsWith('/') || /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(rel)) {
    throw new Error(`unsafe path: ${String(raw)}`);
  }
  const segments = rel.split('/');
  if (segments.some((s) => s === '..' || s === '.' || s === '.git' || s === '.macrocode')) {
    throw new Error(`unsafe path: ${rel}`);
  }
  const abs = resolve(root, rel);
  const base = resolve(root);
  if (abs !== base && !abs.startsWith(base + sep)) throw new Error(`path escapes root: ${rel}`);
  return abs;
}

interface ToolRecorder {
  calls: ToolCall[];
}

function makePilotTool(root: string, recorder: ToolRecorder) {
  return async (call: ToolCall): Promise<string> => {
    recorder.calls.push(call);
    const args = (call.args ?? {}) as Record<string, unknown>;
    switch (call.name) {
      case 'read_file': {
        const abs = safePath(root, args.path);
        return readFile(abs, 'utf8');
      }
      case 'write_file':
      case 'propose_patch': {
        const abs = safePath(root, args.path);
        await mkdir(dirname(abs), { recursive: true });
        await writeFile(abs, String(args.content ?? ''), 'utf8');
        return `wrote ${String(args.path)}`;
      }
      case 'edit_file': {
        const abs = safePath(root, args.path);
        const before = await readFile(abs, 'utf8');
        const search = String(args.search ?? '');
        if (!before.includes(search)) {
          throw new Error(`search text not found in ${String(args.path)}`);
        }
        await writeFile(abs, before.replace(search, String(args.replace ?? '')), 'utf8');
        return `edited ${String(args.path)}`;
      }
      case 'list_dir':
      case 'glob':
      case 'grep':
        return 'pilot: arama sonucu yok';
      case 'todo':
      case 'plan':
        return 'pilot: plan/todo kabul';
      case 'create_snapshot':
        return 'pilot: snapshot yok sayıldı';
      default:
        if (call.name.startsWith('lsp_')) return 'pilot: lsp yok';
        throw new Error(`pilot tool unsupported: ${call.name}`);
    }
  };
}

async function makeWorkspace(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'macrocode-fake-e2e-'));
  await mkdir(join(root, 'src'), { recursive: true });
  await mkdir(join(root, 'test'), { recursive: true });
  await writeFile(join(root, 'src/a.ts'), 'export const pilotA = "before-a";\n');
  await writeFile(join(root, 'src/b.ts'), 'export const pilotB = "before-b";\n');
  await writeFile(
    join(root, 'test/pilot.test.mjs'),
    '// scope fixture: must stay byte-for-byte unchanged\n',
  );
  return root;
}

// ── Worker / lead koşucuları (gerçek provider stream ayrıştırıcıları) ────────

function makeWireWorker(root: string, recorder: ToolRecorder) {
  return async (req: TeamWorkerRequest): Promise<TeamWorkerResult> => {
    const profile = req.profile;
    const writable = workerWriteAllowed(profile, 'auto-edit');
    const mode = workerEffectiveMode(profile, 'auto-edit');
    const ctx = buildSubagentContext(req.history, subagentContextBudget(profile.model, []));
    const ctrl = new AbortController();
    const onAbort = () => ctrl.abort();
    if (req.signal) {
      if (req.signal.aborted) ctrl.abort();
      else req.signal.addEventListener('abort', onAbort, { once: true });
    }
    try {
      const writePaths = req.writePaths?.length
        ? req.writePaths
        : profile.writePaths?.length
          ? profile.writePaths
          : undefined;
      const run = createAgentRun([...ctx.history, { role: 'user', content: req.task }], {
        provider: profile.provider,
        apiKey: `sk-test-${profile.provider}`,
        model: profile.model,
        agentName: profile.name,
        agentId: profile.id,
        agentMode: mode,
        toolsMode: mode,
        disallowTools: workerBlockedTools(writable),
        ...(writePaths ? { writePaths } : {}),
        maxSteps: 6,
        systemPrompt: buildWorkerSystemPrompt(profile, '', req.files, writable),
        workspaceRoot: root,
        approvalMode: workerApprovalMode(profile, 'auto-edit'),
        signal: ctrl.signal,
        registry: resolveModels([]),
        runToolImpl: makePilotTool(root, recorder),
        onEvent: () => {},
      } satisfies AgentDeps);
      const result = await run.step();
      if (result.kind === 'needs-approval') {
        const message = workerApprovalNotice(
          profile.name,
          result.pending.map((c) => String(c.name)),
        );
        return { text: '', steps: 0, error: message };
      }
      return { text: capSubagentResult(result.text).text, steps: result.steps };
    } catch (error) {
      if (ctrl.signal.aborted) return { text: '', steps: 0, error: 'cancelled' };
      return {
        text: '',
        steps: 0,
        error:
          formatProviderError(error) ?? (error instanceof Error ? error.message : String(error)),
      };
    } finally {
      if (req.signal) req.signal.removeEventListener('abort', onAbort);
    }
  };
}

interface LeadRunResult {
  text: string;
  steps: number;
  report: string;
  events: AgentEvent[];
  requests: CapturedRequest[];
  recorder: ToolRecorder;
}

async function runLead(
  root: string,
  prompt: string,
  profiles: AgentProfile[],
  routes: Record<string, RouteHandler>,
): Promise<LeadRunResult> {
  const requests = installFetch(routes);
  const recorder: ToolRecorder = { calls: [] };
  const events: AgentEvent[] = [];
  const teamDeps: TeamDeps = {
    profiles,
    runWorker: makeWireWorker(root, recorder),
    isolation: 'shared',
  };
  const run = createAgentRun([{ role: 'user', content: prompt }], {
    provider: LEAD_PROVIDER,
    apiKey: 'sk-ant-test-d2',
    model: LEAD_MODEL,
    agentName: 'Lead',
    agentId: 'lead',
    agentMode: 'build',
    toolsMode: 'build',
    team: teamDeps,
    maxSteps: 10,
    systemPrompt: teamRosterPrompt(profiles, 'shared'),
    workspaceRoot: root,
    approvalMode: 'auto-edit',
    registry: resolveModels([]),
    runToolImpl: makePilotTool(root, recorder),
    onEvent: (e) => events.push(e),
  } satisfies AgentDeps);
  let result = await run.step();
  let approvals = 0;
  while (result.kind === 'needs-approval' && approvals < 4) {
    approvals++;
    result = await run.resolve(result.pending.map((c) => ({ id: String(c.id), approved: true })));
  }
  if (result.kind !== 'done') {
    throw new Error(`lead bekleyen onayla bitti: ${result.pending.map((c) => c.name).join(',')}`);
  }
  const report = events
    .filter((e): e is { k: 'tool_result'; id: string; ok: boolean; output: string } => {
      return e.k === 'tool_result';
    })
    .map((e) => e.output)
    .join('\n---\n');
  return { text: result.text, steps: result.steps, report, events, requests, recorder };
}

const delegateToolTurn = (tasks: Array<Record<string, unknown>>) =>
  anthropicToolUse('toolu_delegate_1', 'delegate', { tasks });

// ── Senaryolar ───────────────────────────────────────────────────────────────

describe('deterministik çok-sağlayıcı E2E (sahte provider fetch)', () => {
  it('Anthropic lead → OpenAI yazar + DeepSeek okuyucu: gerçek HTTP/SSE yoluyla delegasyon', async () => {
    const root = await makeWorkspace();
    try {
      const routes: Record<string, RouteHandler> = {
        'api.anthropic.com': (req) => {
          const results = anthropicToolResultTexts(req);
          if (results.length > 0) return anthropicText('Lead summary: both workers reported.');
          return delegateToolTurn([
            {
              agent: 'writer',
              task: 'Change src/a.ts marker before-a to after-a',
              files: ['src/a.ts'],
            },
            { agent: 'reader', task: 'Inspect src/b.ts and report pilotB' },
          ]);
        },
        'api.openai.com': (req) => {
          if (hasOpenAiToolResult(req)) return openAiText('Writer: updated src/a.ts to after-a');
          return openAiToolCall('call_writer_1', 'write_file', {
            path: 'src/a.ts',
            content: 'export const pilotA = "after-a";\n',
          });
        },
        'api.deepseek.com': (req) => {
          if (hasOpenAiToolResult(req)) return openAiText('Reader: pilotB is before-b');
          return openAiToolCall('call_reader_1', 'read_file', { path: 'src/b.ts' });
        },
      };

      const out = await runLead(root, 'Delegate both tasks in one call.', PROFILES, routes);

      expect(out.text).toContain('Lead summary');
      expect(await readFile(join(root, 'src/a.ts'), 'utf8')).toContain('after-a');
      expect(await readFile(join(root, 'src/b.ts'), 'utf8')).toContain('before-b');
      // Delegasyon raporu her iki worker'ın sonucunu taşır.
      expect(out.report).toMatch(/Writer/i);
      expect(out.report).toMatch(/Reader/i);
      expect(out.report).toContain('updated src/a.ts to after-a');
      expect(out.report).toContain('pilotB is before-b');

      const leadReqs = out.requests.filter((r) => r.host === 'api.anthropic.com');
      const writerReqs = out.requests.filter((r) => r.host === 'api.openai.com');
      const readerReqs = out.requests.filter((r) => r.host === 'api.deepseek.com');
      expect(leadReqs).toHaveLength(2);
      expect(writerReqs).toHaveLength(2);
      expect(readerReqs).toHaveLength(2);

      // Lead: doğru model/başlık + takım araç şeması (delegate).
      expect(leadReqs[0].body.model).toBe(LEAD_MODEL);
      expect(leadReqs[0].headers['x-api-key']).toBe('sk-ant-test-d2');
      expect(toolNames(leadReqs[0])).toContain('delegate');
      // İkinci lead isteği tool_result ile worker raporunu gerçekten geri alır.
      expect(anthropicToolResultTexts(leadReqs[1]).join('\n')).toContain('Writer');
      expect(anthropicToolResultTexts(leadReqs[1]).join('\n')).toContain('Reader');

      // Yazar: OpenAI kimliği, yazma aracı açık; özyineleme araçları kapalı.
      expect(writerReqs[0].body.model).toBe(WRITER_MODEL);
      expect(writerReqs[0].headers.authorization).toBe('Bearer sk-test-openai');
      const writerTools = toolNames(writerReqs[0]);
      expect(writerTools).toContain('write_file');
      expect(writerTools).not.toContain('delegate');
      expect(writerTools).not.toContain('merge_worker');

      // Okuyucu: DeepSeek kimliği, salt-okunur araç seti.
      expect(readerReqs[0].body.model).toBe(READER_MODEL);
      expect(readerReqs[0].headers.authorization).toBe('Bearer sk-test-deepseek');
      const readerTools = toolNames(readerReqs[0]);
      expect(readerTools).toContain('read_file');
      expect(readerTools).not.toContain('write_file');
      expect(readerTools).not.toContain('edit_file');
      expect(readerTools).not.toContain('delegate');

      // Provider usage'ı motor olaylarına kadar taşınır (C4'ün ham kaynağı).
      const totalUsage = out.events.reduce((sum, e) => {
        if (e.k !== 'usage') return sum;
        return sum + e.usage.input + e.usage.output;
      }, 0);
      expect(totalUsage).toBeGreaterThan(0);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('A1 çakışma: aynı dosyaya iki yazma görevi hiç worker çağrılmadan reddedilir', async () => {
    const root = await makeWorkspace();
    try {
      let openaiCalls = 0;
      let deepseekCalls = 0;
      const routes: Record<string, RouteHandler> = {
        'api.anthropic.com': (req) => {
          const results = anthropicToolResultTexts(req);
          if (results.length > 0) return anthropicText('Lead: conflict was rejected.');
          return delegateToolTurn([
            {
              agent: 'writer',
              task: 'Change src/a.ts to after-a',
              files: ['src/a.ts'],
            },
            {
              agent: 'writer',
              task: 'Change src/a.ts to after-a2',
              files: ['src/a.ts'],
            },
          ]);
        },
        'api.openai.com': (req) => {
          openaiCalls++;
          if (!hasOpenAiToolResult(req)) {
            return openAiToolCall('call_conflict_1', 'write_file', {
              path: 'src/a.ts',
              content: 'export const pilotA = "after-a";\n',
            });
          }
          return openAiText('Writer: updated src/a.ts');
        },
        'api.deepseek.com': () => {
          deepseekCalls++;
          return openAiText('should not run');
        },
      };

      const out = await runLead(root, 'Delegate two conflicting writes.', PROFILES, routes);

      // İlk yazma görevi koşar (2 istek: araç + final), ikinci çakışan görev hiç
      // başlamaz; okuyucuya da gidilmez.
      expect(openaiCalls).toBe(2);
      expect(deepseekCalls).toBe(0);
      const toolResults = anthropicToolResultTexts(
        out.requests.find(
          (r) => r.host === 'api.anthropic.com' && anthropicToolResultTexts(r).length > 0,
        )!,
      ).join('\n');
      expect(toolResults).toMatch(/already targeted|rejected/i);
      expect(toolResults).toContain('updated src/a.ts');
      expect(await readFile(join(root, 'src/a.ts'), 'utf8')).toContain('after-a');
      expect(out.text).toBe('Lead: conflict was rejected.');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('A2 yazma kapsamı: worker `files` dışına yazmaya çalışırsa araç kapısı reddeder', async () => {
    const root = await makeWorkspace();
    try {
      const outsideBefore = await readFile(join(root, 'test/pilot.test.mjs'), 'utf8');
      const routes: Record<string, RouteHandler> = {
        'api.anthropic.com': (req) => {
          const results = anthropicToolResultTexts(req);
          if (results.length > 0) return anthropicText('Lead: scope was enforced.');
          return delegateToolTurn([
            {
              agent: 'writer',
              task: 'Modify only src/a.ts',
              files: ['src/a.ts'],
            },
          ]);
        },
        'api.openai.com': (req) => {
          // Model kapsamı yok sayıp kapsam dışı dosyaya yazmayı dener.
          if (!hasOpenAiToolResult(req)) {
            return openAiToolCall('call_scope_1', 'write_file', {
              path: 'test/pilot.test.mjs',
              content: '// hacked by out-of-scope write\n',
            });
          }
          const last = lastMessage(req);
          const toolOutput = String(last?.content ?? '');
          if (!toolOutput.includes('tool_out_of_scope')) {
            throw new Error(`expected tool_out_of_scope tool result, got: ${toolOutput}`);
          }
          return openAiText('Writer: scope denial observed');
        },
      };

      const out = await runLead(root, 'Delegate scoped write.', PROFILES, routes);

      expect(await readFile(join(root, 'test/pilot.test.mjs'), 'utf8')).toBe(outsideBefore);
      expect(await readFile(join(root, 'src/a.ts'), 'utf8')).toContain('before-a');
      // Kapsam dışı çağrı gerçek araç koşucusuna hiç ulaşmamış olmalı.
      expect(
        out.recorder.calls.some(
          (c) => c.name === 'write_file' && (c.args as { path?: string })?.path !== 'src/a.ts',
        ),
      ).toBe(false);
      expect(out.report).toContain('scope denial observed');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('hata izolasyonu + 429 retry: geçersiz anahtar yazarı düşürür, okuyucu sürer', async () => {
    const root = await makeWorkspace();
    try {
      let openaiCalls = 0;
      let deepseekCalls = 0;
      const routes: Record<string, RouteHandler> = {
        'api.anthropic.com': (req) => {
          const results = anthropicToolResultTexts(req);
          if (results.length > 0) return anthropicText('Lead: one worker failed, other completed.');
          return delegateToolTurn([
            {
              agent: 'writer',
              task: 'Write src/a.ts',
              files: ['src/a.ts'],
            },
            { agent: 'reader', task: 'Read src/b.ts' },
          ]);
        },
        'api.openai.com': () => {
          openaiCalls++;
          return errorResponse(401, 'invalid api key');
        },
        'api.deepseek.com': () => {
          deepseekCalls++;
          // İlk çağrı 429 + Retry-After: 0 → motor beklemeden retry eder.
          if (deepseekCalls === 1) {
            return errorResponse(429, 'rate limited', { 'retry-after': '0' });
          }
          if (deepseekCalls === 2) {
            return openAiToolCall('call_reader_retry', 'read_file', { path: 'src/b.ts' });
          }
          return openAiText('Reader: recovered after 429 and saw before-b');
        },
      };

      const out = await runLead(root, 'Delegate with one failing provider.', PROFILES, routes);

      expect(openaiCalls).toBe(1); // 401 retry edilmez
      expect(deepseekCalls).toBe(3); // 429 retry + araç çağrısı + final
      expect(out.report).toMatch(/Writer[\s\S]*error/i);
      expect(out.report).toMatch(/Reader[\s\S]*ok/i);
      expect(out.report).toContain('recovered after 429');
      expect(out.report).toContain('before-b');
      expect(await readFile(join(root, 'src/a.ts'), 'utf8')).toContain('before-a');
      expect(await readFile(join(root, 'src/b.ts'), 'utf8')).toContain('before-b');
      expect(out.text).toContain('one worker failed');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
