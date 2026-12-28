import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * Tema sözleşmesi (Faz 6 — kalite).
 *
 * Bu testler CSS dosyalarını kaynak düzeyinde okur. Amaç estetik değil
 * **regresyon** yakalamak: Faz 6'da iki kusur elle bulundu ve ikisi de
 * tip denetiminden kaçtığı için ancak kaynak taramasıyla korunabilir.
 *
 *  1. `--font-size` (kullanıcı yazı boyutu ayarı) tüm `--fs-*` ölçeğine
 *     yayılmazsa ayar neredeyse hiçbir şeyi değiştirmez.
 *  2. `outline: none` taşıyan etkileşimli öğelerde klavye odak göstergesi
 *     kaybolur (`:focus-visible` veya `:focus-within` yedeği şart).
 */

const css = (name: string) => readFileSync(new URL(`../styles/${name}`, import.meta.url), 'utf8');

const STYLE_FILES = [
  'appearance.css',
  'agent-manager.css',
  'artifacts.css',
  'context.css',
  'dock.css',
  'git.css',
  'global.css',
  'high-contrast.css',
  'markdown.css',
  'message.css',
  'session-history.css',
  'settings.css',
  'shell.css',
  'stats.css',
  'toast.css',
  'turn.css',
  'update-screen.css',
  'utilities.css',
];

