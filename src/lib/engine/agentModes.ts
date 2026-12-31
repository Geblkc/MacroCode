/**
 * Agent çalışma modları: build, plan, ask.
 * Her modun araç erişimi ve sisteme eklenen talimatları farklıdır.
 */
import type { AgentMode } from '../../types';
import type { ToolDefinition } from './types';

/** Geçerli agent modları (tek kaynak — UI, komut ve DB doğrulaması buradan okur). */
export const AGENT_MODES: readonly AgentMode[] = ['build', 'plan', 'ask'];

/** Bir değer geçerli agent modu mu? (kırpma/normalize YAPMAZ — katı kontrol) */
export function isValidAgentMode(value: unknown): value is AgentMode {
  return typeof value === 'string' && (AGENT_MODES as readonly string[]).includes(value);
}

/**
 * Shift+Tab mod döngüsü sırası: **ask → plan → build → ask**.
 *
 * Kullanıcı beklentisi: ilk Shift+Tab en hafif moddan başlar (ask), sonra
 * plan, sonra tam yetkili build. `ModeSelector` menüsündeki görsel sıra
 * (build/plan/ask) değişmez; yalnızca klavye döngüsü bu sırayı kullanır.
 */
export const AGENT_MODE_CYCLE: readonly AgentMode[] = ['ask', 'plan', 'build'];

/**
 * Modu döngüde bir adım ileri/geri taşır. Saf fonksiyon (UI'dan bağımsız).
 * `dir` negatifse geriye (build → plan → ask) döner.
 */
export function cycleAgentMode(mode: AgentMode, dir: 1 | -1 = 1): AgentMode {
  const idx = AGENT_MODE_CYCLE.indexOf(mode);
  const start = idx < 0 ? 0 : idx;
  const len = AGENT_MODE_CYCLE.length;
  const next = (((start + dir) % len) + len) % len;
  return AGENT_MODE_CYCLE[next];
}

/**
 * Kalıcı kayıttan gelen mod değerini normalize eder (bölüm 9).
 *
 * Bozuk/eski kayıtlarda `'PLAN'`, `'plan '`, `'Plan'` gibi değerler olabilir;
 * bunlar `filterToolsForMode`/`getDisallowedToolsForMode` içinde sessizce build
 * davranışına düşerdi — yani kullanıcı "plan" sanırken tam araç seti açılırdı.
 * Kural:
 * 1. Kırp + küçük harfe indir; geçerliyse o kullanılır (`'PLAN '` → `plan`).
 * 2. Tanınmayan bir değer → `fallback` (varsayılan `build`; çağıran daha güvenli
 *    bir mod isterse açıkça verir).
 * 3. `undefined` → `undefined` (alan hiç yazılmamış kabul edilir; alanı
 *    gereksiz yere kayda eklemeyiz — oturum oluşturma varsayılanı build'dir).
 *    `null` ise alanın bozuk yazıldığı anlamına gelir → `fallback`.
 */
export function normalizeAgentMode(
  value: unknown,
  fallback: AgentMode = 'build',
): AgentMode | undefined {
  if (value === undefined) return undefined;
  if (isValidAgentMode(value)) return value;
  if (typeof value === 'string') {
    const lowered = value.trim().toLowerCase();
    if (isValidAgentMode(lowered)) return lowered;
  }
  return fallback;
}

/**
 * Temel salt-okunur araç isimleri (dosya sistemi incelemesi).
 *
 * Bölüm 6: bu liste tek kaynaktır — yeni bir salt-okunur araç eklendiğinde
 * hem plan hem ask modunun izinli listesine otomatik girer. Mod listeleri
 * elle kopyalanmaz (eskiden ask listesi ayrı yazılıydı ve güncellemesi
 * unutulabiliyordu).
 */
export const READ_ONLY_TOOL_NAMES = [
  'read_file',
  'read_files',
  'list_dir',
  'grep',
  'glob',
  'lsp_diagnostics',
  'lsp_definition',
  'lsp_references',
  'lsp_hover',
] as const;

