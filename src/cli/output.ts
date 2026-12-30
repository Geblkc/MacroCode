/**
 * Headless CLI çıktı katmanı — stdout (final yanıt / JSONL), stderr (araç
 * günlükleri). Test edilebilir: yazıcı akışları dışarıdan verilir.
 */
import type { AgentEvent } from '../lib/engine/types';

export interface CliWriters {
  stdout: (line: string) => void;
  stderr: (line: string) => void;
}

/** Olayları okunabilir günlük satırlarına veya JSONL'e çevirir. */
export function createOutput(writers: CliWriters, json: boolean) {
  let finalText = '';
  const jsonl = (obj: Record<string, unknown>) => writers.stdout(JSON.stringify(obj));
  const log = (msg: string) => writers.stderr(msg);

  return {
    get finalText(): string {
      return finalText;
    },
    onEvent(event: AgentEvent): void {
      if (json) {
        jsonl({ type: 'event', ...event });
      }
      switch (event.k) {
        case 'text':
          if (!json) finalText += event.delta;
          else finalText += event.delta;
          break;
        case 'tool_call':
          log(`[tool] ${event.call.name} ${JSON.stringify(event.call.args ?? {}).slice(0, 200)}`);
          break;
        case 'tool_result':
          log(
            `[tool result] ${event.id} ${event.ok ? 'ok' : 'error'} ${event.output.slice(0, 300)}`,
          );
          break;
        case 'tool_stream':
          log(`[${event.stream}] ${event.data}`);
          break;
        case 'notice':
          log(`[notice] ${event.text}`);
          break;
        case 'done':
          break;
        default:
          break;
      }
    },
    finish(): void {
      if (json) jsonl({ type: 'result', text: finalText });
      else writers.stdout(finalText.endsWith('\n') ? finalText : `${finalText}\n`);
    },
    error(message: string): void {
      if (json) jsonl({ type: 'error', message });
      log(`✗ ${message}`);
    },
  };
}
