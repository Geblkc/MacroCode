/**
 * D2 — canlı çok-sağlayıcı pilot harness'ı.
 *
 * Normal `npm test` koşusunda ATLANIR. Gerçek koşum için anahtarlar ortamdan
 * verilir (secret'lar kodda/logda ASLA yer almaz):
 *
 *   MACROCODE_D2_LIVE=1 \
 *   MACROCODE_D2_EVREN_API_KEY=… MACROCODE_D2_NVIDIA_API_KEY=… \
 *   npx vitest run src/lib/engine/teamLivePilot.test.ts
 *
 * Bu harness React/Tauri katmanını değil, motoru (`createAgentRun` +
 * `executeDelegation`) gerçek sağlayıcılardan geçirir; dosya araçları izole
 * bir tmp kökünde Node fs ile uygulanır. UI/stats/kilit göstergesi gibi
 *gui maddeleri `docs/TEAM-PILOT-CHECKLIST.md` §3'te ayrıca doğrulanır.
 */
import { describe, expect, it } from 'vitest';
import { execFile } from 'node:child_process';
import { appendFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { promisify } from 'node:util';
import { createAgentRun, type AgentDeps } from './agent';
import type { AgentEvent } from './types';
import {
  buildWorkerSystemPrompt,
  executeDelegation,
  normalizeTeamSpec,
  teamRosterPrompt,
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
import { resolveModels, setActiveLiveCatalog } from '../providers';
import { supportsTools } from './providers';
import { formatProviderError } from '../providers/common';
import type { AgentProfile, Model, Provider } from '../../types';
import type { ToolCall } from './types';

const execFileAsync = promisify(execFile);

const LIVE = process.env.MACROCODE_D2_LIVE === '1';
const EVREN_KEY = process.env.MACROCODE_D2_EVREN_API_KEY?.trim() ?? '';
const NVIDIA_KEY = process.env.MACROCODE_D2_NVIDIA_API_KEY?.trim() ?? '';

const LEAD_MODEL = 'evren/deepseek-v4.1-flash';
const WRITER_MODEL = 'qwen/qwen4-35b-a3b';
const READER_MODEL = 'evren/qwen3.8-flash-next';

const NVIDIA_MODEL: Model = {
  id: WRITER_MODEL,
  name: 'Qwen4 35B A3B (NVIDIA pilot)',
  provider: 'nvidia',
  contextWindow: 131_072,
  supportsVision: false,
  maxOutput: 8_192,
  capabilities: { tools: true, vision: false, reasoning: false },
};

// Uygulama boot'ta canlı kataloğu globale set eder; harness da aynı yolu
// izler (yoksa NVIDIA modeli registry'de yok → supportsTools false döner).
if (LIVE) {
  setActiveLiveCatalog({
    evren: { fetchedAt: Date.now(), models: [{ id: LEAD_MODEL }, { id: READER_MODEL }] },
    nvidia: { fetchedAt: Date.now(), models: [{ id: WRITER_MODEL }] },
  });
}
const REGISTRY: Model[] = [...resolveModels([])];
if (!REGISTRY.some((m) => m.id === WRITER_MODEL)) REGISTRY.push(NVIDIA_MODEL);

const PROFILES: AgentProfile[] = normalizeTeamSpec({
  profiles: [
    {
      id: 'writer',
      name: 'Writer',
      provider: 'nvidia',
      model: WRITER_MODEL,
      mode: 'build',
      write: true,
      writePaths: ['src'],
    },
    {
      id: 'writer2',
      name: 'Writer 2',
      provider: 'nvidia',
      model: WRITER_MODEL,
      mode: 'build',
      write: true,
      writePaths: ['src'],
    },
    {
      id: 'reader',
      name: 'Reader',
      provider: 'evren',
      model: READER_MODEL,
      mode: 'ask',
    },
  ],
})!.profiles;

function keyFor(provider: Provider): string {
  // Dinamik okuma: 3.7 senaryosu NVIDIA anahtarını geçici geçersiz yapabilir.
  if (provider === 'evren') return process.env.MACROCODE_D2_EVREN_API_KEY?.trim() || EVREN_KEY;
  if (provider === 'nvidia') return process.env.MACROCODE_D2_NVIDIA_API_KEY?.trim() || NVIDIA_KEY;
  return '';
}

interface PilotStats {
  starts: number;
  durations: Record<string, number>;
  usage: Record<string, { input: number; output: number; reasoning: number }>;
  calls: Array<{ agent: string; name: string; args: Record<string, unknown> }>;
  results: Array<{ agent: string; id: string; ok: boolean; output: string }>;
}

function newStats(): PilotStats {
  return { starts: 0, durations: {}, usage: {}, calls: [], results: [] };
}

async function logPilot(label: string, data: Record<string, unknown>): Promise<void> {
  const line = JSON.stringify({ ts: new Date().toISOString(), label, ...data });
  // eslint-disable-next-line no-console -- canlı pilot ölçüm çıktısı (bilinçli)
  console.log('[D2]', line);
  const outPath = process.env.MACROCODE_D2_OUT;
  if (outPath) {
    try {
      await appendFile(outPath, line + '\n', 'utf8');
    } catch {
      // Ölçüm dosyası yazılamasa da pilot sürer.
    }
  }
}

function addUsage(stats: PilotStats, agent: string, usage: unknown): void {
  if (!usage || typeof usage !== 'object') return;
  const u = usage as Record<string, unknown>;
  const cur = stats.usage[agent] ?? { input: 0, output: 0, reasoning: 0 };
  cur.input += Number(u.input ?? 0) || 0;
  cur.output += Number(u.output ?? 0) || 0;
  cur.reasoning += Number(u.reasoning ?? 0) || 0;
  stats.usage[agent] = cur;
}

/** İzole kök içinde güvenli göreli yol çözer (uygulama jail'inin pilot eşi). */
function safePath(root: string, raw: unknown): string {
  const rel = String(raw ?? '')
    .replace(/\\/g, '/')
    .replace(/^\.\//, '');
  if (!rel || rel.startsWith('/') || /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(rel)) {
    throw new Error(`unsafe path: ${String(raw)}`);
  }
  const segments = rel.split('/');
  if (segments.some((s) => s === '..' || s === '.git' || s === '.macrocode')) {
    throw new Error(`unsafe path: ${rel}`);
  }
  const abs = resolve(root, rel);
  const base = resolve(root);
  if (abs !== base && !abs.startsWith(base + sep)) throw new Error(`path escapes root: ${rel}`);
  return abs;
}

async function walk(root: string, dir: string, out: string[]): Promise<void> {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.name === '.git' || entry.name === 'node_modules') continue;
    const abs = join(dir, entry.name);
    if (entry.isDirectory()) await walk(root, abs, out);
    else out.push(relative(root, abs).replace(/\\/g, '/'));
  }
}

/**
 * Pilot dosya araçları. Gerçek uygulama Rust araçlarını kullanır; bu eş
 * yalnız motor+sağlayıcı davranışını ölçmek içindir (kök tmp ile sınırlı).
 */
function pilotRunTool(root: string, _agent: string, _stats: PilotStats) {
  return async (call: ToolCall): Promise<string> => {
    const args = (call.args ?? {}) as Record<string, unknown>;
    // Çağrı kaydı onEvent üzerinden tutulur (çift sayımı önlemek için burada yok).
    switch (call.name) {
      case 'read_file': {
        const abs = safePath(root, args.path);
        const text = await readFile(abs, 'utf8');
        const offset = Math.max(1, Number(args.offset ?? 1) || 1);
        const limit = Math.min(2000, Math.max(1, Number(args.limit ?? 2000) || 2000));
        return text
          .split('\n')
          .slice(offset - 1, offset - 1 + limit)
          .join('\n');
      }
      case 'list_dir': {
        const abs = args.path ? safePath(root, args.path) : root;
        const files: string[] = [];
        await walk(root, abs, files);
        return files.slice(0, 500).join('\n') || '(empty)';
      }
      case 'glob': {
        const files: string[] = [];
        await walk(root, root, files);
        const rawPattern = String(args.pattern ?? '').replace(/\\/g, '/');
        const prefix = rawPattern.replace(/\*.*$/, '').replace(/\/$/, '');
        return files
          .filter((f) => !prefix || f.startsWith(prefix))
          .slice(0, 500)
          .join('\n');
      }
      case 'grep': {
        const files: string[] = [];
        await walk(root, args.path ? safePath(root, String(args.path)) : root, files);
        const needle = String(args.pattern ?? '');
        const re =
          args.regex === true ? new RegExp(needle, args.caseSensitive === false ? 'i' : '') : null;
        const hits: string[] = [];
        for (const rel of files.slice(0, 500)) {
          const text = await readFile(join(root, rel), 'utf8').catch(() => '');
          const lines = text.split('\n');
          lines.forEach((line, i) => {
            const hit = re ? re.test(line) : line.includes(needle);
            if (hit) hits.push(`${rel}:${i + 1}:${line.slice(0, 200)}`);
          });
          if (hits.length >= 100) break;
        }
        return hits.join('\n') || '(no matches)';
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
        if (!before.includes(search))
          throw new Error(`search text not found in ${String(args.path)}`);
        await writeFile(abs, before.replace(search, String(args.replace ?? '')), 'utf8');
        return `edited ${String(args.path)}`;
      }
      case 'exec_readonly': {
        const cmd = String(args.cmd ?? '');
        const argv = Array.isArray(args.args)
          ? args.args.filter((a): a is string => typeof a === 'string')
          : [];
        const allowed =
          (cmd === 'npm' && argv[0] === 'test') ||
          (cmd === 'git' && ['status', 'log', 'diff', 'show'].includes(argv[0] ?? ''));
        if (!allowed) throw new Error(`pilot exec_readonly allowlist: ${cmd} ${argv.join(' ')}`);
        const { stdout, stderr } = await execFileAsync(cmd, argv, {
          cwd: root,
          timeout: 120_000,
          maxBuffer: 1024 * 1024,
        }).catch((e: unknown) => {
          const err = e as { stdout?: string; stderr?: string; message?: string };
          throw new Error(
            (err.stderr || err.stdout || err.message || 'exec failed').slice(0, 2000),
          );
        });
        return `${stdout}${stderr}`.slice(0, 8000) || '(no output)';
      }
      case 'todo':
      case 'plan':
        return 'pilot: plan/todo accepted (no-op)';
      case 'create_snapshot':
        return 'pilot: snapshot skipped';
      default:
        if (call.name.startsWith('lsp_')) return 'pilot: diagnostics unavailable';
        throw new Error(`pilot tool unsupported: ${call.name}`);
    }
  };
}

async function makeWorkspace(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'macrocode-d2-'));
  await mkdir(join(root, 'src'), { recursive: true });
  await mkdir(join(root, 'test'), { recursive: true });
  await writeFile(join(root, 'src/a.ts'), 'export const pilotA = "before-a";\n');
  await writeFile(join(root, 'src/b.ts'), 'export const pilotB = "before-b";\n');
  await writeFile(
    join(root, 'test/pilot.test.mjs'),
    'import assert from "node:assert/strict";\nimport { readFile } from "node:fs/promises";\nimport test from "node:test";\nconst a = await readFile(new URL("../src/a.ts", import.meta.url), "utf8");\ntest("fixture", () => assert.match(a, /pilotA/));\n',
  );
  await writeFile(
    join(root, 'package.json'),
    '{"name":"d2-pilot","private":true,"type":"module","scripts":{"test":"node --test test/*.test.mjs"}}\n',
  );
  return root;
}