/** Planlama araçları: plan modunda açık, ask modunda kapalı. */
export const PLANNING_TOOL_NAMES = ['plan', 'todo'] as const;

/**
 * Takım delegasyon aracı: worker'lar salt-okunur olduğu için plan/ask
 * modlarında da güvenle sunulabilir (yazma yetkisi vermez).
 */
export const TEAM_TOOL_NAMES = ['delegate', 'team_task'] as const;

/**
 * Salt-okunur komut aracı: plan/ask modlarında okuma amaçlı kabuk komutları.
 *
 * `exec` (tam yetkili, her çağrıda onay) yerine bu araç sunulur. Güvenli
 * inceleme komutları (ls, cat, rg, git status…) onaysız çalışır; build/test/
 * kurulum gibi yan etkili allowlist komutları onay ister, allowlist dışı
 * komutlar reddedilir. Ayrıntı: `policy.ts` `decideTool`.
 */
export const EXEC_READONLY_TOOL_NAME = 'exec_readonly';

/** Plan modunda modele sunulan araçlar (salt-okunur + planlama + inceleme komutu). */
export const PLAN_ALLOWED_TOOL_NAMES: readonly string[] = [
  ...READ_ONLY_TOOL_NAMES,
  ...PLANNING_TOOL_NAMES,
  ...TEAM_TOOL_NAMES,
  EXEC_READONLY_TOOL_NAME,
];

/**
 * Ask modunda modele sunulan araçlar — `READ_ONLY_TOOL_NAMES`'ten türetilir.
 * Ask modu yalnızca soruyu yanıtlamaya yeter; plan/todo ile görev listesi
 * yönetmez. İnceleme komutları (salt-okunur) soruyu yanıtlamayı hızlandırır.
 */
export const ASK_ALLOWED_TOOL_NAMES: readonly string[] = [
  ...READ_ONLY_TOOL_NAMES,
  ...TEAM_TOOL_NAMES,
  EXEC_READONLY_TOOL_NAME,
];

/** Değişiklik yapan (yazma ve çalıştırma) araçlar. */
export const WRITE_AND_EXEC_TOOL_NAMES = [
  'edit_file',
  'write_file',
  'create_snapshot',
  'propose_patch',
  'exec',
  'subagent',
] as const;

/**
 * Moda göre modele sunulacak araç listesini filtreler.
 * - build: tüm araçlar açık (CORE_TOOLS + extraTools).
 * - plan: yalnızca salt-okunur araştırma ve planlama araçları (read, list, grep, glob, todo, plan).
 * - ask: salt-okunur inceleme araçları (read, list, grep, glob) - yazma ve komut çalıştırma kesinlikle yok.
 */
export function filterToolsForMode(
  tools: ToolDefinition[],
  mode: AgentMode = 'build',
): ToolDefinition[] {
  if (mode === 'build') {
    return tools;
  }
  if (mode === 'plan') {
    return tools.filter((t) => PLAN_ALLOWED_TOOL_NAMES.includes(t.name));
  }
  if (mode === 'ask') {
    // Soru-cevap modunda model isterse kod inceleyebilsin ama plan/todo/yazma araçları olmasın.
    // İzinli liste `READ_ONLY_TOOL_NAMES`'ten türetilir (tek kaynak).
    return tools.filter((t) => ASK_ALLOWED_TOOL_NAMES.includes(t.name));
  }
  return tools;
}

/**
 * M2 — `mcp:` araçları dinamik olduğu için ada göre listelenemez; yasak
 * listesinde `mcp:*` önek deseniyle temsil edilir.
 */
export const MCP_TOOL_WILDCARD = 'mcp:*';

