import { describe, expect, it } from 'vitest';
import { makeT } from './i18n';
import {
  approvalPreview,
  buildActivityFeed,
  buildAgentCards,
  countByStatus,
  filterAgentCards,
  firstTaskLine,
  formatClock,
  formatDuration,
  formatTimeLabel,
  MAX_VISIBLE_CARDS,
  relativeTime,
  type AgentManagerInput,
} from './agentManager';
import type { Message, Session } from '../types';
import type { AgentActivity } from '../store/agentActivity';
import type { PendingApproval } from './engine/approvals';

const NOW = 1_800_000_000_000;

const msg = (over: Partial<Message> & Pick<Message, 'id' | 'role' | 'content'>): Message => ({
  timestamp: NOW - 1000,
  ...over,
});

const session = (id: string, over: Partial<Session> = {}, messages: Message[] = []): Session => ({
  id,
  name: `Oturum ${id}`,
  createdAt: NOW - 60_000,
  updatedAt: NOW - 1000,
  messages,
  provider: 'anthropic',
  model: 'claude-opus-4-5',
  systemPrompt: '',
  agentMode: 'build',
  ...over,
});

const activity = (
  sessionId: string,
  runId: string,
  over: Partial<AgentActivity> = {},
): AgentActivity => ({
  runId,
  sessionId,
  phase: 'thinking',
  startedAt: NOW - 30_000,
  updatedAt: NOW - 1000,
  ...over,
});

const approval = (
  id: string,
  sessionId: string,
  args: Record<string, unknown> = {},
): PendingApproval => ({
  id,
  sessionId,
  createdAt: NOW - 5000,
  call: { id: `c-${id}`, name: 'exec', args },
});

const input = (over: Partial<AgentManagerInput> = {}): AgentManagerInput => ({
  sessions: [],
  activities: {},
  streaming: {},
  pending: {},
  branch: null,
  now: NOW,
  ...over,
});

describe('firstTaskLine / approvalPreview', () => {
  it('ilk kullanıcı mesajının ilk satırını alır', () => {
    expect(
      firstTaskLine(
        session('a', {}, [msg({ id: 'u0', role: 'user', content: '  İlk satır\nİkinci satır  ' })]),
      ),
    ).toBe('İlk satır');
    expect(firstTaskLine(session('a'))).toBe('');
  });

  it('onay önizlemesinde gerçek hedefi (yol/komut) gösterir', () => {
    expect(approvalPreview(approval('p1', 'a', { path: 'src/a.ts' }))).toBe('exec src/a.ts');
    expect(approvalPreview(approval('p1', 'a', { command: 'rm -rf build' }))).toBe(
      'exec rm -rf build',
    );
    expect(approvalPreview(approval('p1', 'a'))).toBe('exec');
  });
});

