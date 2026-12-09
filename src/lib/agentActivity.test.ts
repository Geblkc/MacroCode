import { describe, expect, it } from 'vitest';
import { mascotStateForPhase, type MascotState } from './agentActivity';
import type { AgentActivityPhase } from '../store/agentActivity';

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