/**
 * M2 — bir araç adı yasak listesindeki bir desene uyuyor mu?
 *
 * Eski kontrol `disallowed.includes(name)` idi: `mcp:*` gibi bir önek
 * deseni hiçbir zaman eşleşmediğinden model `mcp:sunucu:araç` çağırdığında
 * yasak deliniyordu (plan/ask modunda onay kartına düşüp çalışabiliyordu).
 * Desteklenen sözdizimi: birebir ad veya `önek:*` (sondaki `*` joker).
 */
export function isToolDisallowed(name: string, disallowed: readonly string[]): boolean {
  const toolName = String(name);
  return disallowed.some((pattern) => {
    if (pattern === toolName) return true;
    if (pattern.endsWith(':*')) {
      return toolName.startsWith(pattern.slice(0, -1));
    }
    return false;
  });
}

/**
 * Moda göre yasaklı (disallow) araç isimlerini döndürür.
 *
 * M2: plan/ask modları salt-okunur kabul edilir — MCP araçları yan etki
 * yapabildiği için (DB yazma, dış servis çağrısı) bu modlarda kapalıdır.
 */
export function getDisallowedToolsForMode(mode: AgentMode = 'build'): string[] {
  if (mode === 'build') return [];
  // Bölüm 6: liste tek kaynaktan üretilir ve `Set` ile tekilleştirilir.
  // Eskiden ask dalında `subagent` elle tekrar ediliyordu (zaten
  // `WRITE_AND_EXEC_TOOL_NAMES` içinde) → bakım riski.
  const disallowed = new Set<string>(WRITE_AND_EXEC_TOOL_NAMES);
  // A3: merge_worker ana kökü değiştirir — salt-okunur modlarda (plan/ask)
  // şemada da sunulmaz, çağrılırsa da mod yasağına takılır.
  disallowed.add('merge_worker');
  if (mode === 'ask') {
    // Ask modu planlama araçlarını da sunmaz → yasak listesiyle simetrik.
    for (const name of PLANNING_TOOL_NAMES) disallowed.add(name);
  }
  // M2: dinamik MCP araçları ada göre listelenemez; joker desenle engellenir.
  disallowed.add(MCP_TOOL_WILDCARD);
  return [...disallowed];
}

/**
 * Restore edilen bir run'ın yürürlükteki modu.
 *
 * Sıra: run state'inde kayıtlı mod → oturumun o anki modu → build.
 * Eski kayıtlarda `agentMode` alanı yoktur; bu durumda oturumun modu
 * kullanılır (geriye uyumlu). Alan varsa o kazanır: yeniden başlatmadan
 * sonra kullanıcı mod değiştirmiş olsa bile bekleyen iş doğduğu modda
 * değerlendirilir (`modeDisallow` ayrıca canlı modla birleştirir).
 */
export function resolveRestoreMode(
  runStateMode: AgentMode | undefined,
  sessionMode: AgentMode | undefined,
): AgentMode {
  return runStateMode ?? sessionMode ?? 'build';
}

/**
 * Bekleyen onay varken mod değiştirilebilir mi? *
 * Onay kartı, doğduğu run'ın moduna aittir (`AgentRunState.agentMode`) ve
 * onay anında o moda göre yeniden doğrulanır. Kullanıcı ortada mod
 * değiştirirse hangi modun geçerli olduğu belirsizleşir → kural: bekleyen
 * onay yanıtlanana kadar mod sabit. UI (`ModeSelector`) ve `/mode` komutu
 * aynı kapıdan geçer.
 */
export function canChangeAgentMode(pendingCount: number): boolean {
  return !(pendingCount > 0);
}

/**
 * System prompt'tan mod bloklarını (`[AGENT MODE: ...]`) çıkarır.
 *
 * Alt-agent, koordinatörün promptunu devralır ama mod bölümünü devralmamalı:
 * Build modunda "dosya yazabilirsin" denirken alt-agent salt-okunurdur →
 * model görünmeyen araçları çağırıp `tool_disallowed` alıyordu (boşa adım ve
 * token). Bloklar deterministik üretildiği için birebir eşleşmeyle çıkarılır.
 */
