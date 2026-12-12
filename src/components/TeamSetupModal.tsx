import { useMemo, useState } from 'react';
import { useT } from '../lib/i18n';
import type { AgentProfile, TeamSpec } from '../types';
import {
  getModel,
  hiddenProviders,
  isModelEnabled,
  resolveModels,
  visibleModels,
} from '../lib/providers';
import { useSettingsStore } from '../store/settings';
import { useWorkspaceStore } from '../store/workspace';
import type { ApprovalMode } from '../lib/engine/types';
import { MAX_TEAM_PROFILES, normalizeTeamSpec } from '../lib/engine/team';
import { supportsTools } from '../lib/engine/providers';
import { Icon } from './icons';
import ModelPicker from './ModelPicker';

interface Props {
  open: boolean;
  /** Aktif oturumun mevcut takım tanımı (yoksa boş). */
  team: TeamSpec | undefined;
  /** "anahtar ekle" satırından ayarları aç. */
  onOpenSettings?: () => void;
  onClose: () => void;
  onSave: (team: TeamSpec | null) => void;
}

interface Draft {
  /** React anahtarı (silme sırasında kimlik kaymasın). */
  uid: string;
  /** Mevcut profillerde korunur; yeni profillerde addan türetilir. */
  id: string;
  name: string;
  model: string;
  mode: AgentProfile['mode'];
  systemPrompt: string;
  /** Kimlik otomatik mi (yeni ajan) — ad değiştikçe kimlik de güncellenir. */
  autoId: boolean;
  /** Faz 2: worker dosya alanını değiştirebilsin mi. */
  write: boolean;
  /** A2: yazma kapsamı (virgülle ayrılmış yollar; boş = kökün tamamı). */
  writePaths: string;
}

/** Ad → takım içi kimlik (`[a-z0-9-]`). */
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

function toDrafts(team: TeamSpec | undefined): Draft[] {
  return (team?.profiles ?? []).map((p) => ({
    uid: p.id,
    id: p.id,
    name: p.name,
    model: p.model,
    mode: p.mode,
    systemPrompt: p.systemPrompt ?? '',
    autoId: false,
    write: p.write === true,
    writePaths: (p.writePaths ?? []).join(', '),
  }));
}

/**
 * Faz 1 — ekip kurulum modalı (Faz 2 ile yazma yetkisi).
 *
 * Worker'lar varsayılan olarak **salt-okunur** çalışır (`plan`/`ask`);
 * koordinatör oturumun kendi modeliyle kalır. Her ajan farklı sağlayıcı/model
 * seçebilir. Faz 2: "yazma izni" açılan worker `build` modunda çalışır ve
 * yazmaları çalışma alanı kilidiyle sıraya girer.
 */
export default function TeamSetupModal({ open, team, onOpenSettings, onClose, onSave }: Props) {
  const t = useT();
  const customModels = useSettingsStore((s) => s.customModels);
  const disabledModels = useSettingsStore((s) => s.disabledModels);
  const apiKeys = useSettingsStore((s) => s.apiKeys);
  const modelsDevCatalog = useSettingsStore((s) => s.modelsDevCatalog);
  const liveCatalog = useSettingsStore((s) => s.liveCatalog);
  // Faz 2: yazma izni yalnızca `auto-edit` onay modunda çalışır (worker onay
  // isteyemediği için) — uyarıyı kullanıcıya modalda gösteriyoruz.
  const approvalMode = useWorkspaceStore((s) => s.approvalMode);

  const allModels = useMemo(() => {
    void modelsDevCatalog;
    void liveCatalog;
    return resolveModels(customModels);
  }, [customModels, modelsDevCatalog, liveCatalog]);

  const models = useMemo(
    () => visibleModels(allModels, apiKeys).filter((m) => isModelEnabled(disabledModels, m.id)),
    [allModels, apiKeys, disabledModels],
  );
  const locked = useMemo(() => hiddenProviders(allModels, apiKeys), [allModels, apiKeys]);

  // Modal her açılışta oturumun güncel takımından tazelenir (key ile).
  return open ? (
    <TeamSetupBody
      key={team?.profiles.map((p) => p.id).join(',') || 'empty'}
      team={team}
      models={models}
      locked={locked}
      approvalMode={approvalMode}
      onOpenSettings={onOpenSettings}
      onClose={onClose}
      onSave={onSave}
      t={t}
    />
  ) : null;
}

interface BodyProps extends Omit<Props, 'open' | 'team'> {
  team: TeamSpec | undefined;
  models: ReturnType<typeof resolveModels>;
  locked: ReturnType<typeof hiddenProviders>;
  /** Çalışma alanı onay modu (yazma izni koşulu). */
  approvalMode: ApprovalMode;
  t: ReturnType<typeof useT>;
}

