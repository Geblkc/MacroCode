import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { promises as fsp } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { runHeadless } from './headlessAgent';
import type { ResolvedCliConfig } from './args';
import { createNodeRuntime } from '../lib/runtime/node';
import { EXIT_CODES } from './exitCodes';
import { createGuardedFetch, NetworkPolicyError } from './network';
import { parseCliArgs, resolveCliConfig } from './args';
import { CLI_USAGE_FLAGS } from './args';

interface FakeServer {
  url: string;
  requests: Array<{ method: string; url: string; headers: Record<string, unknown>; body: string }>;
  close: () => Promise<void>;
}

function sse(res: ServerResponse, payloads: string[]): void {
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  for (const p of payloads) res.write(`data: ${p}\n\n`);
  res.write('data: [DONE]\n\n');
  res.end();
}

async function startServer(
  handler: (
    req: IncomingMessage,
    body: string,
    res: ServerResponse,
    count: number,
  ) => void | Promise<void>,
): Promise<FakeServer> {
  const requests: FakeServer['requests'] = [];
  let count = 0;
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(Buffer.from(c)));
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8');
      count += 1;
      requests.push({
        method: req.method ?? '',
        url: req.url ?? '',
        headers: req.headers as Record<string, unknown>,
        body,
      });
      void handler(req, body, res, count);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('sunucu adresi alınamadı');
  return {
    url: `http://127.0.0.1:${addr.port}`,
    requests,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

let workspace = '';
let servers: FakeServer[] = [];

function cfgFor(over: Partial<ResolvedCliConfig>): ResolvedCliConfig {
  return {
    prompt: 'görevi tamamla',
    workspace,
    provider: 'openai',
    apiFormat: 'openai-chat',
    baseUrl: 'http://127.0.0.1:1/v1',
    model: 'model-adi',
    apiKey: 'test-key',
    autoApprove: true,
    maxSteps: 20,
    mode: 'build',
    json: false,
    offline: true,
    ...over,
  };
}

beforeEach(async () => {
  workspace = await fsp.mkdtemp(path.join(os.tmpdir(), 'mc-cli-'));
});

afterEach(async () => {
  await Promise.all(servers.map((s) => s.close()));
  servers = [];
  await fsp.rm(workspace, { recursive: true, force: true });
});

describe('args — parseCliArgs / resolveCliConfig', () => {
  it('tüm bayrakları ayrıştırır, --api-key reddedilir', () => {
    const parsed = parseCliArgs([
      '--prompt',
      'x',
      '--workspace',
      '/tmp',
      '--provider',
      'openai',
      '--base-url=http://p/v1',
      '--model',
      'm',
      '--context-window',
      '128000',
      '--auto-approve',
      '--max-steps',
      '5',
    ]);
    expect(parsed.prompt).toBe('x');
    expect(parsed.baseUrl).toBe('http://p/v1');
    expect(parsed.contextWindow).toBe(128000);
    expect(parsed.autoApprove).toBe(true);
    expect(() => parseCliArgs(['--api-key', 'sk-1'])).toThrow(/desteklenmez/);
    expect(() => parseCliArgs(['--nope'])).toThrow(/bilinmeyen/);
  });

  it('öncelik: CLI > env > config', () => {
    const cfg = resolveCliConfig({
      args: parseCliArgs(['--model', 'cli-model']),
      env: {
        MACROCODE_API_KEY: 'env-key',
        MACROCODE_MODEL: 'env-model',
        MACROCODE_BASE_URL: 'http://env/v1',
      },
      config: { model: 'cfg-model', baseUrl: 'http://cfg/v1', apiKeyEnv: 'MACROCODE_API_KEY' },
      stdinPrompt: 'görev',
    });
    expect(cfg.model).toBe('cli-model');
    expect(cfg.baseUrl).toBe('http://env/v1');
    expect(cfg.apiKey).toBe('env-key');
    expect(cfg.provider).toBe('openai');
    expect(cfg.apiFormat).toBe('openai-chat');
  });

  it('bileşik bayraklar kapsanır', () => {
    expect(CLI_USAGE_FLAGS).toContain('--auto-approve');
  });
});

describe('network — guarded fetch', () => {
  it('başka origin reddedilir, 3xx yönlendirme reddedilir', async () => {
    const target = await startServer((_req, _body, res, count) => {
      if (count === 1) {
        res.writeHead(302, { location: 'https://evil.example/x' });
        res.end();
      } else {
        res.writeHead(200);
        res.end('ok');
      }
    });
    servers.push(target);
    const guarded = createGuardedFetch(target.url);
    await expect(guarded('https://evil.example/x')).rejects.toBeInstanceOf(NetworkPolicyError);
    await expect(guarded(`${target.url}/v1/chat/completions`)).rejects.toBeInstanceOf(
      NetworkPolicyError,
    );
    expect(target.requests).toHaveLength(1);
  });
});

describe('headless — OpenAI uçtan uca', () => {
  it('tool call → dosya yazma → final yanıt', async () => {
    const server = await startServer((_req, _body, res, count) => {
      if (count === 1) {
        sse(res, [
          JSON.stringify({
            choices: [
              {
                delta: {
                  tool_calls: [
                    {
                      index: 0,
                      id: 'call-1',
                      function: {
                        name: 'write_file',
                        arguments: '{"path":"out.txt","content":"merhaba"}',
                      },
                    },
                  ],
                },
              },
            ],
          }),
        ]);
        return;
      }
      sse(res, [JSON.stringify({ choices: [{ delta: { content: 'final cevap' } }] })]);
    });
    servers.push(server);
    const stdout: string[] = [];
    const stderr: string[] = [];
    const result = await runHeadless(
      cfgFor({ baseUrl: `${server.url}/v1`, maxSteps: 20 }),
      { stdout: (l) => stdout.push(l), stderr: (l) => stderr.push(l) },
      { runtime: createNodeRuntime() },
    );
    expect(result.code).toBe(EXIT_CODES.OK);
    expect(result.text).toBe('final cevap');
    expect(await fsp.readFile(path.join(workspace, 'out.txt'), 'utf8')).toBe('merhaba');
    expect(server.requests.length).toBe(2);
    expect(server.requests[0].url).toBe('/v1/chat/completions');
    expect(server.requests[0].headers.authorization).toBe('Bearer test-key');
    expect(stderr.join('\n')).toContain('[tool] write_file');
  });

  it('--auto-approve yoksa onay gerektiren araç reddedilir (çıkış 4)', async () => {
    const server = await startServer((_req, _body, res) => {
      sse(res, [
        JSON.stringify({
          choices: [
            {
              delta: {
                tool_calls: [
                  {
                    index: 0,
                    id: 'call-1',
                    function: { name: 'write_file', arguments: '{"path":"out.txt","content":"x"}' },
                  },
                ],
              },
            },
          ],
        }),
      ]);
    });
    servers.push(server);
    const stderr: string[] = [];
    const result = await runHeadless(
      cfgFor({ baseUrl: `${server.url}/v1`, autoApprove: false }),
      { stdout: () => {}, stderr: (l) => stderr.push(l) },
      { runtime: createNodeRuntime() },
    );
    expect(result.code).toBe(EXIT_CODES.APPROVAL_REQUIRED);
    expect(stderr.join('\n')).toContain('onay gereken');
    await expect(fsp.access(path.join(workspace, 'out.txt'))).rejects.toThrow();
  });

  it('max-steps sınırına ulaşınca çıkış 3', async () => {
    const server = await startServer((_req, _body, res) => {
      sse(res, [
        JSON.stringify({
          choices: [
            {
              delta: {
                tool_calls: [
                  {
                    index: 0,
                    id: 'call-loop',
                    function: { name: 'list_dir', arguments: '{"path":""}' },
                  },
                ],
              },
            },
          ],
        }),
      ]);
    });
    servers.push(server);
    const result = await runHeadless(
      cfgFor({ baseUrl: `${server.url}/v1`, maxSteps: 1 }),
      { stdout: () => {}, stderr: () => {} },
      { runtime: createNodeRuntime() },
    );
    expect(result.code).toBe(EXIT_CODES.MAX_STEPS);
  });

  it('tek turda biten final yanıt maxSteps ile aynı olsa da çıkış 0', async () => {
    const server = await startServer((_req, _body, res) => {
      sse(res, [JSON.stringify({ choices: [{ delta: { content: 'tamam' } }] })]);
    });
    servers.push(server);
    const result = await runHeadless(
      cfgFor({ baseUrl: `${server.url}/v1`, maxSteps: 1 }),
      { stdout: () => {}, stderr: () => {} },
      { runtime: createNodeRuntime() },
    );
    expect(result.code).toBe(EXIT_CODES.OK);
    expect(result.text).toBe('tamam');
  });
});

describe('headless — Anthropic ve Gemini özel base URL', () => {
  it('Anthropic isteği proxy adresine gider', async () => {
    const server = await startServer((_req, _body, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write(
        `data: ${JSON.stringify({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'sonuç' } })}\n\n`,
      );
      res.write(
        `data: ${JSON.stringify({ type: 'message_delta', usage: { output_tokens: 1 } })}\n\n`,
      );
      res.end();
    });
    servers.push(server);
    const result = await runHeadless(
      cfgFor({
        provider: 'anthropic',
        apiFormat: 'anthropic-messages',
        baseUrl: `${server.url}/v1`,
        model: 'claude-x',
      }),
      { stdout: () => {}, stderr: () => {} },
      { runtime: createNodeRuntime() },
    );
    expect(result.code).toBe(EXIT_CODES.OK);
    expect(server.requests[0].url).toBe('/v1/messages');
    expect(server.requests[0].headers['x-api-key']).toBe('test-key');
  });

  it('Gemini isteği proxy adresine gider', async () => {
    const server = await startServer((_req, _body, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write(
        `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: 'tamam' }] } }] })}\n\n`,
      );
      res.end();
    });
    servers.push(server);
    const result = await runHeadless(
      cfgFor({
        provider: 'gemini',
        apiFormat: 'gemini',
        baseUrl: server.url,
        model: 'gemini-x',
      }),
      { stdout: () => {}, stderr: () => {} },
      { runtime: createNodeRuntime() },
    );
    expect(result.code).toBe(EXIT_CODES.OK);
    expect(result.text).toBe('tamam');
    expect(server.requests[0].url).toContain('/v1beta/models/gemini-x:streamGenerateContent');
  });
});
