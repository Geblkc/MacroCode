/**
 * Headless agent orkestrasyonu — `createAgentRun` doğrudan kullanılır.
 *
 * React hook, Tauri store, SQLite, updater, models.dev, MCP, ekip ve snapshot
 * import edilmez. Yalnızca çekirdek araçlar (fs, grep, glob, patch/write, exec)
 * çalışır.
 */
import { createAgentRun } from '../lib/engine/agent';
import type { AgentHistoryItem } from '../lib/engine/agent';
import { getModePrompt } from '../lib/engine/agentModes';
import { createOpenAICompatibleProvider } from '../lib/providers/openaiCompatible';
import { anthropicProvider } from '../lib/providers/anthropic';
import { geminiProvider } from '../lib/providers/gemini';
import type { AIProvider, ProviderConfig } from '../lib/providers/common';
import { DEFAULT_API_FORMAT } from '../lib/providers/types';
import { resolveContextWindow, resolveMaxOutputTokens } from '../lib/modelLimits';
import { setToolRuntime } from '../lib/runtime';
import { createNodeRuntime } from '../lib/runtime/node';
import type { ToolRuntime } from '../lib/runtime/types';
import type { Model, Provider } from '../types';
import type { AgentMode } from '../types';
import { t } from '../lib/i18n/core';
import { createOutput, type CliWriters } from './output';
import { createGuardedFetch, originOf } from './network';
import { EXIT_CODES, type ExitCode } from './exitCodes';
import type { ResolvedCliConfig } from './args';

export interface HeadlessResult {
  code: ExitCode;
  text: string;
}

/** CLI hedefi için sağlayıcı uygulaması üretir (özel base URL ile). */
export function providerForConfig(
  cfg: ResolvedCliConfig,
  fetchImpl: typeof fetch,
  registry: Model[],
): AIProvider {
  const baseUrl = cfg.baseUrl;
  if (cfg.apiFormat === 'anthropic-messages') {
    return {
      ...anthropicProvider,
      stream: (c: ProviderConfig) =>
        anthropicProvider.stream({ ...c, baseUrl, fetchImpl, registry }),
    } as AIProvider;
  }
  if (cfg.apiFormat === 'gemini') {
    return {
      ...geminiProvider,
      stream: (c: ProviderConfig) => geminiProvider.stream({ ...c, baseUrl, fetchImpl, registry }),
    } as AIProvider;
  }
  const openai = createOpenAICompatibleProvider({
    name: 'openai',
    baseUrl,
    models: registry,
  });
  return {
    ...openai,
    stream: (c: ProviderConfig) => openai.stream({ ...c, baseUrl, fetchImpl, registry }),
  } as AIProvider;
}

export function registryForConfig(cfg: ResolvedCliConfig): Model[] {
  const contextWindow = resolveContextWindow({
    explicitContextWindow: cfg.contextWindow,
  });
  const maxOutput = resolveMaxOutputTokens({
    explicitMaxOutputTokens: cfg.maxOutputTokens,
  });
  const provider: Provider =
    cfg.provider === 'anthropic' ? 'anthropic' : cfg.provider === 'gemini' ? 'gemini' : 'openai';
  return [
    {
      id: cfg.model,
      name: cfg.model,
      provider,
      contextWindow,
      supportsVision: false,
      maxOutput,
      capabilities: { tools: true, vision: false, reasoning: true },
    },
  ];
}

export async function runHeadless(
  cfg: ResolvedCliConfig,
  writers: CliWriters,
  opts: { runtime?: ToolRuntime; fetchImpl?: typeof fetch; signal?: AbortSignal } = {},
): Promise<HeadlessResult> {
  const out = createOutput(writers, cfg.json);
  const runtime = opts.runtime ?? createNodeRuntime();
  setToolRuntime(runtime);

  const allowedOrigin = originOf(cfg.baseUrl);
  if (!allowedOrigin) {
    out.error(`geçersiz --base-url: ${cfg.baseUrl}`);
    return { code: EXIT_CODES.INVALID_ARGS, text: '' };
  }
  if (!cfg.offline) {
    out.error('bu sürümde --offline kapatılamaz: yalnızca model endpoint’ine ağ izni verilir');
    return { code: EXIT_CODES.INVALID_ARGS, text: '' };
  }
  const guardedFetch = createGuardedFetch(allowedOrigin, opts.fetchImpl);
  const registry = registryForConfig(cfg);
  const provider = providerForConfig(cfg, guardedFetch, registry);

  const mode: AgentMode = cfg.mode === 'ask' || cfg.mode === 'plan' ? cfg.mode : 'build';
  const systemPrompt = [getModePrompt(mode), `[workspace:${cfg.workspace}]`]
    .filter(Boolean)
    .join('\n');

  const history: AgentHistoryItem[] = [{ role: 'user', content: cfg.prompt }];
  const controller = new AbortController();
  if (opts.signal) {
    if (opts.signal.aborted) controller.abort();
    else opts.signal.addEventListener('abort', () => controller.abort(), { once: true });
  }

  let approvalRequired = false;
  let stepLimitHit = false;
  const stepLimitNotice = t('agent.stepLimitNotice', { count: cfg.maxSteps });
  const run = createAgentRun(history, {
    provider: (cfg.provider === 'anthropic'
      ? 'anthropic'
      : cfg.provider === 'gemini'
        ? 'gemini'
        : 'openai') as Provider,
    apiKey: cfg.apiKey,
    model: cfg.model,
    systemPrompt,
    workspaceRoot: cfg.workspace,
    agentMode: mode,
    approvalMode: 'manual',
    commandPolicy: cfg.autoApprove ? 'full-access' : 'ask',
    signal: controller.signal,
    maxSteps: cfg.maxSteps,
    registry,
    baseUrl: cfg.baseUrl,
    streamProvider: provider,
    onEvent: (e) => {
      if (e.k === 'notice' && e.text === stepLimitNotice) stepLimitHit = true;
      out.onEvent(e);
    },
  });

  const codeForDone = (): ExitCode => {
    if (stepLimitHit) return EXIT_CODES.MAX_STEPS;
    return EXIT_CODES.OK;
  };

  for (;;) {
    const result = await run.step();
    if (result.kind === 'needs-approval') {
      if (!cfg.autoApprove) {
        approvalRequired = true;
        out.error(
          `onay gereken araç isteği: ${result.pending.map((p) => p.name).join(', ')} · --auto-approve ile çalıştır`,
        );
        run.abort();
        break;
      }
      const decisions = result.pending.map((p) => ({ id: p.id, approved: true }));
      const resolved = await run.resolve(decisions);
      if (resolved.kind === 'done') {
        out.finish();
        return { code: codeForDone(), text: out.finalText };
      }
      continue;
    }
    out.finish();
    return { code: codeForDone(), text: out.finalText };
  }

  if (controller.signal.aborted) {
    return { code: EXIT_CODES.INTERRUPTED, text: out.finalText };
  }
  if (approvalRequired) return { code: EXIT_CODES.APPROVAL_REQUIRED, text: out.finalText };
  return { code: EXIT_CODES.ERROR, text: out.finalText };
}

export { DEFAULT_API_FORMAT };