describe('buildAgentCards', () => {
  const running = session('run', {}, [
    msg({ id: 'u1', role: 'user', content: 'Retry katmanını yaz' }),
    msg({
      id: 'a1',
      role: 'assistant',
      content: '',
      toolCalls: [
        { id: 'p1', name: 'plan', args: { steps: ['Araştır', 'Uygula'] }, ts: NOW - 20_000 },
        { id: 'c1', name: 'edit_file', args: { path: 'src/stream.ts' }, ts: NOW - 15_000 },
      ],
    }),
    msg({
      id: 't1',
      role: 'system',
      toolCallId: 'c1',
      toolName: 'edit_file',
      content: '/// yazıldı',
      timestamp: NOW - 14_000,
    }),
  ]);
  const review = session('rev', { model: 'gpt-5' }, [
    msg({ id: 'u2', role: 'user', content: 'Onay akışını denetle' }),
  ]);
  const done = session('done', { updatedAt: NOW - 5_000 });

  it('durumu gerçek aktivite/onaydan türetir', () => {
    const cards = buildAgentCards(
      input({
        sessions: [done, review, running],
        activities: { run: activity('run', 'r1') },
        pending: { rev: [approval('p1', 'rev'), approval('p2', 'rev', { path: 'src/x.ts' })] },
      }),
    );
    expect(cards.map((c) => [c.sessionId, c.status])).toEqual([
      ['run', 'running'],
      ['rev', 'review'],
      ['done', 'done'],
    ]);
    const run = cards[0];
    expect(run.phase).toBe('thinking');
    expect(run.elapsedMs).toBe(30_000);
    expect(run.stepsTotal).toBe(2);
    expect(run.filesChanged).toBe(1);
    expect(run.task).toBe('Retry katmanını yaz');
    const rev = cards[1];
    expect(rev.pendingCount).toBe(2);
    expect(rev.pendingPreview).toEqual(['exec', 'exec src/x.ts']);
  });

  it("eski turun geç temizliği yeni aktiviteyi bozmaz (runId farkı store'da korunur)", () => {
    const cards = buildAgentCards(
      input({
        sessions: [running],
        activities: { run: activity('run', 'yeni-run', { phase: 'writing' }) },
      }),
    );
    expect(cards[0].phase).toBe('writing');
    expect(cards[0].elapsedMs).toBe(30_000);
  });

  it('streaming bayrağı aktivite olmadan da çalışıyor sayar', () => {
    const cards = buildAgentCards(input({ sessions: [review], streaming: { rev: true } }));
    expect(cards[0].status).toBe('running');
    expect(cards[0].phase).toBeNull();
    expect(cards[0].startedAt).toBe(review.updatedAt);
  });

  it('gerçek çıktı sayısını (snapshot + görsel) toplar', () => {
    const withArtifacts = session('art', {}, [
      msg({
        id: 'u3',
        role: 'user',
        content: 'ek',
        images: ['data:img1', 'data:img2'],
      }),
      msg({
        id: 't3',
        role: 'system',
        toolName: 'create_snapshot',
        content: '/// anlık görüntü oluşturuldu: abcdef123456 · 2 dosya · v1',
      }),
    ]);
    const cards = buildAgentCards(input({ sessions: [withArtifacts] }));
    expect(cards[0].artifactCount).toBe(3);
  });

  it('kart meta verisini gerçek oturumdan alır (sağlayıcı, dal, mesaj sayısı)', () => {
    const cards = buildAgentCards(
      input({
        sessions: [running],
        activities: { run: activity('run', 'r1') },
        branch: 'main',
      }),
    );
    expect(cards[0].provider).toBe('anthropic');
    expect(cards[0].branch).toBe('main');
    expect(cards[0].messageCount).toBe(3);
  });

  it('boş oturumda güvenli sıfır değerler üretir', () => {
    const card = buildAgentCards(input({ sessions: [session('bos')] }))[0];
    expect(card.stepsTotal).toBe(0);
    expect(card.filesChanged).toBe(0);
    expect(card.artifactCount).toBe(0);
    expect(card.elapsedMs).toBeNull();
    expect(card.task).toBe('');
  });
});

describe('filtre ve sayılar', () => {
  const cards = buildAgentCards(
    input({
      sessions: [session('a'), session('b'), session('c'), session('d')],
      activities: { a: activity('a', 'r1') },
      pending: { b: [approval('p1', 'b')] },
    }),
  );

  it('sayılar gerçek kartlardan gelir', () => {
    expect(countByStatus(cards)).toEqual({ all: 4, running: 1, review: 1, done: 2 });
  });

  it('filtreler duruma göre ayıklar', () => {
    expect(filterAgentCards(cards, 'running').map((c) => c.sessionId)).toEqual(['a']);
    expect(filterAgentCards(cards, 'review').map((c) => c.sessionId)).toEqual(['b']);
    expect(filterAgentCards(cards, 'done').map((c) => c.sessionId)).toEqual(['c', 'd']);
    expect(filterAgentCards(cards, 'all')).toHaveLength(4);
    expect(MAX_VISIBLE_CARDS).toBe(50);
  });

  it('tamamlanan filtresi "tümü" ile aynı nesneleri döndürmez (kopya)', () => {
    const all = filterAgentCards(cards, 'all');
    all.pop();
    expect(cards).toHaveLength(4);
  });
});

