import { describe, expect, it } from 'vitest';
import { BACKUP_FORMAT, decryptBackup, encryptBackup } from './backup';
import type { BackupPayload } from './backup';
import type { Session } from '@/types';

const payload: BackupPayload = {
  exportedAt: 123,
  settings: {
    provider: 'openai',
    model: 'gpt',
    systemPrompt: 'sys',
    language: 'tr',
    theme: 'dark',
    fontSize: 15,
    baseUrls: {},
  },
  sessions: [
    {
      id: 's1',
      name: 'Sohbet',
      createdAt: 1,
      updatedAt: 2,
      provider: 'openai',
      model: 'gpt',
      systemPrompt: '',
      messages: [{ id: 'm1', role: 'user', content: 'merhaba', timestamp: 3 }],
    } satisfies Session,
  ],
};

describe('encrypted backup', () => {
  it('roundtrips payload with password', async () => {
    const enc = await encryptBackup(payload, 'güçlü-parola');
    expect(enc.format).toBe(BACKUP_FORMAT);
    expect(enc.ciphertext).not.toContain('merhaba');
    const dec = await decryptBackup(JSON.stringify(enc), 'güçlü-parola');
    expect(dec.sessions).toEqual(payload.sessions);
    expect(dec.settings).toEqual(payload.settings);
  });

  it('rejects wrong password', async () => {
    const enc = await encryptBackup(payload, 'dogru');
    await expect(decryptBackup(enc, 'yanlis')).rejects.toThrow('wrong-password');
  });

  it('rejects unknown format or version', async () => {
    await expect(decryptBackup({ format: 'other' }, 'x')).rejects.toThrow('invalid-format');
    await expect(decryptBackup({ format: BACKUP_FORMAT, version: 99 }, 'x')).rejects.toThrow(
      'unsupported-version',
    );
  });

  it('does not contain api keys field', async () => {
    const enc = await encryptBackup(payload, 'p');
    const text = JSON.stringify(enc);
    expect(text).not.toContain('apiKey');
    expect(text).not.toContain('keys');
  });
});

describe('legacy localStorage shapes', () => {
  it('normalizes zustand persist wrapper', async () => {
    const { normalizeSessions } = await import('./persistence');
    const wrapped = { state: { sessions: payload.sessions, activeId: 's1' }, version: 1 };
    expect(normalizeSessions(wrapped)).toEqual(payload.sessions);
    expect(normalizeSessions(payload.sessions)).toEqual([]);
  });
});
