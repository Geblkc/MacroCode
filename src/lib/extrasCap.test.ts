import { describe, expect, it } from 'vitest';
import type { ExtraLine } from '../types';
import {
  MAX_EXTRAS_CHARS_PER_SESSION,
  MAX_EXTRAS_PER_SESSION,
  capExtras,
  extraLineChars,
} from './extrasCap';

function line(id: string, content = ''): ExtraLine {
  return { id, ts: 1, type: 'sys', content };
}

describe('extrasCap', () => {
  it('satır sayısı sınırını uygular ve en yenileri korur', () => {
    const lines = Array.from({ length: 10 }, (_, i) => line(`e${i}`, 'x'));
    const capped = capExtras(lines, { maxLines: 3, maxChars: 1000 });
    expect(capped.map((l) => l.id)).toEqual(['e7', 'e8', 'e9']);
    // Sınır içindeyse aynı referans döner.
    expect(capExtras(lines, { maxLines: 10, maxChars: 1000 })).toBe(lines);
  });

  it('karakter bütçesini aşınca eski satırları atar', () => {
    const lines = [line('a', 'a'.repeat(50)), line('b', 'b'.repeat(50)), line('c', 'c'.repeat(50))];
    const capped = capExtras(lines, { maxLines: 200, maxChars: 110 });
    // c (50) + b (50) = 100; a ile 150 > 110 → a düşer.
    expect(capped.map((l) => l.id)).toEqual(['b', 'c']);
  });

  it('tek başına bütçeyi aşan son satırı yine de tutar', () => {
    const lines = [line('old', 'x'), line('huge', 'y'.repeat(500))];
    const capped = capExtras(lines, { maxLines: 200, maxChars: 100 });
    expect(capped.map((l) => l.id)).toEqual(['huge']);
  });

  it('araç args/target/output ve kod bloklarını da sayar', () => {
    const l: ExtraLine = {
      id: 't',
      ts: 1,
      type: 'sys',
      content: 'c'.repeat(5),
      tool: {
        id: 'call',
        name: 'exec',
        args: 'a'.repeat(7),
        target: 't'.repeat(3),
        status: 'ok',
        output: 'o'.repeat(11),
      },
      codeBlocks: [{ lang: 'ts', code: 'x'.repeat(13) }],
    };
    expect(extraLineChars(l)).toBe(5 + 7 + 3 + 11 + 2 + 13);
  });

  it('varsayılan sınırlar sabittir', () => {
    expect(MAX_EXTRAS_PER_SESSION).toBe(200);
    expect(MAX_EXTRAS_CHARS_PER_SESSION).toBeGreaterThan(0);
    const many = Array.from({ length: MAX_EXTRAS_PER_SESSION + 5 }, (_, i) => line(`e${i}`));
    expect(capExtras(many)).toHaveLength(MAX_EXTRAS_PER_SESSION);
  });
});
