/**
 * Headless CLI giriş noktası.
 *
 * Kullanım:
 *   macrocode --prompt "Görevi tamamla" --workspace /workspace \
 *     --provider openai --api-format openai-chat \
 *     --base-url http://proxy:8080/v1 --model model-adi \
 *     --context-window 128000 --max-output-tokens 32768 \
 *     --auto-approve --max-steps 100
 *
 * Çıkış kodları: 0 başarılı, 1 hata, 2 argüman/config, 3 max-steps,
 * 4 onay politikası, 130 interrupt.
 */
import { promises as fsp } from 'node:fs';
import { CliArgError, parseCliArgs, resolveCliConfig } from './args';
import { loadCliConfigFile } from './config';
import { EXIT_CODES } from './exitCodes';
import { runHeadless } from './headlessAgent';

const VERSION = '1.4.6';

const HELP = `MacroCode headless CLI — non-interactive coding agent for containers.

Usage:
  macrocode --prompt "<task>" --workspace <dir> --provider <openai|anthropic|gemini> \\
    --api-format <openai-chat|anthropic-messages|gemini> --base-url <url> \\
    --model <name> [--context-window N] [--max-output-tokens N] \\
    [--auto-approve] [--max-steps N] [--json]

Options:
  --prompt "<text>"           Task prompt (required unless --prompt-file/stdin)
  --prompt-file <file>        Read the task prompt from a file
  --workspace <dir>           Workspace root (default: current directory)
  --provider <name>           openai | anthropic | gemini
  --api-format <format>       openai-chat | anthropic-messages | gemini
  --base-url <url>            Model endpoint / proxy base URL (required)
  --model <name>              Model id (required)
  --api-key-env <name>        Env var holding the API key (default: MACROCODE_API_KEY)
  --config <file>             JSON config file
  --context-window <n>        Context window override
  --max-output-tokens <n>     Max output tokens override
  --auto-approve              Approve tool calls without prompting (container use)
  --max-steps <n>             Step budget (default: 100)
  --mode <build|plan|ask>     Agent mode (default: build)
  --json                      Emit events as JSONL
  --offline                   Model endpoint only (default, cannot be disabled)
  --help, -h                  Show this help
  --version                   Print version

Exit codes: 0 ok, 1 error, 2 invalid args/config, 3 max steps,
4 approval required, 130 interrupted.

See docs/HEADLESS.md for details.`;

async function readPrompt(args: ReturnType<typeof parseCliArgs>): Promise<string | undefined> {
  if (args.prompt !== undefined) return args.prompt;
  if (args.promptFile) {
    return fsp.readFile(args.promptFile, 'utf8');
  }
  if (!process.stdin.isTTY) {
    const chunks: Buffer[] = [];
    for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk));
    const text = Buffer.concat(chunks).toString('utf8');
    return text.trim() ? text : undefined;
  }
  return undefined;
}

export async function main(argv: string[] = process.argv.slice(2)): Promise<number> {
  let parsed;
  try {
    parsed = parseCliArgs(argv);
  } catch (e) {
    process.stderr.write(`✗ ${e instanceof Error ? e.message : String(e)}\n`);
    return EXIT_CODES.INVALID_ARGS;
  }
  if (parsed.help) {
    process.stdout.write(`${HELP}\n`);
    return EXIT_CODES.OK;
  }
  if (parsed.version) {
    process.stdout.write(`${VERSION}\n`);
    return EXIT_CODES.OK;
  }

  const writers = {
    stdout: (line: string) => process.stdout.write(line),
    stderr: (line: string) => process.stderr.write(`${line}\n`),
  };

  try {
    const config = parsed.config ? await loadCliConfigFile(parsed.config) : null;
    const stdinPrompt = await readPrompt(parsed);
    const cfg = resolveCliConfig({
      args: parsed,
      env: process.env,
      config,
      ...(stdinPrompt !== undefined ? { stdinPrompt } : {}),
    });
    try {
      await fsp.access(cfg.workspace);
    } catch {
      process.stderr.write(`✗ workspace bulunamadı: ${cfg.workspace}\n`);
      return EXIT_CODES.INVALID_ARGS;
    }

    const controller = new AbortController();
    let interrupted = false;
    const onSignal = () => {
      interrupted = true;
      controller.abort();
    };
    process.on('SIGINT', onSignal);
    process.on('SIGTERM', onSignal);

    try {
      const result = await runHeadless(cfg, writers, { signal: controller.signal });
      if (interrupted) return EXIT_CODES.INTERRUPTED;
      return result.code;
    } finally {
      process.off('SIGINT', onSignal);
      process.off('SIGTERM', onSignal);
    }
  } catch (e) {
    if (e instanceof CliArgError) {
      writers.stderr(`✗ ${e.message}`);
      return EXIT_CODES.INVALID_ARGS;
    }
    writers.stderr(`✗ ${e instanceof Error ? e.message : String(e)}`);
    return EXIT_CODES.ERROR;
  }
}

// Doğrudan çalıştırıldığında (ne zaman import edilirse edilsin) çalıştır.
const isDirect =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  /(?:^|\/)(?:macrocode|main)\.(?:m?js|ts)$/.test(process.argv[1] ?? '');
if (isDirect) {
  void main().then((code) => {
    process.exitCode = code;
  });
}
