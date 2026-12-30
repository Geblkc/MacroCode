/**
 * Headless CLI argüman ayrıştırma — saf modül (test edilebilir).
 *
 * Öncelik: CLI bayrağı > env > config dosyası > varsayılan.
 * API anahtarı komut satırında düz metin kabul edilmez (yalnızca env adı).
 */
import type { ProviderApiFormat, ProviderTargetProvider } from '../lib/providers/types';

export interface CliLimits {
  contextWindow?: number;
  maxOutputTokens?: number;
}

export interface RawCliArgs {
  prompt?: string;
  promptFile?: string;
  workspace?: string;
  provider?: ProviderTargetProvider;
  apiFormat?: ProviderApiFormat;
  baseUrl?: string;
  model?: string;
  apiKeyEnv?: string;
  config?: string;
  contextWindow?: number;
  maxOutputTokens?: number;
  autoApprove?: boolean;
  maxSteps?: number;
  mode?: string;
  json?: boolean;
  offline?: boolean;
  help?: boolean;
  version?: boolean;
}

/** Testler/çağıranlar için: bilinen tüm bayraklar. */
export const CLI_USAGE_FLAGS: readonly string[] = [
  '--prompt',
  '--prompt-file',
  '--workspace',
  '--provider',
  '--api-format',
  '--base-url',
  '--model',
  '--api-key-env',
  '--config',
  '--context-window',
  '--max-output-tokens',
  '--auto-approve',
  '--max-steps',
  '--mode',
  '--json',
  '--offline',
  '--help',
  '--version',
];

export class CliArgError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CliArgError';
  }
}

const FLAGS_WITH_VALUE = new Set([
  '--prompt',
  '--prompt-file',
  '--workspace',
  '--provider',
  '--api-format',
  '--base-url',
  '--model',
  '--api-key',
  '--api-key-env',
  '--config',
  '--context-window',
  '--max-output-tokens',
  '--max-steps',
  '--mode',
]);

function parseIntFlag(name: string, raw: string): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0 || Math.floor(n) !== n) {
    throw new CliArgError(`${name} pozitif bir tamsayı olmalı: ${raw}`);
  }
  return n;
}

export function parseCliArgs(argv: readonly string[]): RawCliArgs {
  const out: RawCliArgs = {};
  for (let i = 0; i < argv.length; i++) {
    let arg = argv[i];
    let inlineValue: string | undefined;
    const eq = arg.indexOf('=');
    if (arg.startsWith('--') && eq > 0) {
      inlineValue = arg.slice(eq + 1);
      arg = arg.slice(0, eq);
    }
    const value = (): string => {
      if (inlineValue !== undefined) return inlineValue;
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) {
        throw new CliArgError(`${arg} bir değer bekliyor`);
      }
      i += 1;
      return next;
    };
    if (!arg.startsWith('--') && arg !== '-h' && arg !== '-v') {
      throw new CliArgError(`beklenmeyen argüman: ${arg}`);
    }
    switch (arg) {
      case '--prompt':
        out.prompt = value();
        break;
      case '--prompt-file':
        out.promptFile = value();
        break;
      case '--workspace':
        out.workspace = value();
        break;
      case '--provider':
        out.provider = value() as ProviderTargetProvider;
        break;
      case '--api-format':
        out.apiFormat = value() as ProviderApiFormat;
        break;
      case '--base-url':
        out.baseUrl = value();
        break;
      case '--model':
        out.model = value();
        break;
      case '--api-key':
        throw new CliArgError(
          '--api-key desteklenmez: API anahtarını MACROCODE_API_KEY veya --api-key-env ile geç',
        );
      case '--api-key-env':
        out.apiKeyEnv = value();
        break;
      case '--config':
        out.config = value();
        break;
      case '--context-window':
        out.contextWindow = parseIntFlag(arg, value());
        break;
      case '--max-output-tokens':
        out.maxOutputTokens = parseIntFlag(arg, value());
        break;
      case '--auto-approve':
        out.autoApprove = true;
        break;
      case '--max-steps':
        out.maxSteps = parseIntFlag(arg, value());
        break;
      case '--mode':
        out.mode = value();
        break;
      case '--json':
        out.json = true;
        break;
      case '--offline':
        out.offline = true;
        break;
      case '--help':
      case '-h':
        out.help = true;
        break;
      case '-v':
        out.version = true;
        break;
      case '--version':
        out.version = true;
        break;
      default:
        if (FLAGS_WITH_VALUE.has(arg)) {
          throw new CliArgError(`${arg} desteklenmiyor`);
        }
        throw new CliArgError(`bilinmeyen bayrak: ${arg}`);
    }
  }
  return out;
}

