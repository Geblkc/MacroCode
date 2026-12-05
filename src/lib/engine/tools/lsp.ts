/**
 * Faz 2 — LSP araçları (Tauri invoke wrapper).
 *
 * Dil sunucusu Rust tarafında yönetilir; bu katman yalnızca yapılandırılmış
 * sonucu modele tek metin olarak biçimlendirir. Sunucu kurulu değilse Rust
 * anlaşılır bir kurulum ipucu döndürür.
 */
import { strArg } from '../toolspec';
import type { ToolCall } from '../types';
import { decideTool } from '../policy';
import { t } from '../../i18n/core';

interface LspLocation {
  path: string;
  line: number;
  column: number;
  end_line: number;
  end_column: number;
}

interface LspDiagnostic {
  path: string;
  line: number;
  column: number;
  end_line: number;
  end_column: number;
  severity: string;
  message: string;
  source?: string;
  code?: string;
}

interface LspDiagnosticsResult {
  path: string;
  server: string;
  language: string;
  diagnostics: LspDiagnostic[];
  pending: boolean;
}

interface LspHoverResult {
  text: string;
  location?: LspLocation;
}

async function invokeRust<T>(cmd: string, args: Record<string, unknown>): Promise<T> {
  if (typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<T>(cmd, args);
  }
  throw new Error(`${cmd} yalnızca Tauri'de çalışır · masaüstü uygulamada dene`);
}

function intArg(args: Record<string, unknown>, key: string): number {
  const raw = args[key];
  if (typeof raw === 'number' && Number.isFinite(raw)) return Math.max(1, Math.floor(raw));
  return 1;
}

function formatLocation(loc: LspLocation): string {
  return `${loc.path}:${loc.line}:${loc.column}`;
}

function ensurePath(call: ToolCall): string {
  const path = strArg(call.args, 'path', '');
  if (!path) throw new Error('path gerekli');
  return path;
}

export async function toolLspDiagnostics(root: string, call: ToolCall): Promise<string> {
  const d = decideTool('lsp_diagnostics', call.args, 'manual');
  if (!d.allowed) throw new Error(d.reason ?? t('tool.forbiddenPath'));
  const path = ensurePath(call);
  const waitRaw = call.args.waitMs;
  const waitMs =
    typeof waitRaw === 'number' && Number.isFinite(waitRaw)
      ? Math.min(30_000, Math.max(0, Math.floor(waitRaw)))
      : undefined;
  const out = await invokeRust<LspDiagnosticsResult>('lsp_diagnostics', {
    root,
    path,
    ...(waitMs !== undefined ? { waitMs } : {}),
  });
  if (out.diagnostics.length === 0) {
    return out.pending ? `${t('tool.noDiagnostics')} (pending)` : t('tool.noDiagnostics');
  }
  const lines = out.diagnostics.map((diag) => {
    const loc = `${diag.path}:${diag.line}:${diag.column}`;
    const code = diag.code ? ` [${diag.code}]` : '';
    const source = diag.source ? ` (${diag.source})` : '';
    return `${loc} ${diag.severity}: ${diag.message}${code}${source}`;
  });
  if (out.pending) lines.push('[diagnostics pending]');
  return lines.join('\n');
}

export async function toolLspDefinition(root: string, call: ToolCall): Promise<string> {
  const d = decideTool('lsp_definition', call.args, 'manual');
  if (!d.allowed) throw new Error(d.reason ?? t('tool.forbiddenPath'));
  const path = ensurePath(call);
  const locations = await invokeRust<LspLocation[]>('lsp_definition', {
    root,
    path,
    line: intArg(call.args, 'line'),
    column: intArg(call.args, 'column'),
  });
  if (locations.length === 0) return t('tool.noDefinitions');
  return locations.map(formatLocation).join('\n');
}

export async function toolLspReferences(root: string, call: ToolCall): Promise<string> {
  const d = decideTool('lsp_references', call.args, 'manual');
  if (!d.allowed) throw new Error(d.reason ?? t('tool.forbiddenPath'));
  const path = ensurePath(call);
  const includeDeclaration = call.args.includeDeclaration !== false;
  const locations = await invokeRust<LspLocation[]>('lsp_references', {
    root,
    path,
    line: intArg(call.args, 'line'),
    column: intArg(call.args, 'column'),
    includeDeclaration,
  });
  if (locations.length === 0) return t('tool.noReferences');
  return locations.map(formatLocation).join('\n');
}

export async function toolLspHover(root: string, call: ToolCall): Promise<string> {
  const d = decideTool('lsp_hover', call.args, 'manual');
  if (!d.allowed) throw new Error(d.reason ?? t('tool.forbiddenPath'));
  const path = ensurePath(call);
  const out = await invokeRust<LspHoverResult>('lsp_hover', {
    root,
    path,
    line: intArg(call.args, 'line'),
    column: intArg(call.args, 'column'),
  });
  if (!out.text.trim()) return t('tool.noHover');
  return out.location ? `${out.text}\n— ${formatLocation(out.location)}` : out.text;
}

export async function runLspTool(root: string, call: ToolCall): Promise<string> {
  if (call.name === 'lsp_diagnostics') return toolLspDiagnostics(root, call);
  if (call.name === 'lsp_definition') return toolLspDefinition(root, call);
  if (call.name === 'lsp_references') return toolLspReferences(root, call);
  if (call.name === 'lsp_hover') return toolLspHover(root, call);
  throw new Error(`bilinmeyen lsp aracı: ${call.name}`);
}
