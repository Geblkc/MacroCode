/**
 * Kanonik tool tanımları (OpenAI function-calling bazlı).
 * Provider dönüşümleri saf fonksiyondur — test edilebilir.
 *
 * DİL NOTU: Bu açıklamalar **modele gönderilir** (kullanıcıya gösterilmez).
 * Bu yüzden İngilizce sabittir ve arayüz dilinden BAĞIMSIZDIR — locale
 * değişse bile değişmez. Model performansı ve araç çağrı tutarlılığı için.
 */
import type { ToolCall, ToolDefinition, ToolName } from './types';
import { createToolCallId } from './types';

export const CORE_TOOLS: ToolDefinition[] = [
  {
    name: 'read_file',
    description:
      'Read a file inside the project. Cannot leave the workspace root. Pages are limited to 2000 lines and 64 KiB; use offset+limit for large files. Returns next_offset/next_column for continuation (next_column continues a single very long line). Managed tool-output artifacts may also be read and paginated by their absolute path (<TEMP>/macrocode-artifacts/<workspace-key>/tool-output-*.log) or the legacy .macrocode/tool-outputs/<file>.log handle; other .macrocode files remain inaccessible.',
    parameters: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description:
            'Workspace-relative file path, or an absolute managed tool-output artifact path',
        },
        limit: { type: 'number', description: 'Max lines per page (default 2000, max 2000)' },
        offset: { type: 'number', description: 'Start line, 1-based (paginate for large files)' },
        column: {
          type: 'number',
          description:
            'Start character column within the offset line, 1-based (continue a long line)',
        },
        line_numbers: {
          type: 'boolean',
          description: 'Prefix each returned line with its 1-based file line number',
        },
      },
      required: ['path'],
      additionalProperties: false,
    },
  },
  {
    name: 'read_files',
    description:
      'Read several files inside the project in one call (max 10 paths), in parallel. Prefer this over calling read_file repeatedly when you need independent files: fewer round-trips, same per-file pagination limits (2000 lines / 64 KiB per file). Each file is returned under a "=== path ===" header; a failing file reports its error without failing the batch.',
    parameters: {
      type: 'object',
      properties: {
        paths: {
          type: 'array',
          description:
            'Workspace-relative file paths (or managed artifact paths), max 10 total. Each entry is either a string or {path, offset?, column?, limit?} for per-file pagination.',
          items: {
            anyOf: [
              { type: 'string' },
              {
                type: 'object',
                properties: {
                  path: { type: 'string' },
                  offset: { type: 'number' },
                  column: { type: 'number' },
                  limit: { type: 'number' },
                },
                required: ['path'],
              },
            ],
          },
        },
        limit: { type: 'number', description: 'Max lines per file (default 2000, max 2000)' },
        offset: { type: 'number', description: 'Start line, 1-based' },
        column: { type: 'number', description: 'Start character column, 1-based' },
        line_numbers: {
          type: 'boolean',
          description: 'Prefix each returned line with its 1-based file line number',
        },
      },
      required: ['paths'],
      additionalProperties: false,
    },
  },
  {
    name: 'list_dir',
    description: 'List a directory. Hidden and ignored files may be filtered out.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Workspace-relative directory (empty = root)' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'grep',
    description:
      'Search file contents in the project. Respects .gitignore/.ignore. Use regex:true for a regular expression, otherwise literal text. Narrow with path/include/caseSensitive/limit.',
    parameters: {
      type: 'object',
      properties: {
        pattern: { type: 'string' },
        path: { type: 'string', description: 'Subdirectory (empty = root)' },
        regex: { type: 'boolean', description: 'true means the pattern is a regex' },
        include: {
          type: 'string',
          description: 'Glob filter for file paths, e.g. *.ts or src/**/*.ts',
        },
        caseSensitive: {
          type: 'boolean',
          description: 'Case-sensitive match (default true)',
        },
        limit: {
          type: 'number',
          description: 'Max matching lines (default 100, max 2000)',
        },
      },
      required: ['pattern'],
      additionalProperties: false,
    },
  },
  {
    name: 'glob',
    description: 'Find files by a file name pattern (e.g. src/**/*.test.ts).',
    parameters: {
      type: 'object',
      properties: {
        pattern: { type: 'string', description: 'Glob pattern' },
        path: { type: 'string', description: 'Subdirectory (empty = root)' },
      },
      required: ['pattern'],
      additionalProperties: false,
    },
  },
  {
    name: 'lsp_diagnostics',
    description:
      'Get compiler/language-server diagnostics (errors, warnings) for one file. ' +
      'The matching language server is started on demand; if it is not installed the result explains how to install it.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Workspace-relative file path' },
        waitMs: {
          type: 'number',
          description: 'Max wait for fresh diagnostics (default 5000, max 30000)',
        },
      },
      required: ['path'],
      additionalProperties: false,
    },
  },
  {
    name: 'lsp_definition',
    description:
      'Go to definition: find where the symbol at a 1-based line/column is defined (language server).',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Workspace-relative file path' },
        line: { type: 'number', description: '1-based line' },
        column: { type: 'number', description: '1-based character column' },
      },
      required: ['path', 'line', 'column'],
      additionalProperties: false,
    },
  },
  {
    name: 'lsp_references',
    description: 'Find all references to the symbol at a 1-based line/column (language server).',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Workspace-relative file path' },
        line: { type: 'number', description: '1-based line' },
        column: { type: 'number', description: '1-based character column' },
        includeDeclaration: {
          type: 'boolean',
          description: 'Include the declaration itself (default true)',
        },
      },
      required: ['path', 'line', 'column'],
      additionalProperties: false,
    },
  },
  {
    name: 'lsp_hover',
    description:
      'Get type/documentation information for the symbol at a 1-based line/column (language server).',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Workspace-relative file path' },
        line: { type: 'number', description: '1-based line' },
        column: { type: 'number', description: '1-based character column' },
      },
      required: ['path', 'line', 'column'],
      additionalProperties: false,
    },
  },
  {
    name: 'propose_patch',
    description:
      'Propose new content for a file (produces a preview; it is not applied without approval).',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string' },
        content: { type: 'string', description: 'The COMPLETE new content of the file' },
      },
      required: ['path', 'content'],
      additionalProperties: false,
    },
  },
  {
    name: 'edit_file',
    description:
      'Edit an existing file in place (prefer this over rewriting the whole file). Default mode "replace" finds a code block (search) and replaces it with replace; add surrounding lines to make the match unique or set replace_all=true to replace every occurrence. mode="append" appends replace at end of file (also how to fill an empty file). mode="replace_lines" replaces the inclusive 1-based line range start_line..end_line with replace. Pass edits:[{search, replace, replaceAll?, mode?, start_line?, end_line?}] to apply several edits to one file atomically (all verified in memory first; nothing is written if any edit fails). Fuzzy whitespace/indentation matches are allowed but reported in a note — verify the diff.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Workspace-relative file path' },
        search: {
          type: 'string',
          description: 'Existing code block to replace (required for mode="replace")',
        },
        replace: {
          type: 'string',
          description: 'Replacement text (empty string deletes the matched block)',
        },
        replace_all: {
          type: 'boolean',
          description: 'Replace every occurrence instead of requiring a unique match',
        },
        mode: {
          type: 'string',
          enum: ['replace', 'append', 'replace_lines'],
          description: 'Edit mode (default "replace")',
        },
        start_line: { type: 'number', description: 'First line to replace (mode=replace_lines)' },
        end_line: {
          type: 'number',
          description: 'Last line to replace, inclusive (mode=replace_lines)',
        },
        base_hash: {
          type: 'string',
          description:
            'Optional version from the read_file meta line; edit fails if the file changed since that read',
        },
        edits: {
          type: 'array',
          description: 'Multiple edits applied atomically to the same file',
          items: {
            type: 'object',
            properties: {
              search: { type: 'string' },
              replace: { type: 'string' },
              replaceAll: { type: 'boolean' },
              mode: { type: 'string', enum: ['replace', 'append', 'replace_lines'] },
              start_line: { type: 'number' },
              end_line: { type: 'number' },
            },
            additionalProperties: false,
          },
        },
      },
      required: ['path'],
      additionalProperties: false,
    },
  },
  {
    name: 'write_file',
    description:
      'Create a NEW file (create-only; it fails if the file exists — use edit_file instead).',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Workspace-relative path of the new file' },
        content: { type: 'string', description: 'File content' },
      },
      required: ['path', 'content'],
      additionalProperties: false,
    },
  },
  {
    name: 'create_snapshot',
    description:
      'Take a point-in-time snapshot of the whole project before risky edits (respects ignore/secret rules; does not modify source files).',
    parameters: {
      type: 'object',
      properties: {
        label: { type: 'string', description: 'Optional short label for the snapshot' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'exec_readonly',
    description:
      'Run a READ-ONLY inspection command inside the workspace (preferred in plan/ask mode). ' +
      'Safe commands such as ls, cat, rg, find and git status/log/diff/show run without approval. ' +
      'Commands that can build, test, install or modify anything (npm test, git add, mkdir, …) require explicit user approval; anything outside the allowlist is refused.',
    parameters: {
      type: 'object',
      properties: {
        cmd: { type: 'string', description: 'Command (e.g. git)' },
        args: { type: 'array', items: { type: 'string' } },
        cwd: { type: 'string', description: 'Workspace-relative working directory' },
        timeoutMs: {
          type: 'number',
          description:
            'Optional timeout in ms (default: 30s normal, 120s test, 300s build; max 600000)',
        },
      },
      required: ['cmd'],
      additionalProperties: false,
    },
  },
  {
    name: 'exec',
    description:
      'Run a terminal command inside the workspace. Every command requires explicit user approval; commands that are not on the allowlist are shown to the user with a warning and can still be approved.',
    parameters: {
      type: 'object',
      properties: {
        cmd: { type: 'string', description: 'Command (e.g. npm)' },
        args: { type: 'array', items: { type: 'string' } },
        cwd: { type: 'string', description: 'Workspace-relative working directory' },
        timeoutMs: {
          type: 'number',
          description:
            'Optional timeout in ms (default: 30s normal, 120s test, 300s build; max 600000)',
        },
      },
      required: ['cmd'],
      additionalProperties: false,
    },
  },
  {
    name: 'todo',
    description:
      'Task tracking: add/complete/list. The state is derived from the conversation history.',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', description: "'add' | 'complete' | 'list'" },
        id: { type: 'string', description: 'Task id (optional for add, required for complete)' },
        text: { type: 'string', description: 'Task text (required for add)' },
      },
      required: ['action'],
      additionalProperties: false,
    },
  },
  {
    name: 'subagent',
    description:
      'Run a separate exploration/research task with a read-only subagent (it cannot write files or run commands). ' +
      'Use it for complex, broad research; you get the result as a single summary.',
    parameters: {
      type: 'object',
      properties: {
        task: {
          type: 'string',
          description: 'Sub-task definition (what to look for, which files to inspect)',
        },
      },
      required: ['task'],
      additionalProperties: false,
    },
  },
  {
    name: 'plan',
    description: 'Announce a multi-step task as a list of steps (each step is tracked with todo).',
    parameters: {
      type: 'object',
      properties: {
        steps: { type: 'array', items: { type: 'string' }, description: 'Ordered list of steps' },
      },
      required: ['steps'],
      additionalProperties: false,
    },
  },
];