function TeamSetupBody({
  team,
  models,
  locked,
  approvalMode,
  onOpenSettings,
  onClose,
  onSave,
  t,
}: BodyProps) {
  const [drafts, setDrafts] = useState<Draft[]>(() => toDrafts(team));
  const [error, setError] = useState<string | null>(null);

  const add = () =>
    setDrafts((prev) => {
      if (prev.length >= MAX_TEAM_PROFILES) return prev;
      return [
        ...prev,
        {
          uid: `new-${Date.now()}-${prev.length}`,
          id: '',
          name: '',
          model: '',
          mode: 'ask',
          systemPrompt: '',
          autoId: true,
          write: false,
          writePaths: '',
        },
      ];
    });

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
        return merged;
      }),
    );

  const remove = (index: number) => setDrafts((prev) => prev.filter((_, i) => i !== index));

  const save = () => {
    // Faz 2: yazma izni yalnızca `auto-edit` modunda çalışır — kaydetmeye izin
    // verme, çünkü kullanıcı "kaydettim ama worker hata veriyor" durumu yaşar.
    if (drafts.some((d) => d.write) && approvalMode !== 'auto-edit') {
      setError(t('team.writeNeedsAutoEdit', { mode: approvalMode }));
      return;
    }
    const used = new Set<string>();
    const profiles: AgentProfile[] = [];
    for (const draft of drafts) {
      const name = draft.name.trim();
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
      // A2: kapsam yalnız yazabilen profilde taşınır; normalize ederken
      // güvensiz yollar `normalizeTeamSpec` içinde süzülür.
      const writePaths = draft.write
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
        ...(draft.write ? { write: true } : {}),
        ...(writePaths.length > 0 ? { writePaths } : {}),
        ...(systemPrompt ? { systemPrompt } : {}),
      });
    }
    const clean = normalizeTeamSpec({ profiles });
    onSave(clean ?? null);
    onClose();
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div
        className="modal modal-wide"
        role="dialog"
        aria-modal="true"
        aria-label={t('team.title')}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-head">
          <Icon name="sliders" className="head-icon" />
          <span className="modal-title">{t('team.title')}</span>
          <button className="modal-close" onClick={onClose} aria-label={t('common.close')}>
            <Icon name="x" size="sm" />
          </button>
        </div>

        <div className="modal-body team-setup-body">
          <p className="team-setup-hint">{t('team.delegateHint')}</p>
          <div className="team-setup-meta">
            <span className="team-badge">{t('team.worker')}</span>
            <span className="team-muted">{t('team.readOnly')}</span>
            <div className="team-bar-spacer" />
            <span className="team-muted">{t('team.max', { count: MAX_TEAM_PROFILES })}</span>
          </div>

          {drafts.length === 0 ? <div className="team-setup-empty">{t('team.empty')}</div> : null}

          <div className="team-setup-list">
            {drafts.map((draft, index) => (
              <div className="team-setup-row" key={draft.uid}>
                <div className="team-setup-grid">
                  <label className="field">
                    <span className="field-label">{t('team.name')}</span>
                    <input
                      className="input"
                      value={draft.name}
                      placeholder={draft.id}
                      maxLength={40}
                      onChange={(e) => patch(index, { name: e.target.value })}
                    />
                  </label>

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
                </div>
                <div className="team-setup-write">
                  <label className="team-write-toggle">
                    <input
                      type="checkbox"
                      checked={draft.write}
                      onChange={(e) => patch(index, { write: e.target.checked })}
                    />
                    <span>{t('team.write')}</span>
                  </label>
                  <span className="team-muted">{t('team.writeHint')}</span>
                  {draft.write && approvalMode !== 'auto-edit' ? (
                    <span className="team-setup-error">
                      {t('team.writeNeedsAutoEdit', { mode: approvalMode })}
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
                <div className="team-setup-row-foot">
                  {draft.model ? (
                    <span className="team-muted">
                      {getModel(draft.model, useSettingsStore.getState().customModels)?.provider ??
                        ''}
                    </span>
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
            ))}
          </div>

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
        </div>

        <div className="modal-foot">
          <span className="sp" />
          {team ? (
            <button
              type="button"
              className="btn btn-danger"
              onClick={() => {
                onSave(null);
                onClose();
              }}
            >
              <Icon name="trash" size="sm" />
              {t('team.cleared')}
            </button>
          ) : null}
          <button type="button" className="btn" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button type="button" className="btn btn-primary" onClick={save}>
            <Icon name="check" size="sm" />
            {t('team.save')}
          </button>
        </div>
      </div>
    </div>
  );
}