describe('yazı boyutu ölçeği', () => {
  const global = css('global.css');

  it('--font-size tek kaynak; --fs-* türetilmiş çarpanlardır', () => {
    // Taban ayarı tanımlı olmalı ve --fs-md ona eşit olmalı.
    expect(global).toMatch(/--font-size:\s*var\(--fs-base\)/);
    expect(global).toMatch(/--fs-md:\s*var\(--font-size\)/);

    // Her adım calc() ile --font-size'a bağlı olmalı; sabit px kalmamalı.
    for (const token of ['--fs-2xs', '--fs-xs', '--fs-sm', '--fs-lg', '--fs-xl', '--fs-2xl']) {
      const line = global.split('\n').find((l) => l.trim().startsWith(`${token}:`));
      expect(line, `${token} tanımlı olmalı`).toBeDefined();
      expect(line, `${token} --font-size'a bağlı olmalı`).toContain('var(--font-size)');
    }
  });

  it('13px tabanda beklenen px ölçeğini üretir', () => {
    // Regresyon koruması: çarpanlar 13px tabanda 11/11/12/13/15/18/24 px
    // vermeli. --fs-2xs okunabilirlik için 0.77 → 0.85'e çıkarıldı
    // (10px etiketler bilgi taşıyan meta metinlerinde kullanılıyordu).
    const base = 13;
    const factor = (token: string): number => {
      const line = global.split('\n').find((l) => l.trim().startsWith(`${token}:`)) as string;
      const m = line.match(/\*\s*([\d.]+)\)/);
      return m ? Number(m[1]) : NaN;
    };
    const rounded = (t: string) => Math.round(base * factor(t));
    expect(rounded('--fs-2xs')).toBe(11);
    expect(rounded('--fs-xs')).toBe(11);
    expect(rounded('--fs-sm')).toBe(12);
    expect(rounded('--fs-lg')).toBe(15);
    expect(rounded('--fs-xl')).toBe(18);
    expect(rounded('--fs-2xl')).toBe(24);
  });

  it('stil dosyalarında ham px punto kalmaz (token kullanılır)', () => {
    const offenders: string[] = [];
    for (const file of STYLE_FILES) {
      css(file)
        .split('\n')
        .forEach((line, i) => {
          // `font-size: 12px` / `font: 500 12px/1 ...` — em ve var() serbest.
          if (/^\s*font-size:\s*[\d.]+px/.test(line) || /font:[^;]*\b\d+px/.test(line)) {
            offenders.push(`${file}:${i + 1} → ${line.trim()}`);
          }
        });
    }
    expect(offenders).toEqual([]);
  });

  it('font ve vurgu tokenları kökte tanımlıdır (mono modu serif’e düşmez)', () => {
    // Regresyon: --font-mono yalnızca inter bloğunda tanımlıyken mono modda
    // tüm uygulama tarayıcı serif'ine düşüyordu; --accent-strong tanımsız
    // olduğu için switch ON durumu görünmezdi.
    expect(global).toMatch(/--font-mono:\s*'JetBrains Mono'/);
    expect(global).toMatch(/--font-ui:\s*'JetBrains Mono'/);
    expect(global).toMatch(/--accent-strong:/);
    const interBlock = global.slice(global.indexOf("[data-uifont='inter']"));
    expect(interBlock).not.toMatch(/--font-mono:/);
  });

  it('yüksek kontrast küçük puntoyu büyütürken ayarı korur', () => {
    const hc = css('high-contrast.css');
    // Sabit px yazılsaydı kullanıcının yazı boyutu ayarı ezilirdi.
    expect(hc).toMatch(/--fs-2xs:\s*calc\(var\(--font-size\)/);
    expect(hc).toMatch(/--fs-xs:\s*calc\(var\(--font-size\)/);
  });
});

describe('klavye odak göstergesi', () => {
  // `outline: none` yalnız kendi başına kabul edilebilir: ya aynı blokta
  // `box-shadow`/`:focus-visible` yerine geçer, ya da global `:focus-visible`
  // halkası devreye girer. Burada global halkanın varlığını ve bilinen
  // istisnaların yedek gösterge taşıdığını doğruluyoruz.
  it('global :focus-visible halkası tanımlı', () => {
    const global = css('global.css');
    expect(global).toMatch(/:focus-visible\s*\{[^}]*outline:\s*2px solid var\(--focus\)/s);
  });

  it('outline:none kullanan her dosya bir odak yedeği taşır', () => {
    const missing: string[] = [];
    for (const file of STYLE_FILES) {
      const src = css(file);
      if (!/outline:\s*none/.test(src)) continue;
      const hasFallback =
        /:focus-visible/.test(src) || /:focus-within/.test(src) || /\.input:focus/.test(src);
      if (!hasFallback) missing.push(file);
    }
    expect(missing).toEqual([]);
  });
});

describe('yüksek kontrast', () => {
  it('yeni yüzeyler ham renk yerine token kullanır', () => {
    // Prototipten kopyalanmış ham hex'ler tema değişiminde takılı kalırdı.
    for (const file of ['agent-manager.css', 'dock.css', 'artifacts.css', 'context.css']) {
      const src = css(file);
      const hex = src.match(/(?<![&\w])#[0-9a-fA-F]{3,8}\b/g) ?? [];
      expect(hex, `${file} ham renk içermemeli`).toEqual([]);
    }
  });

  it('sistem prefers-contrast tercihi de karşılanır', () => {
    expect(css('high-contrast.css')).toMatch(/@media\s*\(prefers-contrast:\s*more\)/);
  });

  it('yeni kurulum varsayılanı kapalı: index.html normal kontrast taşır', () => {
    // Regresyon koruması: geçmişte statik iskelet `data-contrast="high"`
    // taşıyordu ve hiç tercih kaydetmemiş kullanıcı da yüksek kontrastla
    // açılıyordu. Normal palet FOUC'i yaşanmaması için iskeletin de
    // varsayılanı kapalı olmalı.
    const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
    expect(html).toMatch(/<html[^>]*data-contrast="normal"/);
    expect(html).not.toMatch(/data-contrast="high"/);
  });

  it('store ve ayarlar taslağı da kapalı kontrastla başlar', () => {
    const settings = readFileSync(new URL('../store/settings.ts', import.meta.url), 'utf8');
    // Varsayılan taslak `SettingsModal/draft.ts` (`blankDraft`) içinde yaşar.
    const draft = readFileSync(
      new URL('../components/SettingsModal/draft.ts', import.meta.url),
      'utf8',
    );
    // Yeni kurulum: persist edilmiş değer yoksa store varsayılanı kazanır.
    expect(settings).toMatch(/contrast:\s*'normal'/);
    // Ayar penceresi taslağı da aynı varsayılana eşit olmalı; aksi halde
    // kaydetmeden açılan panelde anahtar açık görünür.
    expect(draft).toMatch(/contrast:\s*'normal'/);
  });
});

describe('hareket azaltma', () => {
  it('global prefers-reduced-motion kuralı var', () => {
    const global = css('global.css');
    expect(global).toMatch(/@media\s*\(prefers-reduced-motion:\s*reduce\)/);
    expect(global).toMatch(/animation-duration:\s*0\.01ms/);
  });

  it('nabız/spin animasyonları azaltılmış harekette durur', () => {
    const global = css('global.css');
    expect(global).toMatch(/\.pulse-dot[^{]*\{[^}]*animation:\s*none/s);
  });

  it('composer önek halkası azaltılmış harekette statik kalır', () => {
    // Agent çalışırken tek görsel gösterge composer öneki: hareketsizlik
    // tercihinde de "çalışıyor" okunabilmeli (yay tam çembere döner).
    const global = css('global.css');
    expect(global).toMatch(/\.composer-prefix-ring[^{]*\{[^}]*animation:\s*none/s);
    expect(global).toMatch(/\.composer-prefix-ring\s*\{[^}]*border-color:\s*currentColor/s);
    const appearance = css('appearance.css');
    expect(appearance).toMatch(/\[data-motion='off'\][^{]*\.composer-prefix-ring/);
  });
});

describe('agent gösterge yeri', () => {
  it('maskot yanındaki aktivite şeridi kaldırıldı', () => {
    // Regresyon koruması: agent'ın ne yaptığı composer satırında (önek
    // halkası + placeholder) ve sağ dock'un canlı satırında yazılır; maskot
    // iskelesinde ikinci bir şerit yoktur.
    for (const file of [...STYLE_FILES, 'agent.css']) {
      expect(css(file), `${file} ölü aktivite şeridi stili taşımamalı`).not.toMatch(
        /\.agent-activity/,
      );
    }
  });
});

describe('sohbet arka planı ve hareket profilleri', () => {
  const appearance = css('appearance.css');

  it('tüm arka plan öncelikleri stil içinde tanımlı', () => {
    for (const id of ['grid', 'dots', 'scanlines', 'gradient', 'aurora', 'neon', 'image']) {
      expect(appearance, `${id} deseni eksik`).toContain(`data-chat-bg='${id}'`);
    }
  });

  it('renk paleti token kullanır (ham hex yok)', () => {
    const hex = appearance.match(/(?<![&\w])#[0-9a-fA-F]{3,8}\b/g) ?? [];
    // Yalnız maske gradyanlarındaki #000 saydamlık maskesidir.
    expect(hex.filter((h) => h.toLowerCase() !== '#000')).toEqual([]);
  });

  it('hareket profilleri (subtle/off) ve azaltılmış hareket ezilir', () => {
    expect(appearance).toMatch(/\[data-motion='subtle'\][^{]*\{[^}]*--dur-1:/s);
    expect(appearance).toMatch(/\[data-motion='off'\]\s*\*::before/);
    expect(appearance).toMatch(/prefers-reduced-motion:\s*reduce/);
    expect(appearance).toMatch(/\.chat-bg::before[^{]*\{[^}]*animation:\s*none\s*!important/s);
  });

  it('sonsuz ortam animasyonları yalnız meşgulken oynar, ağır blur yok', () => {
    expect(appearance).toMatch(/\[data-chat-bg='aurora'\]\[data-app-busy\]\[data-motion='full'\]/);
    expect(appearance).toMatch(/\[data-chat-bg='neon'\]\[data-app-busy\]\[data-motion='full'\]/);
    expect(appearance).toMatch(/\[data-chat-bg='waves'\]\[data-app-busy\]\[data-motion='full'\]/);
    expect(appearance).toMatch(/\[data-chat-bg='rain'\]\[data-app-busy\]\[data-motion='full'\]/);
    expect(appearance).not.toMatch(/filter:\s*blur\((52|72)px\)/);
  });

  it('neon giriş ışıması (sohbet başlarken ortadan açılma) tanımlı', () => {
    expect(appearance).toMatch(/html\[data-chat-bg='neon'\]\s*\.chat-bg::after/);
    expect(appearance).toMatch(/@keyframes\s+chat-neon-burst/);
    expect(appearance).toMatch(/chat-neon-burst[^;]*both/);
  });

  it('mesaj giriş varyantları ve yüksek kontrast sadeleşmesi var', () => {
    expect(appearance).toMatch(/data-msg-anim='fade'/);
    expect(appearance).toMatch(/data-msg-anim='slide'/);
    expect(appearance).toMatch(/data-msg-anim='none'/);
    expect(appearance).toMatch(/\[data-contrast='high'\]\s*\.chat-bg/);
  });

  it('ana giriş noktası görünümü ilk render öncesi uygular', () => {
    const main = readFileSync(new URL('../main.tsx', import.meta.url), 'utf8');
    expect(main).toMatch(/import\s+\{\s*applyAppearance\s*\}\s+from\s+'\.\/lib\/appearance'/);
    expect(main).toMatch(/applyAppearanceToRoot\(\);/);
  });
});

describe('duyarlılık', () => {
  it('kritik kırılma noktaları tanımlı (1180 / 900)', () => {
    const dock = css('dock.css');
    // 1180px altında dock sütun değil kaplama olur (sohbet sıkışmasın).
    expect(dock).toMatch(/@media\s*\(max-width:\s*1180px\)/);
    // Agent Manager 900px altında tek kolona iner.
    expect(css('agent-manager.css')).toMatch(/@media\s*\(max-width:\s*900px\)/);
  });
});