/**
 * Faz 1 — takım delegasyon aracı.
 *
 * Yalnızca oturumda takım tanımlıysa modele sunulur (`deps.team`). Worker'lar
 * salt-okunur çalışır; bu araç yazma yetkisi vermez. `tasks` tek çağrıda
 * **paralel** yürütülür ve her görev için ayrı model kullanılabilir.
 */
export const TEAM_TOOLS: ToolDefinition[] = [
  {
    name: 'delegate',
    description:
      'Delegate research/analysis or scoped write tasks to teammate agents. Each task may target a ' +
      'different configured agent (different provider/model). Tasks run in parallel and you receive ' +
      "one compact report per task. In manual approval mode the task list waits for the user's " +
      'approval before any worker starts. Read-only workers cannot write, edit, or execute anything; ' +
      'workers marked CAN WRITE may modify files — in shared-root mode writes to the same file are serialized by a ' +
      'per-file workspace lock and stale patches are rejected; in isolated worktree mode each write worker runs on ' +
      'its own git branch and you merge branches afterwards with merge_worker. Write tasks MUST list the ' +
      'workspace-relative `files` they will modify: in shared-root mode two write tasks targeting the same file are ' +
      'rejected. If a VERIFIER teammate is configured, after workers finish delegate a review task ' +
      'to it (original request + acceptance criteria + changed files + worker reports), address ' +
      'its findings, re-verify at most once more, then run relevant tests yourself.',
    parameters: {
      type: 'object',
      properties: {
        tasks: {
          type: 'array',
          description:
            'Parallel tasks (1-6). Each task names one configured agent and the sub-task.',
          items: {
            type: 'object',
            properties: {
              agent: {
                type: 'string',
                description: 'Configured teammate id (see the [TEAM] roster in the system prompt).',
              },
              task: {
                type: 'string',
                description:
                  'Specific, self-contained sub-task (what to inspect and what to report).',
              },
              files: {
                type: 'array',
                items: { type: 'string' },
                description:
                  'Workspace-relative paths this task will create or modify. Required for write ' +
                  'agents so overlapping tasks can be rejected before any file is touched. Must ' +
                  'stay inside the workspace (no absolute paths, no "..").',
              },
            },
            required: ['agent', 'task'],
            additionalProperties: false,
          },
        },
      },
      required: ['tasks'],
      additionalProperties: false,
    },
  },
];

