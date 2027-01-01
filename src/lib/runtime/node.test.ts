import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { promises as fsp } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { createNodeRuntime } from './node';
import type { ExecRequest } from './types';

let root = '';
let outside = '';
const rt = createNodeRuntime();

function execReq(over: Partial<ExecRequest> = {}): ExecRequest {
  return {
    runId: `r-${Math.random().toString(36).slice(2)}`,
    cmd: 'echo',
    args: ['ok'],
    cwd: root,
    timeoutMs: 10_000,
    root,
    extraAllow: {},
    allowUnlisted: true,
    readOnly: false,
    commandsEnabled: true,
    ...over,
  };
}

beforeAll(async () => {
  const base = await fsp.mkdtemp(path.join(os.tmpdir(), 'mc-node-rt-'));
  root = path.join(base, 'ws');
  outside = path.join(base, 'outside');
  await fsp.mkdir(root, { recursive: true });
  await fsp.mkdir(outside, { recursive: true });
  await fsp.writeFile(path.join(outside, 'secret.txt'), 'gizli');
  await fsp.mkdir(path.join(root, 'src'), { recursive: true });
  await fsp.writeFile(path.join(root, 'src', 'a.ts'), 'line1\nline2\nline3\n');
  await fsp.writeFile(path.join(root, '.gitignore'), 'ignored/\n');
  await fsp.mkdir(path.join(root, 'ignored'), { recursive: true });
  await fsp.writeFile(path.join(root, 'ignored', 'b.ts'), 'needle burada\n');
  await fsp.writeFile(path.join(root, 'src', 'b.ts'), 'needle yok\n');
  await fsp.symlink(outside, path.join(root, 'kacis'), 'dir').catch(() => {});
});

afterAll(async () => {
  await fsp.rm(path.dirname(root), { recursive: true, force: true });
});