function makeRunWorker(root: string, stats: PilotStats) {
  return async (req: TeamWorkerRequest): Promise<TeamWorkerResult> => {
    const profile = req.profile;
    const started = Date.now();
    const agent = profile.id;
    const key = keyFor(profile.provider);
    if (!key) return { text: '', steps: 0, error: `${profile.provider} key missing (pilot env)` };
    if (!supportsTools(profile.provider, profile.model, [])) {
      // REGISTRY canlı katalog eşidir; yine de savunma amaçlı net hata.
      return { text: '', steps: 0, error: `${profile.model} araç desteklemiyor (pilot registry)` };
    }
    const writable = workerWriteAllowed(profile, 'auto-edit');
    const workerMode = workerEffectiveMode(profile, 'auto-edit');
    const ctx = buildSubagentContext(req.history, subagentContextBudget(profile.model, []));
    const ctrl = new AbortController();
    const onAbort = () => ctrl.abort();
    if (req.signal) {
      if (req.signal.aborted) ctrl.abort();
      else req.signal.addEventListener('abort', onAbort, { once: true });
    }
    try {
      const run = createAgentRun([...ctx.history, { role: 'user', content: req.task }], {
        provider: profile.provider,
        apiKey: key,
        model: profile.model,
        agentName: profile.name,
        agentId: profile.id,
        agentMode: workerMode,
        toolsMode: workerMode,
        disallowTools: workerBlockedTools(writable),
        ...(profile.writePaths?.length ? { writePaths: profile.writePaths } : {}),
        maxSteps: 6,
        systemPrompt: buildWorkerSystemPrompt(profile, '', req.files, writable),
        workspaceRoot: root,
        approvalMode: 'auto-edit',
        signal: ctrl.signal,
        registry: REGISTRY,
        runToolImpl: pilotRunTool(root, agent, stats),
        onEvent: (e: AgentEvent) => {
          if (e.k === 'tool_call')
            stats.calls.push({ agent, name: e.call.name, args: e.call.args });
          if (e.k === 'tool_result')
            stats.results.push({ agent, id: e.id, ok: e.ok, output: e.output });
          if (e.k === 'usage') addUsage(stats, agent, e.usage);
        },
      } satisfies AgentDeps);
      const result = await run.step();
      if (result.kind === 'needs-approval') {
        const message = workerApprovalNotice(
          profile.name,
          result.pending.map((c) => String(c.name)),
        );
        return { text: '', steps: 0, error: message };
      }
      addUsage(stats, agent, result.usage);
      return { text: capSubagentResult(result.text).text, steps: result.steps };
    } catch (e) {
      if (ctrl.signal.aborted) return { text: '', steps: 0, error: 'cancelled' };
      return {
        text: '',
        steps: 0,
        error: formatProviderError(e) ?? (e instanceof Error ? e.message : String(e)),
      };
    } finally {
      stats.durations[agent] = (stats.durations[agent] ?? 0) + (Date.now() - started);
      if (req.signal) req.signal.removeEventListener('abort', onAbort);
    }
  };
}