/**
 * A3 — atomik dal birleştirme aracı. Yalnızca worktree modundaki takımda
 * sunulur (`teamToolsFor`). Her çağrı kullanıcı onayına düşer (`policy.ts`);
 * çakışma varsa hiçbir dosya değişmeden başarısız olur.
 */
export const MERGE_WORKER_TOOL: ToolDefinition = {
  name: 'merge_worker',
  description:
    'Merge a finished write worker\'s git branch (from a delegation report\'s "worktree branch" line) ' +
    'into the current branch. Runs atomically: if the merge conflicts, it aborts and no files are changed; ' +
    "the worker worktree is preserved. Every merge requires the user's approval — the diff summary is shown " +
    'before anything is applied. Never edit files to resolve a merge conflict yourself; report it instead.',
  parameters: {
    type: 'object',
    properties: {
      branch: {
        type: 'string',
        description:
          'Team worktree branch from the delegation report, e.g. "macrocode/3fa85f64/reviewer".',
      },
    },
    required: ['branch'],
    additionalProperties: false,
  },
};

/**
 * P1 — paylaşılan takım görev panosu aracı (lead-only).
 *
 * Koordinatör işi görevlere böler, bağımlılık zinciri kurar ve `delegate`
 * çağrılarından önce `start`/`done` ile ilerlemeyi izler. Pano
 * `Session.teamTasks` içinde kalıcıdır; `dependsOn` tamamlanmadan görev
 * başlatılamaz/bitirilemez (motor `lib/engine/teamTasks.ts` bunu zorlar).
 */