export function stripModePrompt(systemPrompt: string | undefined): string {
  if (!systemPrompt) return '';
  let out = systemPrompt;
  for (const mode of ['build', 'plan', 'ask'] as AgentMode[]) {
    // Hem araçlı hem araçsız (sadece sohbet) varyantları çıkar.
    for (const withTools of [true, false]) {
      const block = getModePrompt(mode, withTools);
      while (out.includes(block)) out = out.replace(block, '');
    }
  }
  return out.trim();
}

/**
 * Salt-okunur alt-agent için system prompt bloğu.
 *
 * Araç şeması da `plan` filtresinden geçer (`toolsMode`), yani prompt ile
 * gerçekten erişilebilir araçlar birbiriyle tutarlıdır.
 */
export function getSubagentPrompt(): string {
  return [
    '[SUBAGENT: READ-ONLY]',
    'You are a read-only research sub-agent. Another agent delegated this task to you.',
    '- You may read files, list directories, search, and inspect the workspace.',
    '- You cannot write, edit, or execute anything: those tools are not available.',
    '- Do not ask for approval or permission; just investigate.',
    '- Return ONE compact summary of your findings (facts, file paths, line numbers).',
    '- The summary is the only thing the caller sees; do not include filler.',
  ].join('\n');
}

/**
 * Moda göre system prompt'a eklenecek özel rehber/yönerge bloğu.
 *
 * `withTools = false` (workspace olmadan çalışan sohbet akışı) yalnızca
 * `[tools]` ile işaretli satırları çıkarır — modelin erişemediği araçlardan
 * bahsedilmez. Agent yolu varsayılan olarak araçlı bloğu kullanır.
 */
export function getModePrompt(mode: AgentMode = 'build', withTools = true): string {
  let lines: string[];
  switch (mode) {
    case 'plan':
      lines = [
        '[AGENT MODE: PLAN]',
        'You are strictly in PLANNING and ARCHITECTURAL ANALYSIS mode.',
        '- Do NOT write, modify, or execute code or shell commands that change the workspace.',
        '[tools] Use `exec_readonly` for inspection (ls, cat, rg, find, git status/log/diff/show). Safe read-only commands run immediately; build/test/install commands need user approval.',
        '[tools] Batch independent file reads/searches in ONE turn instead of one call per turn.',
        '- Your role is to inspect the codebase, identify requirements, evaluate potential risks, and design a concrete, step-by-step implementation plan.',
        '- Structure your plan clearly using numbered steps.',
        '[tools] Use the plan/todo tool to keep the steps trackable.',
        '- When the plan is ready, ask the user if they would like to switch to BUILD mode to execute it (Shift+Tab cycles ask → plan → build).',
      ];
      break;

    case 'ask':
      lines = [
        '[AGENT MODE: ASK]',
        'You are in CONSULTATION and QUESTION-ANSWERING mode.',
        '- You are here to answer questions, explain concepts, analyze architecture, and guide the user.',
        '- Do NOT modify any files or run commands that change the workspace.',
        '[tools] Use `exec_readonly` only for safe inspection commands; build/test/install commands need user approval.',
        '[tools] Batch independent reads/searches in one turn and do not re-read files you already inspected.',
        '- Keep the investigation focused: use only what is needed to answer, then respond directly.',
        '- Do not keep exploring once you have enough context; deliver the final answer promptly.',
        '- Provide clear, concise, and educational explanations with helpful examples.',
      ];
      break;

    case 'build':
    default:
      lines = [
        '[AGENT MODE: BUILD]',
        'You are in BUILD mode with full development capabilities.',
        "- You can read, write, edit files, and execute workspace commands (shell commands always need the user's approval) to implement solutions directly.",
        '- Always verify changes and maintain code quality.',
      ];
  }
  return lines
    .filter((line) => withTools || !line.startsWith('[tools] '))
    .map((line) => (withTools ? line.replace(/^\[tools\] /, '') : line))
    .join('\n');
}