describe('NodeRuntime — fs jail ve araçlar', () => {
  it('writeFile create-only, readFile sayfalı okur', async () => {
    const created = await rt.writeFile(root, 'yeni.txt', 'a\nb\nc\nd\ne\n');
    expect(created.created).toBe(true);
    await expect(rt.writeFile(root, 'yeni.txt', 'x')).rejects.toThrow(/dosya zaten var/);

    const page = await rt.readFile(root, 'yeni.txt', { limit: 2, offset: 2 });
    expect(page.content).toBe('b\nc');
    expect(page.truncated).toBe(true);
    expect(page.next_offset).toBe(4);
    expect(page.total_lines).toBe(5);
  });

  it('uzun satırda sütun devamı üretir', async () => {
    await rt.writeFile(root, 'uzun.txt', 'x'.repeat(200));
    const page = await rt.readFile(root, 'uzun.txt', { limit: 1, column: 1 });
    expect(page.content).toBe('x'.repeat(200));
    expect(page.truncated).toBe(false);
  });

  it('listDir dizinleri önce sıralar, bloklu dizini atlar', async () => {
    const entries = await rt.listDir(root, '');
    const names = entries.map((e) => e.name);
    expect(names).toContain('src');
    expect(names).toContain('.gitignore');
    expect(names).not.toContain('node_modules');
    const dirs = entries.filter((e) => e.is_dir);
    const files = entries.filter((e) => !e.is_dir);
    expect(entries.indexOf(dirs[dirs.length - 1])).toBeLessThan(entries.indexOf(files[0]));
  });

  it('../ ve mutlak yol reddedilir', async () => {
    await expect(rt.readFile(root, '../outside/secret.txt')).rejects.toThrow(/\.\./);
    await expect(rt.readFile(root, '/etc/passwd')).rejects.toThrow(/mutlak yol/);
    await expect(rt.writeFile(root, '../outside/x.txt', 'x')).rejects.toThrow(/\.\./);
  });

  it('symlink kaçışı reddedilir', async () => {
    await expect(rt.readFile(root, 'kacis/secret.txt')).rejects.toThrow(/root dışına/);
    await expect(rt.writeFile(root, 'kacis/yeni.txt', 'x')).rejects.toThrow(/root dışına/);
  });

  it('bloklu dosya/uzantı reddedilir', async () => {
    await expect(rt.readFile(root, '.env')).rejects.toThrow(/yasaklı/);
    await expect(rt.writeFile(root, 'key.pem', 'x')).rejects.toThrow(/yasaklı/);
  });

  it('applyPatch dosyayı yazar ve yedek bırakır', async () => {
    await rt.writeFile(root, 'src/c.ts', 'eski\n');
    await rt.applyPatch(root, 'src/c.ts', 'yeni\n');
    expect(await rt.readFileFull(root, 'src/c.ts')).toBe('yeni\n');
    const backups = await fsp.readdir(path.join(root, '.macrocode', 'backups'));
    expect(backups.length).toBeGreaterThan(0);
  });

  it('grep: ignore, include, caseSensitive, limit', async () => {
    const hits = await rt.grep(root, 'needle');
    expect(hits).toEqual([{ path: 'src/b.ts', line: 1, text: 'needle yok' }]);
    expect((await rt.grep(root, 'NEEDLE', { caseSensitive: false })).length).toBeGreaterThan(0);
    expect((await rt.grep(root, 'needle', { include: '*.ts', limit: 1 })).length).toBe(1);
    expect(await rt.grep(root, 'needle', { regex: true })).toHaveLength(1);
  });

  it('glob deseni arar, .. ve mutlak desen reddedilir', async () => {
    const hits = await rt.glob(root, 'src/*.ts');
    expect(hits.map((h) => h.name)).toContain('src/a.ts');
    expect(hits.map((h) => h.name)).toContain('src/b.ts');
    await expect(rt.glob(root, '../*')).rejects.toThrow(/root dışına/);
    await expect(rt.glob(root, '/etc/*')).rejects.toThrow(/root dışına/);
  });

  it('storeToolOutput artifact yazar', async () => {
    const art = await rt.storeToolOutput(root, 'çıktı\n');
    expect(art.path).toMatch(/macrocode-artifacts/);
    expect(art.bytes).toBeGreaterThan(0);
    expect(art.lines).toBe(1);
    expect(art.id.startsWith('tool-output-')).toBe(true);
  });
});