export const TEAM_TASK_TOOL: ToolDefinition = {
  name: 'team_task',
  description:
    'Maintain the shared team task board. Actions: list, add (title, optional id/agent/dependsOn/files), ' +
    'start, done, fail (id + optional result). A task cannot start or finish until all of its dependsOn ' +
    'tasks are done. Break multi-step work into dependent tasks before delegating, then mark them as you go.',
  parameters: {
    type: 'object',
    properties: {
      action: {
        type: 'string',
        enum: ['list', 'add', 'start', 'done', 'fail'],
        description: 'Board action.',
      },
      id: {
        type: 'string',
        description: 'Task id (required for start/done/fail; optional for add).',
      },
      title: { type: 'string', description: 'Task title (required for add).' },
      agent: {
        type: 'string',
        description: 'Configured teammate id responsible for the task (optional, for add).',
      },
      dependsOn: {
        type: 'array',
        items: { type: 'string' },
        description: 'Task ids that must be done before this task can start (for add).',
      },
      files: {
        type: 'array',
        items: { type: 'string' },
        description: 'Workspace-relative files the task touches (optional, for add).',
      },
      result: { type: 'string', description: 'Short outcome note (optional, for done/fail).' },
    },
    required: ['action'],
    additionalProperties: false,
  },
};

/** Takım araç seti: görev panosu her modda, `merge_worker` yalnız worktree'de (lead-only). */
export function teamToolsFor(isolation?: string): ToolDefinition[] {
  const base = [...TEAM_TOOLS, TEAM_TASK_TOOL];
  return isolation === 'worktree' ? [...base, MERGE_WORKER_TOOL] : base;
}

export function getTool(name: string): ToolDefinition | undefined {
  return CORE_TOOLS.find((t) => t.name === name);
}

