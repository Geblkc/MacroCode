import { useCallback, useEffect, useMemo, useState } from 'react';
import { useT } from '../../../lib/i18n';
import type { TranslationKey } from '../../../lib/i18n';
import type { AgentProfile, TeamIsolation, TeamSpec } from '../../../types';
import { normalizeTeamTasks, type TeamTask } from '../../../lib/engine/teamTasks';
import {
  listRepoTeamDefs,
  mergeRepoTeam,
  parseRepoTeamDefs,
  type ParsedRepoDefs,
  type RepoTeamDef,
} from '../../../lib/engine/repoTeamDefs';
import {
  getModel,
  hiddenProviders,
  isModelEnabled,
  resolveModels,
  visibleModels,
} from '../../../lib/providers';
import { useSettingsStore } from '../../../store/settings';
import { useWorkspaceStore } from '../../../store/workspace';
import { useSessionStore } from '../../../store/session';
import { useTeamActivityStore, type TeamRun, type TeamRunPhase } from '../../../store/teamActivity';
import { useWriteLockForRoot } from '../../../hooks/useWriteLockStore';
import { writeLockLabel } from '../../../lib/engine/writeLock';
import { abortTeamRun, abortTeamRunsForSession } from '../../../hooks/useAgent';
import { showToast } from '../../../lib/toast';
import { MAX_TEAM_PROFILES, normalizeTeamSpec } from '../../../lib/engine/team';
import { findOrphanTeamWorktrees } from '../../../lib/engine/teamWorktree';
import { supportsTools } from '../../../lib/engine/providers';
import { gitApi } from '../../../lib/git/api';
import type { GitWorktreeEntry } from '../../../lib/git/types';
import { Icon } from '../../icons';
import ConfirmDialog from '../../ConfirmDialog';
import ModelPicker from '../../ModelPicker';

interface Props {
  /** Model seçicideki "anahtar ekle" satırı ayarları açar. */
  onOpenSettings?: () => void;
}

/** Ad → takım içi kimlik (`[a-z0-9-]`). Eski modal mantığıyla birebir aynı. */
function slugify(raw: string): string {
  const slug = raw
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 24);
  return slug || 'agent';
}

function uniqueId(base: string, used: Set<string>): string {
  if (!used.has(base)) return base;
  let i = 2;
  while (used.has(`${base}-${i}`)) i++;
  return `${base}-${i}`;
}

interface Draft {
  /** React anahtarı (silme sırasında kimlik kaymasın). */
  uid: string;
  /** Mevcut profillerde korunur; yeni profillerde addan türetilir. */
  id: string;
  name: string;
  model: string;
  mode: AgentProfile['mode'];
  /** verifier = salt-okunur doğrulayıcı rolü (takımda en fazla bir tane). */
  role: 'worker' | 'verifier';
  systemPrompt: string;
  /** Kimlik otomatik mi (yeni ajan) — ad değiştikçe kimlik de güncellenir. */
  autoId: boolean;
  /** Faz 2: worker dosya alanını değiştirebilsin mi. */
  write: boolean;
  /** A2: yazma kapsamı (virgülle ayrılmış yollar; boş = kökün tamamı). */
  writePaths: string;
  /** P1: harici ACP ajanı (doluysa model seçici yerine ACP etiketi). */
  acpAgentId?: string;
}

function toDrafts(team: TeamSpec | undefined): Draft[] {
  return (team?.profiles ?? []).map((p) => ({
    uid: p.id,
    id: p.id,
    name: p.name,
    model: p.model,
    mode: p.mode,
    role: p.role === 'verifier' ? 'verifier' : 'worker',
    systemPrompt: p.systemPrompt ?? '',
    autoId: false,
    write: p.write === true,
    writePaths: (p.writePaths ?? []).join(', '),
    ...(p.acpAgentId ? { acpAgentId: p.acpAgentId } : {}),
  }));
}

const PHASE_KEY: Record<TeamRunPhase, TranslationKey> = {
  preparing: 'team.phase.preparing',
  thinking: 'team.phase.thinking',
  writing: 'team.phase.writing',
  tool: 'team.phase.tool',
  awaiting_approval: 'team.phase.awaiting_approval',
  finalizing: 'team.phase.finalizing',
};