describe('NodeRuntime — artifact okuma', () => {
  let artRuntime: ReturnType<typeof createNodeRuntime> = createNodeRuntime();
  let artifactRoot = '';
  const ws = () => root;

  beforeAll(async () => {
    const base = await fsp.mkdtemp(path.join(os.tmpdir(), 'mc-node-art-'));
    artifactRoot = path.join(base, 'artifacts');
    await fsp.mkdir(artifactRoot, { recursive: true });
    artRuntime = createNodeRuntime({ artifactDir: artifactRoot });
  });

  afterAll(async () => {
    await fsp.rm(path.dirname(artifactRoot), { recursive: true, force: true });
  });

  it('mutlak artifact yolu readFile ile okunur (artifact: true)', async () => {
    const art = await artRuntime.storeToolOutput(ws(), 'bir\niki\nüç\n');
    const page = await artRuntime.readFile(ws(), art.path);
    expect(page.content).toBe('bir\niki\nüç');
    expect(page.artifact).toBe(true);
    expect(page.total_lines).toBe(3);
  });

  it('artifact sayfalanır: offset/limit ikinci sayfayı döndürür', async () => {
    const art = await artRuntime.storeToolOutput(ws(), 'a\nb\nc\nd\ne\n');
    const page = await artRuntime.readFile(ws(), art.path, { offset: 3, limit: 2 });
    expect(page.content).toBe('c\nd');
    expect(page.artifact).toBe(true);
    expect(page.next_offset).toBe(5);
    expect(page.total_lines).toBe(5);
    expect(page.truncated).toBe(true);
  });

  it('1 MB üstü artifact sayfalanabilir (1 MB kırpması uygulanmaz)', async () => {
    const big = `${'x'.repeat(1_200_000)}\nb\nc\n`;
    const art = await artRuntime.storeToolOutput(ws(), big);
    const page = await artRuntime.readFile(ws(), art.path, { offset: 2, limit: 1 });
    expect(page.artifact).toBe(true);
    expect(page.content).toBe('b');
    expect(page.total_lines).toBe(3);
    // İlk sayfa: uzun satır bayt bütçesine göre devam eder.
    const first = await artRuntime.readFile(ws(), art.path, { limit: 5 });
    expect(first.content.length).toBeGreaterThan(0);
    expect(first.truncated).toBe(true);
    expect(first.next_offset ?? 0).toBeGreaterThan(0);
    expect(first.next_column ?? 0).toBeGreaterThan(1);
  });

  it('legacy .macrocode/tool-outputs yolu workspace içinden okunur', async () => {
    const legacyDir = path.join(root, '.macrocode', 'tool-outputs');
    await fsp.mkdir(legacyDir, { recursive: true });
    await fsp.writeFile(path.join(legacyDir, 'tool-output-abc.log'), 'eski\nçıktı\n');
    const page = await artRuntime.readFile(ws(), '.macrocode/tool-outputs/tool-output-abc.log');
    expect(page.content).toBe('eski\nçıktı');
    expect(page.artifact).toBe(true);
  });

  it('legacy göreli yol yeni yeri (artifactRoot/<key>/) tercih eder', async () => {
    const art = await artRuntime.storeToolOutput(ws(), 'yeni\n');
    const name = path.basename(art.path);
    const legacyDir = path.join(root, '.macrocode', 'tool-outputs');
    await fsp.mkdir(legacyDir, { recursive: true });
    await fsp.writeFile(path.join(legacyDir, name), 'eski\n');
    const page = await artRuntime.readFile(ws(), `.macrocode/tool-outputs/${name}`);
    expect(page.content).toBe('yeni');
  });

  it('normal .macrocode/* okuması bloklu kalır', async () => {
    await fsp.mkdir(path.join(root, '.macrocode'), { recursive: true });
    await fsp.writeFile(path.join(root, '.macrocode', 'baska.md'), 'gizli\n');
    await expect(artRuntime.readFile(root, '.macrocode/baska.md')).rejects.toThrow(/yasaklı/);
  });

  it("başka workspace'in artifact'ı reddedilir", async () => {
    const other = path.join(artifactRoot, 'baska-ws-key');
    await fsp.mkdir(other, { recursive: true });
    const p = path.join(other, 'tool-output-x.log');
    await fsp.writeFile(p, 'başka\n');
    await expect(artRuntime.readFile(ws(), p)).rejects.toThrow(/bu workspace'e ait değil/);
  });

  it('workspace dışı mutlak yol hâlâ reddedilir', async () => {
    await expect(artRuntime.readFile(ws(), '/etc/passwd')).rejects.toThrow(/mutlak yol/);
    const stray = path.join(path.dirname(root), 'outside', 'secret.txt');
    await expect(artRuntime.readFile(ws(), stray)).rejects.toThrow(/mutlak yol/);
  });

  it('artifactRoot dışındaki artifact biçimli mutlak yol reddedilir', async () => {
    // `isArtifactShape` biçimi tanır, ama yol artifactRoot dışındadır →
    // okunabilir hâle gelmemeli (workspace anahtarı eşleşse bile dosya
    // artifactRoot altından aranır, verilen yoldan okunmaz).
    const strayDir = path.join(path.dirname(artifactRoot), 'disari');
    await fsp.mkdir(strayDir, { recursive: true });
    const stray = path.join(strayDir, 'tool-output-kacak.log');
    await fsp.writeFile(stray, 'sızıntı\n');
    await expect(artRuntime.readFile(ws(), stray)).rejects.toThrow(
      /bu workspace'e ait değil|bulunamadı|jail dışı/,
    );

    // Aynı biçimli yol artifactRoot altında ama başka bir anahtar dizininde:
    // dosya varsa bile bu workspace'e ait olmadığı için reddedilir.
    const otherKeyDir = path.join(artifactRoot, 'baska-ws-key');
    const crossKey = path.join(otherKeyDir, 'tool-output-kacak.log');
    await expect(artRuntime.readFile(ws(), crossKey)).rejects.toThrow(/ait değil/);
  });

  it('var olmayan artifact biçimi hata verir', async () => {
    const missing = path.join(artifactRoot, 'ws-key', 'tool-output-olmayan.log');
    await expect(artRuntime.readFile(ws(), missing)).rejects.toThrow(
      /artifact bulunamadı|ait değil/,
    );
  });

  it('readFileFull artifact içeriğini kesintisiz döndürür', async () => {
    const art = await artRuntime.storeToolOutput(ws(), 'tam\n');
    expect(await artRuntime.readFileFull(ws(), art.path)).toBe('tam\n');
  });
});

describe('NodeRuntime — exec', () => {
  it('echo stdout akar, sıfırdan farklı kod hata değildir (ExecOut)', async () => {
    const chunks: string[] = [];
    const out = await rt.exec(execReq(), (s, d) => {
      if (s === 'stdout') chunks.push(d);
    });
    expect(out.code).toBe(0);
    expect(out.stdout).toContain('ok');
    expect(chunks.join('')).toContain('ok');
  });

  it('allowlist dışı komut onaysız reddedilir', async () => {
    await expect(
      rt.exec(execReq({ cmd: 'sudo', args: ['whoami'], allowUnlisted: false })),
    ).rejects.toThrow(/allowlist dışı/);
  });

  it('commandsEnabled=false kill-switch', async () => {
    await expect(rt.exec(execReq({ commandsEnabled: false }))).rejects.toThrow(/kapalı/);
  });

  it('timeout sürecini öldürür', async () => {
    const out = await rt.exec(
      execReq({ cmd: 'sleep', args: ['5'], timeoutMs: 150, allowUnlisted: true }),
    );
    expect(out.timed_out).toBe(true);
  });

  it('abort sürecini öldürür', async () => {
    const ctrl = new AbortController();
    const p = rt.exec(
      execReq({ cmd: 'sleep', args: ['5'], allowUnlisted: true }),
      undefined,
      ctrl.signal,
    );
    setTimeout(() => ctrl.abort(), 100);
    const out = await p;
    expect(out.cancelled).toBe(true);
  });

  it('büyük çıktı output policy ile kesilir', async () => {
    const out = await rt.exec(
      execReq({
        cmd: process.execPath,
        args: ['-e', "process.stdout.write('x'.repeat(200000))"],
        allowUnlisted: true,
      }),
    );
    expect(out.truncated).toBe(true);
    expect(out.output).toMatch(/tool output/);
  });
});

describe('NodeRuntime — read_file parity', () => {
  it('CRLF dosyada satır sonlarını normalize eder ve trailing newline korunur', async () => {
    await rt.writeFile(root, 'crlf.txt', 'a\r\nb\r\n');
    const all = await rt.readFile(root, 'crlf.txt');
    expect(all.content).toBe('a\nb\n');
    const page = await rt.readFile(root, 'crlf.txt', { offset: 2, limit: 1 });
    expect(page.content).toBe('b');
    expect(page.truncated).toBe(false);
  });

  it('1MB üstü ve binary dosyaları Rust ile aynı şekilde reddeder', async () => {
    await fsp.writeFile(path.join(root, 'big.txt'), 'x'.repeat(1024 * 1024 + 1));
    await expect(rt.readFile(root, 'big.txt')).rejects.toThrow(/1MB/);
    await rt.writeFile(root, 'bin.dat', 'a\0b');
    await expect(rt.readFile(root, 'bin.dat')).rejects.toThrow(/binary/);
  });
});
