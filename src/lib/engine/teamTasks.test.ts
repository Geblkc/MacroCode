import { describe, expect, it } from 'vitest';
import {
  MAX_TEAM_TASKS,
  addTeamTask,
  blockedTeamTasks,
  executeTeamTask,
  finishTeamTask,
  formatTeamTasks,
  normalizeTeamTaskId,
  normalizeTeamTasks,
  readyTeamTasks,
  startTeamTask,
  teamTasksPrompt,
  type TeamTask,
  type TeamTaskContext,
} from './teamTasks';

function add(
  tasks: TeamTask[],
  input: Parameters<typeof addTeamTask>[1],
  agentIds?: string[],
): TeamTask[] {
  const res = addTeamTask(tasks, input, agentIds ? { agentIds } : {});
  expect(res.error).toBeUndefined();
  return res.tasks;
}

describe('paylaşılan takım görev listesi + bağımlılıklar', () => {
  it('kimlik ve pano normalizasyonu güvenli sınırlar uygular', () => {
    expect(normalizeTeamTaskId('  Fix API! ')).toBe('fix-api');
    expect(normalizeTeamTaskId('---')).toBe('');
    const tasks = normalizeTeamTasks([
      { id: 'T1', title: '  First  ', status: 'weird', dependsOn: ['missing', 't1'] },
      { id: 't1', title: 'duplicate dropped' },
      { id: 't2', title: 'Second', dependsOn: ['t1', 'nope'], files: ['src/a.ts', '../bad'] },
      { id: 'bad id', title: '' },
      'not-a-task',
    ]);
    expect(tasks.map((t) => t.id)).toEqual(['t1', 't2']);
    expect(tasks[0].status).toBe('pending');
    expect(tasks[0].dependsOn).toEqual([]);
    expect(tasks[1].dependsOn).toEqual(['t1']);
    expect(tasks[1].files).toEqual(['src/a.ts']);
    expect(normalizeTeamTasks('broken')).toEqual([]);
  });

  it('görev ekleme doğrulaması: başlık, ajan, bağımlılık ve sınır', () => {
    let tasks: TeamTask[] = [];
    expect(addTeamTask(tasks, { title: '  ' }).error).toContain('title');
    expect(
      addTeamTask(tasks, { title: 'x', agentId: 'ghost' }, { agentIds: ['writer'] }).error,
    ).toContain('unknown agent');
    expect(addTeamTask(tasks, { title: 'x', dependsOn: ['missing'] }).error).toContain(
      'unknown dependency',
    );
    tasks = add(tasks, { title: 'Write A', agentId: 'writer', files: ['src/a.ts'] }, ['writer']);
    expect(tasks[0].id).toBe('t-1');
    expect(tasks[0].agentId).toBe('writer');
    expect(addTeamTask(tasks, { id: 't-1', title: 'dup' }).error).toContain('already exists');
    expect(addTeamTask(tasks, { title: 'self', id: 'loop', dependsOn: ['loop'] }).error).toContain(
      'depend on itself',
    );
    // Aynı kimlik verilmezse sıradaki boş kimlik seçilir.
    tasks = add(tasks, { title: 'Second', dependsOn: ['t-1'] });
    expect(tasks[1].id).toBe('t-2');
    expect(tasks[1].dependsOn).toEqual(['t-1']);

    const full = Array.from({ length: MAX_TEAM_TASKS }, (_, i) => ({
      id: `x-${i}`,
      title: `task ${i}`,
      status: 'pending' as const,
      dependsOn: [],
      createdAt: 1,
      updatedAt: 1,
    }));
    expect(addTeamTask(full, { title: 'overflow' }).error).toContain('limit');
  });

  it('bağımlılık sırası: bağımlı görev, öncülü bitmeden başlamaz/bitmez', () => {
    let tasks: TeamTask[] = [];
    tasks = add(tasks, { title: 'Research', id: 'research' });
    tasks = add(tasks, { title: 'Implement', id: 'impl', dependsOn: ['research'] });
    tasks = add(tasks, { title: 'Verify', id: 'verify', dependsOn: ['impl'] });
    expect(readyTeamTasks(tasks).map((t) => t.id)).toEqual(['research']);
    expect(blockedTeamTasks(tasks).map((t) => t.id)).toEqual(['impl', 'verify']);

    const earlyStart = startTeamTask(tasks, 'impl');
    expect(earlyStart.error).toContain('blocked by unfinished dependencies: research');
    const earlyDone = finishTeamTask(tasks, 'impl', 'done');
    expect(earlyDone.error).toContain('research');

    let res = startTeamTask(tasks, 'research');
    expect(res.error).toBeUndefined();
    tasks = res.tasks;
    expect(tasks.find((t) => t.id === 'research')?.status).toBe('in_progress');
    res = finishTeamTask(tasks, 'research', 'done', 'notes ready');
    expect(res.error).toBeUndefined();
    tasks = res.tasks;
    expect(tasks.find((t) => t.id === 'research')?.result).toBe('notes ready');

    // Öncül bitince bağımlı görev hazır olur; artık başlayıp bitebilir.
    expect(readyTeamTasks(tasks).map((t) => t.id)).toEqual(['impl']);
    res = startTeamTask(tasks, 'impl');
    expect(res.error).toBeUndefined();
    tasks = res.tasks;
    res = finishTeamTask(tasks, 'impl', 'failed', 'compile error');
    expect(res.error).toBeUndefined();
    tasks = res.tasks;
    expect(tasks.find((t) => t.id === 'impl')?.status).toBe('failed');
    // Terminal durumdaki görev yeniden açılmaz; doğrulanamayan zincir kalır.
    expect(startTeamTask(tasks, 'impl').error).toContain('already failed');
    expect(finishTeamTask(tasks, 'impl', 'done').error).toContain('already failed');
    // 'verify' bağımlılığı 'impl' done olmadığı için hâlâ bloklu.
    expect(blockedTeamTasks(tasks).map((t) => t.id)).toEqual(['verify']);
  });

  it('formatTeamTasks / prompt hazır/engelli işaretlerini taşır', () => {
    let tasks: TeamTask[] = [];
    expect(formatTeamTasks(tasks)).toContain('empty');
    expect(teamTasksPrompt(tasks)).toBe('');
    tasks = add(tasks, { title: 'Write A', id: 'a', agentId: 'writer', files: ['src/a.ts'] });
    tasks = add(tasks, { title: 'Review A', id: 'b', dependsOn: ['a'] });
    const text = formatTeamTasks(tasks);
    expect(text).toContain('- a [ready] Write A');
    expect(text).toContain('@writer');
    expect(text).toContain('files: src/a.ts');
    expect(text).toContain('- b [blocked by a] Review A');
    expect(text).toContain('deps: a');
    expect(text).toContain('ready now: a');
    expect(teamTasksPrompt(tasks)).toContain('[TEAM TASKS]');
  });

  it('executeTeamTask pano bağlamına yazar, hataları modele döner ve pano değişmez', () => {
    let stored: TeamTask[] = [];
    const ctx: TeamTaskContext = {
      load: () => stored,
      save: (next) => {
        stored = next;
      },
      agentIds: ['writer', 'reader'],
    };
    expect(executeTeamTask(ctx, { action: 'list' })).toContain('empty');
    const added = executeTeamTask(ctx, {
      action: 'add',
      id: 't1',
      title: 'Write A',
      agent: 'writer',
      files: ['src/a.ts'],
    });
    expect(added).toContain('team task added: t1');
    expect(stored).toHaveLength(1);
    const bad = executeTeamTask(ctx, { action: 'add', title: 'x', agent: 'ghost' });
    expect(bad).toContain('unknown agent');
    expect(stored).toHaveLength(1);
    expect(executeTeamTask(ctx, { action: 'start', id: 'nope' })).toContain('not found');
    expect(executeTeamTask(ctx, { action: 'start' })).toContain('requires an id');
    expect(executeTeamTask(ctx, { action: 'explode' })).toContain('unknown action');
    expect(executeTeamTask(ctx, { action: 'start', id: 't1' })).toContain('started');
    expect(stored[0].status).toBe('in_progress');
    expect(executeTeamTask(ctx, { action: 'done', id: 't1', result: 'ok' })).toContain(
      'team task done: t1',
    );
    expect(stored[0].status).toBe('done');
    expect(stored[0].result).toBe('ok');
    // Bilinmeyen aksiyon panoyu bozmaz.
    const before = JSON.stringify(stored);
    executeTeamTask(ctx, { action: 'explode' });
    expect(JSON.stringify(stored)).toBe(before);
  });
});
