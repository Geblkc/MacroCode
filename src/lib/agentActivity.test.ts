import { describe, expect, it } from 'vitest';
import {
  companionMascots,
  composerPrefixState,
  mascotStateForPhase,
  type ComposerPrefixState,
  type MascotState,
} from './agentActivity';
import type { AgentActivity, AgentActivityPhase } from '../store/agentActivity';
import type { TeamRun } from '../store/teamActivity';

const cases: Array<[AgentActivityPhase, MascotState]> = [
  ['preparing', 'idle'],
  ['thinking', 'think'],
  ['writing', 'type'],
  ['tool', 'tool'],
  ['awaiting_approval', 'idle'],
  ['retrying', 'err'],
  ['finalizing', 'ok'],
];

describe('mascotStateForPhase', () => {
  it.each(cases)('%s → %s', (phase, expected) => {
    expect(mascotStateForPhase(phase)).toBe(expected);
  });
});

function activityWithTool(name: string): AgentActivity {
  return {
    runId: 'run-1',
    sessionId: 's1',
    phase: 'tool',
    tool: { id: 'call-1', name },
    startedAt: 0,
    updatedAt: 0,
  };
}

function teamRun(overrides: Partial<TeamRun>): TeamRun {
  return {
    runId: 'w1',
    sessionId: 's1',
    agentId: 'a1',
    agentName: 'Worker',
    provider: 'openai',
    model: 'm1',
    assistantId: 'msg-1',
    status: 'running',
    phase: 'thinking',
    steps: 0,
    startedAt: 100,
    updatedAt: 100,
    ...overrides,
  };
}

const prefixCases: Array<[AgentActivityPhase, ComposerPrefixState]> = [
  ['preparing', 'active'],
  ['thinking', 'active'],
  ['writing', 'active'],
  ['tool', 'tool'],
  ['awaiting_approval', 'warn'],
  ['retrying', 'warn'],
  ['finalizing', 'active'],
];

describe('composerPrefixState', () => {
  it('agent yokken önek sade kalır (idle)', () => {
    expect(composerPrefixState(null)).toBe('idle');
    expect(composerPrefixState(undefined)).toBe('idle');
  });

  it.each(prefixCases)('%s → %s', (phase, expected) => {
    const activity: AgentActivity = {
      runId: 'run-1',
      sessionId: 's1',
      phase,
      startedAt: 0,
      updatedAt: 0,
    };
    expect(composerPrefixState(activity)).toBe(expected);
  });
});

describe('companionMascots', () => {
  it('aktivite ve worker yokken boş döner', () => {
    expect(companionMascots(null, [])).toEqual([]);
    expect(companionMascots(undefined, [], 's1')).toEqual([]);
  });

  it('subagent aracı çalışırken tek küçük maskot (tool) üretir', () => {
    expect(companionMascots(activityWithTool('subagent'), [])).toEqual([
      { key: 'tool:call-1', state: 'tool' },
    ]);
  });

  it('başka araçlarda ve tool dışı fazda tekil maskot üretmez', () => {
    expect(companionMascots(activityWithTool('read_file'), [])).toEqual([]);
    expect(companionMascots(activityWithTool('delegate'), [])).toEqual([]);
    const thinking: AgentActivity = { ...activityWithTool('subagent'), phase: 'thinking' };
    expect(companionMascots(thinking, [])).toEqual([]);
  });

  it('her çalışan worker için bir maskot üretir, fazları eşler ve başlangıç sırasına dizer', () => {
    const runs = [
      teamRun({ runId: 'w2', phase: 'tool', startedAt: 200 }),
      teamRun({ runId: 'w1', phase: 'writing', startedAt: 100 }),
    ];
    expect(companionMascots(null, runs, 's1')).toEqual([
      { key: 'w1', state: 'type' },
      { key: 'w2', state: 'tool' },
    ]);
  });

  it('worker varken delegate aracı için ayrıca tekil maskot üretmez (çift sayım yok)', () => {
    const runs = [teamRun({ runId: 'w1' })];
    expect(companionMascots(activityWithTool('delegate'), runs, 's1')).toEqual([
      { key: 'w1', state: 'think' },
    ]);
  });

  it('bitmiş workerları ve başka oturumun workerlarını dışlar', () => {
    const runs = [
      teamRun({ runId: 'done', status: 'done' }),
      teamRun({ runId: 'err', status: 'error' }),
      teamRun({ runId: 'other', sessionId: 's2' }),
    ];
    expect(companionMascots(activityWithTool('subagent'), runs, 's1')).toEqual([
      { key: 'tool:call-1', state: 'tool' },
    ]);
  });
});
