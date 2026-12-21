import { describe, expect, it, beforeEach } from 'vitest';
import {
  clearComposerDraft,
  composerDraftCount,
  loadComposerDraft,
  saveComposerDraft,
} from './composerDrafts';

describe('composerDrafts', () => {
  beforeEach(() => {
    clearComposerDraft('a');
    clearComposerDraft('b');
  });

  it('kayıt yoksa boş taslak döner', () => {
    expect(loadComposerDraft('a')).toEqual({ value: '', pending: [] });
  });

  it('kaydeder ve geri okur', () => {
    saveComposerDraft('a', { value: 'merhaba', pending: ['x.png'] });
    expect(loadComposerDraft('a')).toEqual({ value: 'merhaba', pending: ['x.png'] });
  });

  it('boş taslak kaydı siler', () => {
    saveComposerDraft('a', { value: 'x', pending: [] });
    expect(composerDraftCount()).toBeGreaterThan(0);
    saveComposerDraft('a', { value: '', pending: [] });
    expect(loadComposerDraft('a')).toEqual({ value: '', pending: [] });
  });

  it('clearComposerDraft oturum taslağını düşürür', () => {
    saveComposerDraft('b', { value: 'yarım', pending: [] });
    clearComposerDraft('b');
    expect(loadComposerDraft('b')).toEqual({ value: '', pending: [] });
  });
});