const STATUS_KEY: Record<Exclude<TeamRun['status'], 'running'>, TranslationKey> = {
  done: 'team.status.done',
  error: 'team.status.error',
  aborted: 'team.status.aborted',
};

/**
 * Ekip kurulum + canlı durum pane'i (sağ dock'un Takım sekmesi).
 *
 * TeamSetupModal'ın yerini aldı: modal sohbetten koparıyordu, pane açık
 * kalır — kullanıcı sohbet yazarken ajanları izleyip arada ayar değiştirir.
 *
 * Yapı (prototip dilinde `.ctx-*` desenine uyumlu):
 *   başlık: koordinatör + yazma kilidi çipi
 *   gövde: accordion ajan kartları (kapalı = özet satır, açık = form)
 *   alt: son koşular + sabit footer (kaydet / kaldır)
 *
 * Form mantığı (draft/patch/save/doğrulamalar) eski modaldan birebir
 * taşındı; motor (`lib/engine/team.ts`) değişmedi.
 */
export default function TeamPane({ onOpenSettings }: Props) {
  const t = useT();
  const customModels = useSettingsStore((s) => s.customModels);
  const disabledModels = useSettingsStore((s) => s.disabledModels);
  const apiKeys = useSettingsStore((s) => s.apiKeys);
  const disabledProviders = useSettingsStore((s) => s.disabledProviders);
  const modelsDevCatalog = useSettingsStore((s) => s.modelsDevCatalog);
  const liveCatalog = useSettingsStore((s) => s.liveCatalog);
  const approvalMode = useWorkspaceStore((s) => s.approvalMode);
  const root = useWorkspaceStore((s) => s.root);
  const acpAgents = useSettingsStore((s) => s.acpAgents);
  const enabledAcpAgents = useMemo(() => acpAgents.filter((a) => a.enabled), [acpAgents]);

  const activeSessionId = useSessionStore((s) => s.activeSessionId);
  const session = useSessionStore(
    (s) => s.sessions.find((x) => x.id === s.activeSessionId) ?? null,
  );
  const setSessionTeam = useSessionStore((s) => s.setSessionTeam);
  const setTeamTasks = useSessionStore((s) => s.setTeamTasks);
  const team = session?.team;
  const tasks = normalizeTeamTasks(session?.teamTasks);
  const TASK_STATUS_KEY: Record<TeamTask['status'], TranslationKey> = {
    pending: 'team.task.pending',
    in_progress: 'team.task.in_progress',
    done: 'team.task.done',
    failed: 'team.task.failed',
  };

  const runs = useTeamActivityStore((s) => s.runs);
  const writeLock = useWriteLockForRoot(root);

  const allModels = useMemo(() => {
    void modelsDevCatalog;
    void liveCatalog;
    return resolveModels(customModels);
  }, [customModels, modelsDevCatalog, liveCatalog]);

  const models = useMemo(
    () =>
      visibleModels(allModels, apiKeys, disabledProviders).filter((m) =>
        isModelEnabled(disabledModels, m.id),
      ),
    [allModels, apiKeys, disabledModels, disabledProviders],
  );
  const locked = useMemo(
    () => hiddenProviders(allModels, apiKeys, disabledProviders),
    [allModels, apiKeys, disabledProviders],
  );

  const sessionId = session?.id ?? '';
  const sessionRuns = useMemo(
    () =>
      Object.values(runs)
        .filter((r) => r.sessionId === sessionId)
        .sort((a, b) => a.startedAt - b.startedAt),
    [runs, sessionId],
  );
  const liveRuns = sessionRuns.filter((r) => r.status === 'running');
  const finishedRuns = sessionRuns.filter((r) => r.status !== 'running');

  // Oturum (veya takım tanımı) değişince draft'ler güncel takımdan tazelenir.
  // Eski modal `key` hilesiyle aynı semantik — aktif oturum değiştiğinde
  // kullanıcının yarıda kalmış düzenlemesi korunmaz, kayıtlı tanım gelir.
  const teamKey =
    (team?.profiles.map((p) => p.id).join(',') || 'empty') + '|' + (team?.isolation ?? 'shared');
  const [drafts, setDrafts] = useState<Draft[]>(() => toDrafts(team));
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  /** A3 — yazma izolasyonu taslağı (kaydedilince `TeamSpec.isolation`). */
  const [isolation, setIsolation] = useState<TeamIsolation>(() =>
    team?.isolation === 'worktree' ? 'worktree' : 'shared',
  );
  const [orphans, setOrphans] = useState<GitWorktreeEntry[]>([]);
  const [repoDefs, setRepoDefs] = useState<ParsedRepoDefs>({ agents: [], teams: [], errors: [] });
  const [discardTarget, setDiscardTarget] = useState<GitWorktreeEntry | null>(null);

  useEffect(() => {
    setDrafts(toDrafts(team));
    setError(null);
    setExpanded(null);
    setIsolation(team?.isolation === 'worktree' ? 'worktree' : 'shared');
    // teamKey: draft'ler yalnız oturumun takım tanımı değiştiğinde tazelenir.
  }, [teamKey]); // eslint-disable-line react-hooks/exhaustive-deps

  /** A3 — yetim worktree'ler: kayıtlı (canlı/bitmiş) koşusu olmayan takım dalları. */
  const loadOrphans = useCallback(async () => {
    if (!root || team?.isolation !== 'worktree') {
      setOrphans([]);
      return;
    }
    try {
      const entries = await gitApi.teamWorktreeList(root);
      const known = Object.values(useTeamActivityStore.getState().runs)
        .map((r) => r.worktreePath)
        .filter((p): p is string => !!p);
      setOrphans(findOrphanTeamWorktrees(entries, known) as GitWorktreeEntry[]);
    } catch {
      setOrphans([]);
    }
    // team: yalnız kaydedilmiş izolasyon değişince yeniden yükle.
  }, [root, team?.isolation]);

  useEffect(() => {
    void loadOrphans();
  }, [loadOrphans]);

  /** P1 — `.macrocode/agents` + `.macrocode/teams` tanımlarını yükle. */
  useEffect(() => {
    let cancelled = false;
    if (!root) {
      setRepoDefs({ agents: [], teams: [], errors: [] });
      return;
    }
    void listRepoTeamDefs(root).then((files) => {
      if (cancelled) return;
      setRepoDefs(
        files.length > 0 ? parseRepoTeamDefs(files) : { agents: [], teams: [], errors: [] },
      );
    });
    return () => {
      cancelled = true;
    };
  }, [root]);

  /** Depo takım tanımını mevcut taslağa uygular (kullanıcı "Kaydet" ile onaylar). */
  const applyRepoTeam = (def: RepoTeamDef) => {
    const current: AgentProfile[] = drafts.flatMap((d): AgentProfile[] => {
      if (!d.name.trim() || (!d.model.trim() && !d.acpAgentId)) return [];
      if (d.acpAgentId) {
        return [
          {
            id: d.id || slugify(d.name),
            name: d.name.trim().slice(0, 40),
            provider: 'openai' as const,
            model: `acp:${d.acpAgentId}`,
            mode: 'ask' as const,
            acpAgentId: d.acpAgentId,
            ...(d.systemPrompt.trim() ? { systemPrompt: d.systemPrompt.trim() } : {}),
          },
        ];
      }
      const resolved = getModel(d.model.trim(), useSettingsStore.getState().customModels);
      if (!resolved) return [];
      const canWrite = d.write && d.role !== 'verifier';
      const writePaths = canWrite
        ? d.writePaths
            .split(',')
            .map((p) => p.trim())
            .filter(Boolean)
        : [];
      return [
        {
          id: d.id || slugify(d.name),
          name: d.name.trim().slice(0, 40),
          provider: resolved.provider,
          model: d.model.trim(),
          mode: d.mode,
          ...(d.role === 'verifier' ? { role: 'verifier' as const } : {}),
          ...(canWrite ? { write: true } : {}),
          ...(writePaths.length > 0 ? { writePaths } : {}),
          ...(d.systemPrompt.trim() ? { systemPrompt: d.systemPrompt.trim() } : {}),
        },
      ];
    });
    const merged = mergeRepoTeam(current, def, MAX_TEAM_PROFILES);
    if (!merged) {
      setError(t('team.repoApplyFailed'));
      return;
    }
    setDrafts(toDrafts(merged));
    setIsolation(merged.isolation === 'worktree' ? 'worktree' : 'shared');
    setError(null);
    setExpanded(null);
    showToast(t('team.repoApplied', { name: def.name }), 'ok');
  };

  const discardOrphan = async () => {
    const entry = discardTarget;
    setDiscardTarget(null);
    if (!entry || !root || !entry.branch) return;
    try {
      await gitApi.teamWorktreeRemove(root, entry.path, entry.branch, true, true);
      showToast(t('team.worktreeDiscarded'), 'ok');
      await loadOrphans();
    } catch {
      showToast(t('team.worktreeCreateFailed'), 'err');
    }
  };

  const patch = (index: number, next: Partial<Draft>) =>
    setDrafts((prev) =>
      prev.map((d, i) => {
        if (i !== index) return d;
        const merged = { ...d, ...next };
        // Yeni ajanın kimliği adından türetilir (kullanıcıya görünmez).
        if (merged.autoId && next.name !== undefined) merged.id = slugify(merged.name);
        // Faz 2: yazma izni `build` modunu getirir; izin kapanınca salt-okunur moda düşer.
        if (next.write === true) merged.mode = 'build';
        if (next.write === false && merged.mode === 'build') merged.mode = 'ask';
        if (next.write === false) merged.writePaths = '';
        // Verifier rolü salt-okunura zorlar: yazma açıkken rol seçilirse kapat.
        if (merged.role === 'verifier') {
          merged.write = false;
          merged.writePaths = '';
          if (merged.mode === 'build') merged.mode = 'ask';
        }
        return merged;
      }),
    );

  const remove = (index: number) => {
    setDrafts((prev) => {
      const next = prev.filter((_, i) => i !== index);
      return next;
    });
  };

  const add = () => {
    if (drafts.length >= MAX_TEAM_PROFILES) return;
    const uid = `new-${Date.now()}-${drafts.length}`;
    setDrafts((prev) => [
      ...prev,
      {
        uid,
        id: '',
        name: '',
        model: '',
        mode: 'ask',
        role: 'worker',
        systemPrompt: '',
        autoId: true,
        write: false,
        writePaths: '',
      },
    ]);
    // Yeni kart ekleme anında açılır — kullanıcı doğrudan yazmaya başlar.
    setExpanded(uid);
  };

  /** P1 — etkin ACP ajanını worker taslağı olarak ekler (salt-okunur). */
  const addAcpDraft = (acpId: string) => {
    const cfg = enabledAcpAgents.find((a) => a.id === acpId);
    if (!cfg) return;
    if (drafts.length >= MAX_TEAM_PROFILES) {
      setError(t('team.max', { count: MAX_TEAM_PROFILES }));
      return;
    }
    const used = new Set(drafts.map((d) => d.id));
    const base = slugify(cfg.name || cfg.id);
    const id = uniqueId(base, used);
    setDrafts((prev) => [
      ...prev,
      {
        uid: `${id}-${Date.now()}`,
        id,
        name: cfg.name.slice(0, 40),
        model: `acp:${cfg.id}`,
        mode: 'ask',
        role: 'worker',
        systemPrompt: '',
        autoId: false,
        write: false,
        writePaths: '',
        acpAgentId: cfg.id,
      },
    ]);
    setError(null);
  };

  const save = () => {
    // Faz 2: yazma izni onay moduna bağlıdır ama kaydetmeyi ENGELLEMEZ.
    // `manual` modda koordinatörün `delegate` çağrısı onay kartına düşer ve
    // kullanıcının onayı worker'ın yazma izni sayılır; `auto-read` salt-okunur
    // keşif modudur → worker orada salt-okunura düşer (hata vermez).
    // Eskiden burada `auto-edit` dışındaki modlarda kayıt reddediliyordu;
    // kullanıcı "kaydettim ama worker hata veriyor" durumuna düşüyordu.
    if (drafts.filter((d) => d.role === 'verifier').length > 1) {
      setError(t('team.oneVerifier'));
      return;
    }
    const used = new Set<string>();
    const profiles: AgentProfile[] = [];
    for (const draft of drafts) {
      const name = draft.name.trim();
      if (draft.acpAgentId) {
        const id = uniqueId(draft.id || slugify(name || draft.acpAgentId), used);
        used.add(id);
        if (!name) {
          setError(t('team.invalid'));
          return;
        }
        const systemPrompt = draft.systemPrompt.trim();
        profiles.push({
          id,
          name: name.slice(0, 40),
          provider: 'openai',
          model: `acp:${draft.acpAgentId}`,
          mode: 'ask',
          acpAgentId: draft.acpAgentId,
          ...(systemPrompt ? { systemPrompt } : {}),
        });
        continue;
      }
      const model = draft.model.trim();
      if (!name || !model) {
        setError(t('team.invalid'));
        return;
      }
      const resolved = getModel(model, useSettingsStore.getState().customModels);
      if (!resolved) {
        setError(t('team.invalid'));
        return;
      }
      // C3 — araç desteği kaydetmeden önce doğrulanır. Worker'lar araç
      // çağırmak zorundadır (delegate ile iş alır, dosya okur); araçsız bir
      // model çalışma anında `team.workerError` ile düşerdi.
      if (!supportsTools(resolved.provider, model, useSettingsStore.getState().customModels)) {
        setError(
          t('team.needsTools', {
            name: name.slice(0, 40),
            provider: resolved.provider,
            model,
          }),
        );
        return;
      }
      const id = uniqueId(draft.id || slugify(name), used);
      used.add(id);
      const systemPrompt = draft.systemPrompt.trim();
      // Verifier asla yazamaz (normalize da düşürür; burada da kapatılır).
      const canWrite = draft.write && draft.role !== 'verifier';
      // A2: kapsam yalnız yazabilen profilde taşınır; normalize ederken
      // güvensiz yollar `normalizeTeamSpec` içinde süzülür.
      const writePaths = canWrite
        ? draft.writePaths
            .split(',')
            .map((p) => p.trim())
            .filter(Boolean)
        : [];
      profiles.push({
        id,
        name: name.slice(0, 40),
        provider: resolved.provider,
        model,
        mode: draft.mode,
        ...(draft.role === 'verifier' ? { role: 'verifier' as const } : {}),
        ...(canWrite ? { write: true } : {}),
        ...(writePaths.length > 0 ? { writePaths } : {}),
        ...(systemPrompt ? { systemPrompt } : {}),
      });
    }
    const clean = normalizeTeamSpec({
      profiles,
      ...(isolation === 'worktree' ? { isolation: 'worktree' as const } : {}),
    });
    if (activeSessionId) {
      setSessionTeam(activeSessionId, clean ?? null);
      setError(null);
      setExpanded(null);
      showToast(t('team.saved'), 'ok');
    }
  };

  const clearTeam = () => {
    if (activeSessionId) setSessionTeam(activeSessionId, null);
    setDrafts([]);
    setError(null);
    setExpanded(null);
    setIsolation('shared');
    showToast(t('team.cleared'), 'ok');
  };

  const runFor = (agentId: string): TeamRun | undefined =>
    [...liveRuns].reverse().find((r) => r.agentId === agentId);

  /** Faz 2: kilit göstergesi — pane başlığında, mevcut çip stiliyle. */
  const lockChip = writeLock ? (
    <span className="team-bar-lock" title={t('team.lockHint')}>
      <Icon name="circle-dot" size="sm" />
      {writeLock.owner ? t('team.lockHeld') : t('team.lockWaiting')}
      <span className="team-bar-lock-owner">{writeLockLabel(writeLock.owner)}</span>
      {writeLock.waiting.length > 0 ? (
        <span className="team-bar-lock-wait">
          + {writeLock.waiting.map(writeLockLabel).join(', ')}
        </span>
      ) : null}
    </span>
  ) : null;

  return (
    <div className="team-pane">
      {/* ── Koordinatör satırı ── */}
      {session ? (
        <div className="team-pane-lead" title={`${t('team.lead')} · ${session.model}`}>
          <span className="team-agent-dot ok" aria-hidden="true" />
          <span className="team-pane-lead-name">{t('team.lead')}</span>
          <span className="team-pane-lead-model">{session.model}</span>
          {liveRuns.length > 0 ? (
            <span className="team-bar-count">{t('team.running', { count: liveRuns.length })}</span>
          ) : null}
          {lockChip}
        </div>
      ) : (
        <div className="team-pane-empty-top">{t('team.noSession')}</div>
      )}

      <div className="team-pane-scroll">
        <p className="team-pane-hint">{t('team.delegateHint')}</p>

        <label className="field">
          <span className="field-label">{t('team.isolation')}</span>
          <select
            className="input"
            value={isolation}
            onChange={(e) => setIsolation(e.target.value as TeamIsolation)}
          >
            <option value="shared">{t('team.isolation.shared')}</option>
            <option value="worktree">{t('team.isolation.worktree')}</option>
          </select>
          <span className="team-muted">{t('team.isolationHint')}</span>
        </label>

        {repoDefs.teams.length > 0 || repoDefs.errors.length > 0 ? (
          <div className="team-pane-repo">
            <div className="team-pane-section-head">
              <span className="team-pane-section-title">{t('team.repoTeams')}</span>
              <span className="team-pane-section-meta">{repoDefs.teams.length}</span>
            </div>
            {repoDefs.teams.map((def) => (
              <div key={`${def.path}:${def.name}`} className="team-repo-team">
                <span className="team-repo-team-name" title={def.path}>
                  {def.name}
                </span>
                <span className="team-muted">
                  {t('team.runningAgentsCount', { count: def.profiles.length })}
                </span>
                {def.missing.length > 0 ? (
                  <span className="team-setup-error">
                    {t('team.repoMissing', { agents: def.missing.join(', ') })}
                  </span>
                ) : null}
                <span className="team-bar-spacer" />
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => applyRepoTeam(def)}
                >
                  {t('team.repoApply')}
                </button>
              </div>
            ))}
            {repoDefs.errors.length > 0 ? (
              <span className="team-setup-error" title={repoDefs.errors.join('\n')}>
                {t('team.repoErrors', { count: repoDefs.errors.length })}
              </span>
            ) : null}
          </div>
        ) : null}

        <div className="team-pane-section-head">
          <span className="team-pane-section-title">{t('team.agents')}</span>
          <span className="team-pane-section-meta">
            {drafts.length}/{MAX_TEAM_PROFILES}
          </span>
          {enabledAcpAgents.length > 0 ? (
            <select
              className="input team-acp-add"
              value=""
              aria-label={t('team.addAcp')}
              onChange={(e) => {
                if (e.target.value) addAcpDraft(e.target.value);
                e.target.value = '';
              }}
            >
              <option value="">{t('team.addAcp')}</option>
              {enabledAcpAgents.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          ) : null}
        </div>

        {drafts.length === 0 ? (
          <div className="team-setup-empty">{t('team.empty')}</div>
        ) : (
          <div className="team-pane-list">
            {drafts.map((draft, index) => {
              const run = runFor(draft.id);
              const isOpen = expanded === draft.uid;
              const provider = draft.acpAgentId
                ? 'acp'
                : draft.model
                  ? getModel(draft.model, useSettingsStore.getState().customModels)?.provider
                  : undefined;
              const roleLabel =
                draft.role === 'verifier'
                  ? t('team.roleVerifierShort')
                  : draft.write
                    ? t('team.writableShort')
                    : t('team.readOnly');
              return (
                <div key={draft.uid} className={`team-card${run ? ' running' : ''}`}>
                  <button
                    type="button"
                    className="team-card-head"
                    onClick={() => setExpanded(isOpen ? null : draft.uid)}
                    aria-expanded={isOpen}
                    title={
                      draft.name || draft.id
                        ? `${draft.name || draft.id}${provider ? ` · ${provider}/${draft.model}` : ''}`
                        : undefined
                    }
                  >
                    <span className={`team-agent-dot${run ? ' run' : ''}`} aria-hidden="true" />
                    <span className="team-card-name">
                      {draft.name || draft.id || t('team.newAgent')}
                    </span>
                    <span className="team-card-role">{roleLabel}</span>
                    {run ? (
                      <span className="team-card-live">
                        {run.tool
                          ? `${t(PHASE_KEY[run.phase])} · ${run.tool.name}${run.tool.target ? ` ${run.tool.target}` : ''}`
                          : t(PHASE_KEY[run.phase])}
                      </span>
                    ) : draft.acpAgentId ? (
                      <span className="team-card-model">ACP · {draft.acpAgentId}</span>
                    ) : draft.model ? (
                      <span className="team-card-model">{draft.model}</span>
                    ) : null}
                    <Icon
                      name={isOpen ? 'chevron-up' : 'chevron-down'}
                      size="sm"
                      className="team-card-chevron"
                    />
                  </button>

                  {isOpen ? (
                    <div className="team-card-body">
                      <label className="field">
                        <span className="field-label">{t('team.name')}</span>
                        <input
                          className="input"
                          value={draft.name}
                          placeholder={draft.id || t('team.name')}
                          maxLength={40}
                          onChange={(e) => patch(index, { name: e.target.value })}
                        />
                      </label>

                      {draft.acpAgentId ? (
                        <div className="team-muted">
                          {t('team.acpWorkerHint', { id: draft.acpAgentId })}
                        </div>
                      ) : (
                        <label className="field">
                          <span className="field-label">{t('team.model')}</span>
                          <ModelPicker
                            value={draft.model}
                            models={models}
                            locked={locked}
                            onChange={(id) => patch(index, { model: id })}
                            placeholder={t('team.model')}
                            onOpenSettings={onOpenSettings}
                          />
                        </label>
                      )}

                      <div className="team-card-row2">
                        <label className="field">
                          <span className="field-label">{t('team.mode')}</span>
                          <select
                            className="input"
                            value={draft.mode}
                            onChange={(e) =>
                              patch(index, { mode: e.target.value as AgentProfile['mode'] })
                            }
                          >
                            <option value="ask">{t('team.mode.ask')}</option>
                            <option value="plan">{t('team.mode.plan')}</option>
                            {/* Faz 2: yazma izni kapalıyken build seçilemez. */}
                            <option value="build" disabled={!draft.write}>
                              {t('team.mode.build')}
                            </option>
                          </select>
                        </label>

                        <label className="field">
                          <span className="field-label">{t('team.role')}</span>
                          <select
                            className="input"
                            value={draft.role}
                            onChange={(e) =>
                              patch(index, { role: e.target.value as Draft['role'] })
                            }
                          >
                            <option value="worker">{t('team.roleWorker')}</option>
                            <option value="verifier">{t('team.roleVerifier')}</option>
                          </select>
                        </label>
                      </div>

                      <div className="team-setup-write">
                        <label className="team-write-toggle">
                          <input
                            type="checkbox"
                            checked={draft.write}
                            disabled={draft.role === 'verifier'}
                            onChange={(e) => patch(index, { write: e.target.checked })}
                          />
                          <span>{t('team.write')}</span>
                        </label>
                        <span className="team-muted">{t('team.writeHint')}</span>
                        {draft.write && approvalMode === 'auto-read' ? (
                          <span className="team-muted">
                            {t('team.writeAutoReadNote', { mode: approvalMode })}
                          </span>
                        ) : null}
                      </div>
                      {draft.write ? (
                        <label className="field">
                          <span className="field-label">{t('team.writePaths')}</span>
                          <input
                            className="input"
                            value={draft.writePaths}
                            placeholder="src/lib/engine, docs"
                            onChange={(e) => patch(index, { writePaths: e.target.value })}
                          />
                          <span className="team-muted">{t('team.writePathsHint')}</span>
                        </label>
                      ) : null}
                      <label className="field">
                        <span className="field-label">{t('team.systemPrompt')}</span>
                        <input
                          className="input"
                          value={draft.systemPrompt}
                          maxLength={400}
                          onChange={(e) => patch(index, { systemPrompt: e.target.value })}
                        />
                      </label>

                      <div className="team-card-foot">
                        {provider ? <span className="team-muted">{provider}</span> : null}
                        {run?.branch ? (
                          <span className="team-muted" title={run.worktreePath}>
                            {run.branch}
                          </span>
                        ) : null}
                        {run ? (
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            onClick={() => abortTeamRun(run.runId)}
                            title={t('team.abort')}
                          >
                            <Icon name="square" size="sm" />
                            {t('team.abort')}
                          </button>
                        ) : null}
                        <div className="team-bar-spacer" />
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          onClick={() => remove(index)}
                        >
                          <Icon name="trash" size="sm" />
                          {t('team.remove')}
                        </button>
                      </div>
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}

        <button
          type="button"
          className="btn btn-ghost team-setup-add"
          onClick={add}
          disabled={drafts.length >= MAX_TEAM_PROFILES}
        >
          <Icon name="plus" size="sm" />
          {t('team.addAgent')}
        </button>

        {error ? <div className="team-setup-error">{error}</div> : null}

        {/* ── A3: yetim worktree'ler (merge bekleyenler kayıtlı koşudadır, burada görünmez) ── */}
        {orphans.length > 0 ? (
          <div className="team-pane-runs">
            <div className="team-pane-section-head">
              <span className="team-pane-section-title">{t('team.orphans.title')}</span>
            </div>
            {orphans.map((o) => (
              <div key={o.path} className="team-agent done error">
                <span className="team-agent-dot" aria-hidden="true" />
                <span className="team-agent-name" title={o.path}>
                  {o.branch}
                </span>
                <span className="team-bar-spacer" />
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => setDiscardTarget(o)}
                >
                  {t('team.orphans.discard')}
                </button>
              </div>
            ))}
          </div>
        ) : null}

        {/* ── P1: paylaşılan görev panosu (görevler + bağımlılıklar) ── */}
        {tasks.length > 0 && activeSessionId ? (
          <div className="team-pane-tasks">
            <div className="team-pane-section-head">
              <span className="team-pane-section-title">{t('team.tasks')}</span>
              <span className="team-pane-section-meta">{tasks.length}</span>
              <span className="team-bar-spacer" />
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setTeamTasks(activeSessionId, [])}
              >
                <Icon name="trash" size="sm" />
                {t('team.tasksClear')}
              </button>
            </div>
            <div className="team-pane-list">
              {tasks.map((task, i) => (
                <div key={task.id} className={`team-task ${task.status}`}>
                  <span className="team-task-id">#{i + 1}</span>
                  <span className="team-task-title" title={task.id}>
                    {task.title}
                  </span>
                  {task.agentId ? <span className="team-muted">@{task.agentId}</span> : null}
                  <span className={`team-task-status ${task.status}`}>
                    {t(TASK_STATUS_KEY[task.status])}
                  </span>
                  {task.dependsOn.length > 0 ? (
                    <span className="team-muted">
                      {t('team.task.deps', { deps: task.dependsOn.join(', ') })}
                    </span>
                  ) : null}
                  {task.files && task.files.length > 0 ? (
                    <span className="team-muted">{task.files.join(', ')}</span>
                  ) : null}
                </div>
              ))}
            </div>
          </div>
        ) : null}

        {/* ── Son koşular ── */}
        {finishedRuns.length > 0 ? (
          <div className="team-pane-runs">
            <div className="team-pane-section-head">
              <span className="team-pane-section-title">{t('team.recentRuns')}</span>
              {liveRuns.length > 0 ? (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => abortTeamRunsForSession(sessionId)}
                  title={t('team.abortAll')}
                >
                  <Icon name="square" size="sm" />
                  {t('team.abortAll')}
                </button>
              ) : null}
            </div>
            {finishedRuns.slice(-6).map((r) => (
              <div key={r.runId} className={`team-agent done ${r.status}`}>
                <span className="team-agent-dot" aria-hidden="true" />
                <span className="team-agent-name">{r.agentName}</span>
                <span className="team-agent-detail">
                  {t(STATUS_KEY[r.status as Exclude<TeamRun['status'], 'running'>])}
                </span>
              </div>
            ))}
          </div>
        ) : null}
      </div>

      {/* ── Sabit footer ── */}
      <div className="team-pane-foot">
        {team ? (
          <button type="button" className="btn btn-danger" onClick={clearTeam}>
            <Icon name="trash" size="sm" />
            {t('team.cleared')}
          </button>
        ) : (
          <span className="sp" />
        )}
        <span className="sp" />
        <button type="button" className="btn btn-primary" onClick={save}>
          <Icon name="check" size="sm" />
          {t('team.save')}
        </button>
      </div>

      <ConfirmDialog
        open={discardTarget !== null}
        title={t('team.orphans.discard')}
        message={
          discardTarget?.branch
            ? t('team.orphans.discardConfirm', { branch: discardTarget.branch })
            : ''
        }
        confirmLabel={t('team.orphans.discard')}
        cancelLabel={t('common.cancel')}
        danger
        initialFocus="cancel"
        onConfirm={() => void discardOrphan()}
        onCancel={() => setDiscardTarget(null)}
      />
    </div>
  );
}