export interface CliConfigFile {
  provider?: string;
  apiFormat?: string;
  baseUrl?: string;
  model?: string;
  apiKeyEnv?: string;
  limits?: CliLimits;
  offline?: boolean;
  autoApprove?: boolean;
  maxSteps?: number;
  workspace?: string;
  mode?: string;
}

export interface ResolvedCliConfig {
  prompt: string;
  workspace: string;
  provider: ProviderTargetProvider;
  apiFormat: ProviderApiFormat;
  baseUrl: string;
  model: string;
  apiKey: string;
  contextWindow?: number;
  maxOutputTokens?: number;
  autoApprove: boolean;
  maxSteps: number;
  mode: string;
  json: boolean;
  offline: boolean;
}

export interface ResolveInput {
  args: RawCliArgs;
  env: Record<string, string | undefined>;
  config: CliConfigFile | null;
  stdinPrompt?: string;
}

function pick<T>(...values: Array<T | undefined>): T | undefined {
  for (const v of values) {
    if (v !== undefined && (typeof v !== 'string' || v.trim() !== '')) return v;
  }
  return undefined;
}

/** Tüm kaynakları tek yapılandırmada birleştirir (öncelik sırasıyla). */
export function resolveCliConfig(input: ResolveInput): ResolvedCliConfig {
  const { args, env, config } = input;
  const prompt = pick(args.prompt, input.stdinPrompt);
  if (!prompt || !prompt.trim()) {
    throw new CliArgError('görev gerekli: --prompt, --prompt-file veya stdin');
  }
  const workspace =
    pick(args.workspace, env.MACROCODE_WORKSPACE, config?.workspace) ?? process.cwd();
  const provider =
    pick(
      args.provider,
      env.MACROCODE_PROVIDER as ProviderTargetProvider | undefined,
      config?.provider as ProviderTargetProvider | undefined,
    ) ??
    (env.MACROCODE_API_FORMAT === 'anthropic-messages'
      ? 'anthropic'
      : env.MACROCODE_API_FORMAT === 'gemini'
        ? 'gemini'
        : 'openai');
  const apiFormat =
    pick(
      args.apiFormat,
      env.MACROCODE_API_FORMAT as ProviderApiFormat | undefined,
      config?.apiFormat as ProviderApiFormat | undefined,
    ) ??
    (provider === 'anthropic'
      ? 'anthropic-messages'
      : provider === 'gemini'
        ? 'gemini'
        : 'openai-chat');
  const baseUrl = pick(args.baseUrl, env.MACROCODE_BASE_URL, config?.baseUrl);
  if (!baseUrl) throw new CliArgError('--base-url veya MACROCODE_BASE_URL gerekli');
  const model = pick(args.model, env.MACROCODE_MODEL, config?.model);
  if (!model) throw new CliArgError('--model veya MACROCODE_MODEL gerekli');
  const keyEnvName = pick(args.apiKeyEnv, config?.apiKeyEnv) ?? 'MACROCODE_API_KEY';
  const apiKey = env[keyEnvName] ?? '';
  if (!apiKey.trim()) throw new CliArgError(`API anahtarı eksik: ${keyEnvName} ortam değişkeni`);

  const contextWindow = pick(
    args.contextWindow,
    env.MACROCODE_CONTEXT_WINDOW ? Number(env.MACROCODE_CONTEXT_WINDOW) : undefined,
    config?.limits?.contextWindow,
  );
  const maxOutputTokens = pick(
    args.maxOutputTokens,
    env.MACROCODE_MAX_OUTPUT_TOKENS ? Number(env.MACROCODE_MAX_OUTPUT_TOKENS) : undefined,
    config?.limits?.maxOutputTokens,
  );
  const maxStepsRaw = pick(
    args.maxSteps,
    env.MACROCODE_MAX_STEPS ? Number(env.MACROCODE_MAX_STEPS) : undefined,
    config?.maxSteps,
  );
  const autoApprove = Boolean(args.autoApprove ?? config?.autoApprove ?? false);
  const offline = args.offline ?? config?.offline ?? true;
  return {
    prompt: prompt.trim(),
    workspace,
    provider,
    apiFormat,
    baseUrl: baseUrl.trim().replace(/\/+$/, ''),
    model,
    apiKey,
    ...(contextWindow ? { contextWindow } : {}),
    ...(maxOutputTokens ? { maxOutputTokens } : {}),
    autoApprove,
    maxSteps: maxStepsRaw && maxStepsRaw > 0 ? Math.floor(maxStepsRaw) : 100,
    mode: pick(args.mode, config?.mode) ?? 'build',
    json: Boolean(args.json),
    offline,
  };
}