describe('buildActivityFeed', () => {
  it('araç/onay/çalışma satırlarını gerçek zaman damgasıyla sıralar', () => {
    const s = session('a', {}, [
      msg({ id: 'u1', role: 'user', content: 'görev' }),
      msg({
        id: 'e1',
        role: 'system',
        toolName: 'exec',
        content: 'npm test\n978 passed',
        timestamp: NOW - 4000,
      }),
      msg({
        id: 'w1',
        role: 'system',
        toolName: 'write_file',
        content: '/// yazıldı: src/a.ts',
        timestamp: NOW - 3000,
      }),
    ]);
    const feed = buildActivityFeed(
      input({
        sessions: [s],
        activities: { a: activity('a', 'r-new', { updatedAt: NOW - 500 }) },
        pending: { a: [approval('p1', 'a', { path: 'src/a.ts' })] },
      }),
    );
    expect(feed.map((r) => r.kind)).toEqual(['run', 'tool', 'tool', 'approval']);
    expect(feed[0].phase).toBe('thinking');
    expect(feed[1].text).toBe('/// yazıldı: src/a.ts');
    expect(feed[2].text).toBe('npm test');
    expect(feed[3].text).toBe('exec src/a.ts');
    expect(feed[3].ts).toBe(NOW - 5000);
  });

  it('limit ve boş durum', () => {
    const s = session('a', {}, [
      msg({ id: 'e1', role: 'system', toolName: 'exec', content: 'x', timestamp: NOW }),
      msg({ id: 'e2', role: 'system', toolName: 'exec', content: 'y', timestamp: NOW - 1 }),
    ]);
    expect(buildActivityFeed(input({ sessions: [s] }), 1)).toHaveLength(1);
    expect(buildActivityFeed(input())).toEqual([]);
  });
});

describe('biçimlendirme', () => {
  it('süreyi mm:ss / h:mm:ss yapar', () => {
    expect(formatDuration(null)).toBe('—');
    expect(formatDuration(0)).toBe('0:00');
    expect(formatDuration(65_000)).toBe('1:05');
    expect(formatDuration(3_661_000)).toBe('1:01:01');
  });

  it('saati HH:MM yapar', () => {
    expect(formatClock(new Date(2026, 0, 2, 9, 5).getTime())).toBe('09:05');
  });

  it('göreli zaman etiketini takvim gününe göre sınıflandırır', () => {
    const now = new Date(2026, 4, 14, 12, 0).getTime(); // Perşembe 12:00
    // 40 sn önce → şimdi
    expect(relativeTime(now - 40_000, now)).toEqual({ kind: 'now' });
    // 12 dk önce → dakika
    expect(relativeTime(now - 12 * 60_000, now)).toEqual({ kind: 'minutes', count: 12 });
    // 3 saat önce (aynı gün) → saat
    expect(relativeTime(now - 3 * 3_600_000, now).kind).toBe('clock');
    // Dün 23:00 → dün (24 saatten az olmasına rağmen takvim günü farkı 1)
    const dun = new Date(2026, 4, 13, 23, 0).getTime();
    expect(relativeTime(dun, now)).toEqual({ kind: 'yesterday' });
    // 3 gün önce → hafta günü
    expect(relativeTime(new Date(2026, 4, 11, 9, 0).getTime(), now).kind).toBe('weekday');
    // 20 gün önce → tarih
    expect(relativeTime(new Date(2026, 3, 24, 9, 0).getTime(), now).kind).toBe('date');
    // Geçersiz damga → saat etiketi
    expect(relativeTime(0, now)).toEqual({ kind: 'clock', ts: now });
  });

  it('etiketleri locale ile biçimlendirir (Intl)', () => {
    const now = new Date(2026, 4, 14, 12, 0).getTime();
    const t = makeT('tr');
    expect(formatTimeLabel({ kind: 'now' }, 'tr', t)).toBe('şimdi');
    expect(formatTimeLabel({ kind: 'minutes', count: 5 }, 'tr', t)).toBe('5 dk önce');
    expect(formatTimeLabel({ kind: 'yesterday' }, 'tr', t)).toBe('Dün');
    // Hafta günü/tarih Intl'den gelir — elle yazılmış tablo yok.
    const wd = formatTimeLabel(
      { kind: 'weekday', ts: new Date(2026, 4, 11, 9).getTime() },
      'tr',
      t,
    );
    expect(wd.length).toBeGreaterThan(0);
    expect(wd).not.toMatch(/^\d/);
    const date = formatTimeLabel({ kind: 'date', ts: new Date(2026, 3, 24, 9).getTime() }, 'en', t);
    expect(date).toContain('Apr');
    // Geçersiz locale → sayısal yedek
    expect(formatTimeLabel({ kind: 'date', ts: now }, '!!', t)).toBe(formatClock(now));
  });
});