export function isKnownToolName(name: string): name is ToolName {
  return CORE_TOOLS.some((t) => t.name === name);
}

// ---------------------------------------------------------------- OpenAI ---

export interface OpenAIToolPayload {
  type: 'function';
  function: { name: string; description: string; parameters: Record<string, unknown> };
}

export function toOpenAITools(tools: ToolDefinition[]): OpenAIToolPayload[] {
  return tools.map((t) => ({
    type: 'function',
    function: { name: t.name, description: t.description, parameters: t.parameters },
  }));
}

/** OpenAI delta.tool_calls parçalarını biriktirip final ToolCall[] üretir. */
export function accumulateOpenAIToolCalls(
  deltas: Array<{
    index?: number;
    id?: string;
    function?: { name?: string; arguments?: string };
  }>,
): ToolCall[] {
  const byIndex = new Map<number, { id: string; name: string; argsText: string }>();
  for (const d of deltas) {
    const key = typeof d.index === 'number' ? d.index : 0;
    // Tek çağrılık eski test formu: index yoksa her eleman ayrı çağrı sayılırdı.
    // Gerçek OpenAI akışında index her zaman vardır; yoksa sırayı koru:
    // aynı index'e yığ, farklı çağrılar farklı index ile gelir.
    const slot = byIndex.get(key) ?? { id: '', name: '', argsText: '' };
    if (d.id) slot.id = d.id;
    if (d.function?.name) slot.name += d.function.name;
    if (d.function?.arguments) slot.argsText += d.function.arguments;
    byIndex.set(key, slot);
  }
  const out: ToolCall[] = [];
  for (const slot of byIndex.values()) {
    if (!slot.name) continue;
    out.push({
      id: slot.id || createToolCallId(),
      name: slot.name,
      args: safeParseArgs(slot.argsText),
    });
  }
  return out;
}

// -------------------------------------------------------------- Anthropic ---

export interface AnthropicToolPayload {
  name: string;
  description: string;
  input_schema: Record<string, unknown>;
}

export function toAnthropicTools(tools: ToolDefinition[]): AnthropicToolPayload[] {
  return tools.map((t) => ({
    name: t.name,
    description: t.description,
    input_schema: t.parameters,
  }));
}

export type AnthropicBlockAcc = {
  id: string;
  name: string;
  jsonText: string;
};

/** Anthropic: content_block_start(tool_use) + input_json_delta birikimi. */
export function accumulateAnthropicToolUse(
  starts: Array<{ id: string; name: string }>,
  jsonDeltas: string[],
): ToolCall[] {
  return starts.map((s, i) => ({
    id: s.id || createToolCallId(),
    name: s.name,
    args: safeParseArgs(jsonDeltas[i] ?? ''),
  }));
}

// ----------------------------------------------------------------- Gemini ---

export interface GeminiToolPayload {
  functionDeclarations: Array<{
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  }>;
}

export function toGeminiTools(tools: ToolDefinition[]): GeminiToolPayload {
  return {
    functionDeclarations: tools.map((t) => ({
      name: t.name,
      description: t.description,
      parameters: t.parameters,
    })),
  };
}

export function geminiFunctionCallToToolCall(
  fc: { id?: string; name?: string; args?: Record<string, unknown> },
  fallbackId?: string,
): ToolCall | null {
  if (!fc.name) return null;
  return {
    // Sunucunun verdiği id varsa korunur: functionResponse `id` alanı aynı
    // değeri taşımalı (Gemini 3 paralel çağrı eşleştirmesi).
    id: (typeof fc.id === 'string' && fc.id) || fallbackId || createToolCallId(),
    name: fc.name,
    args: (fc.args ?? {}) as Record<string, unknown>,
  };
}

// ------------------------------------------------------------------ ortak ---

export function safeParseArgs(text: string): Record<string, unknown> {
  if (!text.trim()) return {};
  try {
    const v: unknown = JSON.parse(text);
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      return v as Record<string, unknown>;
    }
    return { _value: v };
  } catch {
    return { _raw: text };
  }
}

/** ToolCall arg'larından string alanı güvenli oku. */
export function strArg(args: Record<string, unknown>, key: string, fallback = ''): string {
  const v = args[key];
  return typeof v === 'string' ? v : fallback;
}
