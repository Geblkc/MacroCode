import { describe, expect, it } from 'vitest';
import { parseInline, parseMarkdown } from './markdown';

describe('parseInline', () => {
  it('kalın, italik, satır içi kod ve bağlantıyı ayırır', () => {
    expect(parseInline('a **b** *c* `d` [e](https://x.dev)')).toEqual([
      { type: 'text', value: 'a ' },
      { type: 'strong', value: 'b' },
      { type: 'text', value: ' ' },
      { type: 'em', value: 'c' },
      { type: 'text', value: ' ' },
      { type: 'code', value: 'd' },
      { type: 'text', value: ' ' },
      { type: 'link', value: 'e', href: 'https://x.dev' },
    ]);
  });

  it('yalnızca http(s) bağlantılarını kabul eder', () => {
    expect(parseInline('[x](javascript:alert(1))')).toEqual([
      { type: 'text', value: '[x](javascript:alert(1))' },
    ]);
  });
});

describe('parseMarkdown', () => {
  it('başlık, paragraf, liste, alıntı ve yatay çizgiyi bloklara ayırır', () => {
    const blocks = parseMarkdown(
      '# Başlık\n\nMerhaba\nikinci satır\n\n- bir\n- iki\n\n> alıntı\n\n---',
    );
    expect(blocks.map((b) => b.type)).toEqual(['heading', 'paragraph', 'list', 'quote', 'hr']);
    expect(blocks[1]).toEqual({
      type: 'paragraph',
      lines: [[{ type: 'text', value: 'Merhaba' }], [{ type: 'text', value: 'ikinci satır' }]],
    });
  });

  it('kod bloğunu dil etiketiyle korur, kapanmamış bloğu da gösterir', () => {
    const blocks = parseMarkdown('```ts\nconst a = 1;\n```\n\n```js\nconsole.log(1)');
    expect(blocks[0]).toEqual({ type: 'code', lang: 'ts', code: 'const a = 1;' });
    expect(blocks[1]).toEqual({ type: 'code', lang: 'js', code: 'console.log(1)' });
  });

  it('sıralı listeyi ordered olarak işaretler', () => {
    const blocks = parseMarkdown('1. bir\n2. iki');
    expect(blocks[0]).toMatchObject({ type: 'list', ordered: true });
    if (blocks[0].type === 'list') expect(blocks[0].items.length).toBe(2);
  });
});
