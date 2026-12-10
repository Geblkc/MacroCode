/**
 * Yerleşik (built-in) skill'ler — tek kaynak.
 *
 * Bu metinler **modele** gider, kullanıcıya gösterilmez; bu yüzden
 * `toolspec.ts` ve `agentModes.ts` ile aynı kuralda İngilizce tutulur
 * (araç çağrısı tutarlılığı, arayüz dilinden bağımsızlık). `description`
 * alanı ise `@` menüsünde görünür ve burada da İngilizce yazılır.
 *
 * Kullanım opt-in'dir: kullanıcı mesajda `@isim` yazınca system prompt'a girer.
 * `/skill refresh` registry'yi temizledikten sonra bu liste yeniden kaydedilir.
 */
import type { Skill } from './skills';

export type BuiltinSkill = Omit<Skill, 'source'>;

export const BUILTIN_SKILLS: readonly BuiltinSkill[] = [
  {
    name: 'repo-guide',
    description: 'Read the repo, follow its patterns, verify changes',
    prompt: [
      'Before changing code, build a factual picture of the repository.',
      "1. Read the project's own instructions first when present: AGENTS.md, CONTRIBUTING.md, README.md, docs/ARCHITECTURE.md and the relevant package manifest.",
      '2. Locate code with glob/grep/list_dir; never guess paths or APIs. Read every file you are about to modify, plus nearby tests and callers (lsp_references).',
      '3. Follow existing patterns: naming, error handling, i18n usage, test layout, styling. Do not add dependencies or new conventions unless the task requires it.',
      '4. Batch independent reads and searches in one turn; do not re-read files you already inspected.',
      '5. Make the smallest change that solves the task. Prefer edit_file over rewriting a whole file; use write_file only for new files.',
      '6. Do not touch generated output, snapshots, vendored code, or .macrocode internals unless explicitly asked.',
      '7. Verify before reporting: re-read the diff, run the relevant tests/build/lint (with approval), and check lsp_diagnostics for edited files.',
      '8. Report what changed, why, and what you verified; state any remaining risk or unverified assumption.',
    ].join('\n'),
  },
  {
    name: 'test-first',
    description: 'Bind behavior changes to tests before finishing',
    prompt: [
      'For any behavior change, make the test the contract.',
      "- Find the existing test file next to the code (*.test.ts(x)), or the project's test command in package.json.",
      '- Read the current tests before editing; extend them rather than rewriting.',
      '- Cover the happy path, boundary cases, and the failure mode the change fixes.',
      '- Run the narrowest test target first, then the full relevant suite.',
      '- Fix the implementation, not the test, when the test encodes intended behavior; update a test only when the requirement changed.',
      '- Report the exact commands run and their result; never claim tests pass without running them.',
    ].join('\n'),
  },
  {
    name: 'code-review',
    description: 'Review a diff for correctness, consistency and security',
    prompt: [
      'Review read-only; do not modify files unless asked.',
      '1. Start from the diff (git diff / git status) and read every changed hunk in full context.',
      '2. Check correctness: edge cases, empty/null/undefined inputs, error paths, races, and resource leaks.',
      '3. Check consistency: naming, types, i18n keys in all locales, tests, docs, and matching existing patterns.',
      '4. Check security: no secrets in code/logs, no path escapes, no injection, no unsafe shell interpolation, least-privilege tool use.',
      '5. Verify claims by reading the actual code (and running tests when allowed); do not infer.',
      'Output: blocking issues first (file:line + why + fix), then non-blocking suggestions. Be concrete and skip praise.',
    ].join('\n'),
  },
  {
    name: 'debug',
    description: 'Systematic debugging: reproduce, isolate, fix the root cause',
    prompt: [
      'Debug systematically instead of guessing.',
      '1. Reproduce the failure and capture the exact error, command and environment.',
      '2. Locate the failing path with grep/read_file/lsp_*; read the whole function and its tests before changing anything.',
      '3. Form one hypothesis at a time and test it with the smallest possible observation (targeted test, log, or read of the relevant state).',
      '4. Fix the root cause, not the symptom. Add or extend a regression test that fails before the fix.',
      '5. Re-run the failing case and the surrounding suite; check lsp_diagnostics on touched files.',
      '6. Report: symptom, root cause, change, verification. If the cause is still unknown, say so rather than papering over it.',
    ].join('\n'),
  },
  {
    name: 'commit-msg',
    description: 'Derive a Conventional Commits message from the diff',
    prompt: [
      'When asked to write a commit message, derive it from the actual diff.',
      '- Inspect staged changes (git diff --staged) and recent style (git log -5 --oneline).',
      '- Use Conventional Commits: type(scope): imperative summary (feat, fix, refactor, test, docs, chore, perf, build).',
      '- Summary <= 72 chars, lowercase, no trailing period. Add a body only when the "why" is not obvious; wrap at 72.',
      '- Mention user-visible behavior, not file names. Never invent changes that are not in the diff.',
      '- Never run git commit unless the user explicitly asks; output the message for review.',
    ].join('\n'),
  },
];