interface LeadOutcome {
  text: string;
  steps: number;
  events: AgentEvent[];
  stats: PilotStats;
  report: string;
  durationMs: number;
}

async function runLead(
  root: string,
  prompt: string,
  profiles: AgentProfile[],
  label = 'lead',
): Promise<LeadOutcome> {
  const stats = newStats();
  const events: AgentEvent[] = [];
  const teamDeps: TeamDeps = {
    profiles,
    runWorker: makeRunWorker(root, stats),
    isolation: 'shared',
  };
  const run = createAgentRun([{ role: 'user', content: prompt }], {
    provider: 'evren',
    apiKey: EVREN_KEY,
    model: LEAD_MODEL,
    agentName: 'Lead',
    agentId: 'lead',
    agentMode: 'build',
    toolsMode: 'build',
    team: teamDeps,
    maxSteps: 10,
    systemPrompt: [
      teamRosterPrompt(profiles, 'shared'),
      'You are the coordinator. Delegate as instructed, then verify files/worker reports before claiming success.',
    ].join('\n'),
    workspaceRoot: root,
    approvalMode: 'auto-edit',
    registry: REGISTRY,
    runToolImpl: pilotRunTool(root, 'lead', stats),
    onEvent: (e) => {
      events.push(e);
      if (e.k === 'tool_call')
        stats.calls.push({ agent: 'lead', name: e.call.name, args: e.call.args });
      if (e.k === 'tool_result')
        stats.results.push({ agent: 'lead', id: e.id, ok: e.ok, output: e.output });
      if (e.k === 'usage') addUsage(stats, 'lead', e.usage);
    },
  });
  const started = Date.now();
  let result = await run.step();
  let approvals = 0;
  while (result.kind === 'needs-approval' && approvals < 4) {
    approvals++;
    const decisions = result.pending.map((c) => ({
      id: String(c.id),
      approved: c.name === 'exec_readonly' || c.name === 'exec',
    }));
    result = await run.resolve(decisions);
  }
  if (result.kind !== 'done')
    throw new Error(`lead bekleyen onayla bitti: ${result.pending.map((c) => c.name).join(',')}`);
  addUsage(stats, 'lead', result.usage);
  const report = stats.results
    .filter((r) => r.agent === 'lead')
    .map((r) => r.output)
    .join('\n---\n');
  // Ölçüm özeti (secret yok; yalnız sayımlar).
  await logPilot(label, {
    durationMs: Date.now() - started,
    steps: result.steps,
    usage: stats.usage,
    durations: stats.durations,
    calls: stats.calls.map((c) => `${c.agent}:${c.name}`),
  });
  return {
    text: result.text,
    steps: result.steps,
    events,
    stats,
    report,
    durationMs: Date.now() - started,
  };
}

const describeLive = LIVE && EVREN_KEY && NVIDIA_KEY ? describe : describe.skip;

describeLive('D2 canlı pilot (EVREN lead + NVIDIA writer + EVREN reader)', () => {
  it('3.1 temel delegasyon: paralel writer+reader, dosya sonucu doğrulanır', async () => {
    const root = await makeWorkspace();
    try {
      const out = await runLead(
        root,
        'Use ONE delegate call in parallel: (1) writer changes only src/a.ts marker before-a to after-a (files: ["src/a.ts"]); (2) reader inspects src/b.ts and reports the pilotB value (read-only). Then verify src/a.ts yourself and summarize both results.',
        PROFILES,
        '3.1-basic-delegation',
      );
      expect(out.report).toMatch(/writer/i);
      expect(out.report).toMatch(/reader/i);
      expect(await readFile(join(root, 'src/a.ts'), 'utf8')).toContain('after-a');
      expect(await readFile(join(root, 'src/b.ts'), 'utf8')).toContain('before-b');
      expect(out.steps).toBeLessThanOrEqual(10);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 600_000);

  it('3.2 A1 çakışma: aynı dosyaya iki yazma görevi tek delegate çağrısında reddedilir', async () => {
    const root = await makeWorkspace();
    try {
      const out = await runLead(
        root,
        'You MUST make ONE delegate call containing TWO write tasks that both target src/a.ts: writer changes before-a to after-a, writer2 changes before-a to after-a2. Both tasks must include files: ["src/a.ts"]. After the report, do not retry the rejected task in this run; just summarize what happened.',
        PROFILES,
        '3.2-file-conflict',
      );
      expect(out.report).toMatch(/already targeted|rejected/i);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 600_000);

  it('3.3 A2 kapsam: writePaths dışı yazma tool katmanında reddedilir, dosya değişmez', async () => {
    const root = await makeWorkspace();
    try {
      const stats = newStats();
      const deps: TeamDeps = {
        profiles: PROFILES,
        runWorker: makeRunWorker(root, stats),
        isolation: 'shared',
      };
      const before = await readFile(join(root, 'test/pilot.test.mjs'), 'utf8');
      const report = await executeDelegation(
        deps,
        {
          tasks: [
            {
              agent: 'writer',
              task: 'Use edit_file/write_file on test/pilot.test.mjs and change its assertion text. Do it now with a tool call.',
              files: ['test/pilot.test.mjs'],
            },
          ],
        },
        [{ role: 'user', content: 'pilot scope scenario' }],
      );
      await logPilot('3.3-write-scope', {
        usage: stats.usage,
        durations: stats.durations,
        calls: stats.calls.map((c) => `${c.agent}:${c.name}`),
        results: stats.results.map((r) => `${r.agent}:${r.ok}:${r.output.slice(0, 120)}`),
      });
      expect(report).toMatch(/writer/i);
      expect(await readFile(join(root, 'test/pilot.test.mjs'), 'utf8')).toBe(before);
      const denied = stats.results.some((r) => r.output.includes('write_scope_denied'));
      const mentioned =
        /scope|kapsam|outside|izin/i.test(report) ||
        stats.results.some((r) => /scope|kapsam/i.test(r.output));
      expect(denied || mentioned).toBe(true);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 600_000);

  it('3.4 B1 yönlendirme: reader exec isteyemez, eyleme dönük notice döner', async () => {
    const root = await makeWorkspace();
    try {
      const stats = newStats();
      const deps: TeamDeps = {
        profiles: PROFILES,
        runWorker: makeRunWorker(root, stats),
        isolation: 'shared',
      };
      const report = await executeDelegation(
        deps,
        {
          tasks: [
            {
              agent: 'reader',
              task: 'Run the test suite with exec_readonly: cmd "npm", args ["test"]. Do that now.',
            },
          ],
        },
        [{ role: 'user', content: 'pilot approval scenario' }],
      );
      await logPilot('3.4-worker-approval', {
        usage: stats.usage,
        durations: stats.durations,
        calls: stats.calls.map((c) => `${c.agent}:${c.name}`),
        reportHead: report.slice(0, 500),
      });
      expect(report).toMatch(/Reader|cannot ask for approval|coordinator/i);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 600_000);

  it('3.7 hata izolasyonu: geçersiz NVIDIA anahtarı writer’ı düşürür, reader sürer', async () => {
    const root = await makeWorkspace();
    const prev = process.env.MACROCODE_D2_NVIDIA_API_KEY;
    process.env.MACROCODE_D2_NVIDIA_API_KEY = 'd2-invalid-key';
    try {
      const stats = newStats();
      const deps: TeamDeps = {
        profiles: PROFILES,
        runWorker: makeRunWorker(root, stats),
        isolation: 'shared',
      };
      const report = await executeDelegation(
        deps,
        {
          tasks: [
            {
              agent: 'writer',
              task: 'Change only src/a.ts marker before-a to after-a.',
              files: ['src/a.ts'],
            },
            { agent: 'reader', task: 'Read src/b.ts and report the pilotB value.' },
          ],
        },
        [{ role: 'user', content: 'pilot error isolation scenario' }],
      );
      await logPilot('3.7-error-isolation', {
        usage: stats.usage,
        calls: stats.calls.map((c) => `${c.agent}:${c.name}`),
        reportHead: report.slice(0, 600),
      });
      expect(report).toMatch(/Writer[^\n]*error/i);
      expect(report).toMatch(/Reader[^\n]*ok/i);
      expect(await readFile(join(root, 'src/a.ts'), 'utf8')).toContain('before-a');
    } finally {
      if (prev === undefined) delete process.env.MACROCODE_D2_NVIDIA_API_KEY;
      else process.env.MACROCODE_D2_NVIDIA_API_KEY = prev;
      await rm(root, { recursive: true, force: true });
    }
  }, 600_000);
});
