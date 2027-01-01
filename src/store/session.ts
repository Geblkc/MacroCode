import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type {
  AgentMode,
  Message,
  Provider,
  Session,
  SessionCompaction,
  TeamSpec,
  ThinkingLevel,
} from '../types';
import type { UsageLike } from '../lib/engine/types';
import { normalizeTeamSpec } from '../lib/engine/team';
import { normalizeTeamTasks, type TeamTask } from '../lib/engine/teamTasks';
import { secureRandomId } from '../lib/randomId';
import { t } from '../lib/i18n/core';
import { DEFAULT_MODELS, useSettingsStore } from './settings';
import { getModel } from '../lib/providers';
import {
  clampThinkingLevel,
  defaultThinkingLevelFor,
  normalizeThinkingLevel,
} from '../lib/providers/thinking';
import { createDeferredSessionStorage } from './sessionPersist';
import { normalizeAgentMode } from '../lib/engine/agentModes';
import {
  normalizeScope,
  pickActiveForScope,
  sameScope,
  scopeKey,
  scopeOfSession,
} from '../lib/workspaceScope';
import { useWorkspaceStore } from './workspace';
import { clearComposerDraft } from '../lib/composerDrafts';
import { isImageRef, refImages, refSessionImages } from '../lib/imageDepot';
import { dropSessionInsights } from '../lib/sessionInsightsCache';
import { dropLiveUsage } from './liveUsage';
import { applyStubMeta, isSessionStub, makeSessionStub } from '../lib/sessionArchive';
import { loadSessionBodyFromDb } from '../lib/db';

export function createId(): string {
  return secureRandomId();
}

function uid(): string {
  return createId();
}

/** Boş oturum adı (aktif dilde gösterilir). */
function defaultName(): string {
  return t('session.defaultName');
}

function autoName(content: string): string {
  const name = content.trim().slice(0, 20);
  return name || defaultName();
}

/** Arşivlenmiş (silinmiş sayılan) oturum mu? */
export function isSessionArchived(session: { deletedAt?: number }): boolean {
  return typeof session.deletedAt === 'number';
}

/**
 * localStorage'dan gelen oturum kayıtlarını doğrular (SAF — test edilebilir).
 *
 * SQLite yolu `db.parseSession` içinde normalize ediliyor; localStorage yedeği
 * (DB yoksa/başarısızsa) aynı kapıdan geçmezse:
 *  - `agentMode: 'PLAN '` gibi bir değer oturumu sessizce build davranışına
 *    düşürüyordu → bilinmeyen mod güvenli tarafa (`plan`) çekilir.
 *  - `workspace: '/p/a/'` ile `'/p/a'` iki ayrı kapsam açıyordu → kapsam
 *    normalize edilir; bozuk/boş değer alandan **silinir** (oturum klasörsüz
 *    kovaya düşer, değer uydurulmaz).
 *
 * Alan hiç yoksa dokunulmaz (boşuna nesne kopyası üretilmez).
 */
export function normalizePersistedSessions(sessions: readonly Session[]): Session[] {
  return sessions.map((sess) => {
    if (!sess || typeof sess !== 'object') return sess;
    let next = sess;
    // Faz 10 (P2-14): görsel referansları **referans olarak** kalır. Bellek
    // sözleşmesi artık `Message.images` = `img:<hash>` referansı; data URL
    // yalnız görüntülenirken/sağlayıcıya gönderilirken çözülür (eski Faz 8'de
    // burada data URL'ye çevriliyordu → tüm görseller heap'e dönüyordu).
    if ('agentMode' in next) {
      next = { ...next, agentMode: normalizeAgentMode(next.agentMode, 'plan') };
    }
    if ('thinkingLevel' in next) {
      const level = normalizeThinkingLevel(next.thinkingLevel);
      if (level) {
        next = { ...next, thinkingLevel: level };
      } else {
        const { thinkingLevel: _drop, ...rest } = next;
        next = rest as Session;
      }
    }
    if ('workspace' in next) {
      const scope = normalizeScope(next.workspace as unknown as string);
      if (scope) {
        next = { ...next, workspace: scope };
      } else {
        const { workspace: _drop, ...rest } = next as { workspace?: string };
        next = rest as Session;
      }
    }
    if ('teamTasks' in next) {
      const tasks = normalizeTeamTasks(next.teamTasks);
      if (tasks.length > 0) next = { ...next, teamTasks: tasks };
      else {
        const { teamTasks: _drop, ...rest } = next;
        next = rest as Session;
      }
    }
    return next;
  });
}

interface SessionStore {
  sessions: Session[];
  activeSessionId: string | null;
  /**
   * Oturum başına akış durumu.
   *
   * Oturumlar PARALEL çalışabilir (1. konuşma agent çalışırken 2. konuşma
   * da başlatılabilir); bu yüzden "akış var mı" bilgisi tek global bayrak
   * değil, oturum kimliğiyle tutulur.
   */
  streamingSessions: Record<string, boolean>;
  /**
   * Faz 2: token/bağlam/maliyet türevlerinin sürümü. Yalnızca bu değerler
   * değiştiğinde artar; streaming metin deltaları artırmaz. Bağlam paneli gibi
   * tüketiciler O(mesaj) hesaplarını bu sürüme bağlar.
   */
  usageRevision: number;

  /**
   * Yeni oturum açar ve aktif yapar.
   *
   * `scope` verilmezse **açık klasörün** kapsamı damgalanır (mevcut davranış).
   * Verilirse o kapsam damgalanır — kapsam geçişinin hemen ardından oturum
   * açan yollar (`ensureActiveForScope`) yarış durumunda bile doğru klasöre
   * damga vurur.
   */
  createSession: (scope?: string) => Session;
  /** Oturumu arşive taşır (kalıcı silmez; geçmişten geri yüklenebilir). */
  deleteSession: (id: string) => void;
  /**
   * Arşivdeki oturumu geri getirir ve aktif oturum yapar.
   *
   * Faz 11: gövdesi bellekten düşmüş stub'ların gövdesi DB'den yüklenir
   * (`loadSessionBodyFromDb`); yükleme başarısızsa oturum arşivde kalır ve
   * `false` döner. Bellekte gövdesi olan oturumda senkron çalışır.
   */
  restoreSession: (id: string) => Promise<boolean>;
  /**
   * Faz 11 (P2-13): arşivli oturumların gövdelerini bellekten düşürür
   * (stub'a çevirir). DB'ye yazım başarılı olduktan sonra çağrılır.
   */
  dropArchivedBodies: () => void;
  /** Arşivdeki oturumu kalıcı olarak siler (geri alınamaz). */
  purgeSession: (id: string) => void;
  /** Faz 3: oturumu yeniden adlandır (boş ad yok sayılır, 60 karakterde kesilir). */
  renameSession: (id: string, name: string) => void;
  setActiveSession: (id: string) => void;
  /**
   * Workspace kapsamına göre aktif oturumu seçer.
   *
   * Sıra: kapsamın hatırlanan oturumu → kapsamdaki en yeni → **`null`**.
   * `null` dönerse çağıran (App boot) karar verir; bu aksiyon **oturum
   * oluşturmaz** (klasör değiştirmek sohbet açmamalı).
   */
  activateScope: (scope?: string) => string | null;
  /**
   * Kapsam geçişinin **tek yazma yolu**: aktif oturumu kapsamla uyumlu hale
   * getirir.
   *
   * Sıra:
   *  1. Aktif oturum zaten bu kapsamda ve arşivsiz → hiçbir şey yapılmaz
   *     (durum referansı korunur, gereksiz render yok).
   *  2. Kapsamın hatırlanan / en yeni oturumu varsa → aktif yapılır
   *     ("geri dönünce görünsün").
   *  3. Kapsamda hiç sohbet yoksa → **yeni, BOŞ oturum** açılır
   *     ("klasör değişince oturumlar temizlensin"): eski klasörün sohbeti
   *     ekranda kalmaz, o klasöre ait geçmiş DB'de korunur.
   *
   * Oturum oluşturma kararı burada verilir çünkü `activateScope` saf kalmalı
   * (mevcut testler ve `/root` bilgi akışı ona bağlı).
   */
  ensureActiveForScope: (scope?: string) => string;
  /**
   * Açılışta **taze, boş** oturum açar ve aktif yapar.
   *
   * Her uygulama açılışı temiz bir sohbetle başlar: önceki oturumlar silinmez
   * (sidebar/geçmişten erişilir), yalnız aktif olan yenisi olur. Damga açık
   * klasöre vurulur (kök yoksa genel kova). Boot yolu bunu tek kez çağırır.
   */
  createBootSession: () => Session;
  /**
   * Oturumu başka bir workspace kapsamına taşır (karar 1a: **elle** taşıma).
   *
   * Kapsamı olmayan eski sohbetler görünür kalır; kullanıcı Oturum
   * geçmişinden bunları istediği klasöre taşır. Otomatik damgalama yoktur.
   * Aynı kapsama taşıma **no-op**'tur (durum referansı korunur).
   */
  setSessionWorkspace: (id: string, scope: string) => void;
  addMessage: (sessionId: string, message: Message) => void;
  /** Faz 1 (K5): tool sonuçlarını kalıcı katmana sistem mesajı olarak yazar. */
  addToolMessages: (
    sessionId: string,
    items: Array<Partial<Message> & { role: 'system'; content: string }>,
  ) => void;
  /** Faz 1 (K5): assistant mesajına tool çağrılarını ekler (çok turlu geçmiş için). */
  appendToolCalls: (
    sessionId: string,
    assistantId: string,
    calls: NonNullable<Message['toolCalls']>,
  ) => void;
  /**
   * Streaming delta'si ekler: son mesaj assistant ise icerige eklenir,
   * degilse yeni assistant mesaji acilir.
   */
  updateLastMessage: (sessionId: string, content: string) => void;
  /**
   * Faz 7 A3: **belirli** bir assistant mesajına metin ekler.
   *
   * Agent döngüsünde tool sonuçları kalıcı katmana `role: 'system'` mesajı
   * olarak yazılır; `updateLastMessage` "son mesaj assistant olmalı" kuralı
   * yüzünden bir sonraki turdaki metni **yeni** bir assistant mesajına
   * yazıyordu (cevap parçalanıyordu). Agent artık hedef mesajı sabit tutar.
   */
  appendToMessage: (sessionId: string, messageId: string, content: string) => void;
  /**
   * Akış ortası ağ hatasında güvenli retry için kısmi çıktıyı geri alır.
   * Yalnızca hedef assistant mesajının akış alanlarını eski haline getirir;
   * tamamlanmış tool sonuçlarına dokunmaz.
   */
  restoreMessageSnapshot: (
    sessionId: string,
    messageId: string,
    snapshot: {
      content: string;
      reasoning?: string;
      toolCalls?: Message['toolCalls'];
      thinking?: Message['thinking'];
    },
  ) => void;
  /**
   * Faz 12 B.6: kalıcı compaction özetini yaz/temizle (restart sonrası bağlam korunur).
   */
  setCompaction: (sessionId: string, compaction: SessionCompaction | null) => void;
  clearSession: (sessionId: string) => void;
  removeMessage: (sessionId: string, messageId: string) => void;
  updateSessionModel: (sessionId: string, patch: { provider?: Provider; model?: string }) => void;
  /** Oturumun düşünme düzeyini modelin desteklediği kümeye kırparak yazar. */
  setSessionThinkingLevel: (sessionId: string, level: ThinkingLevel) => void;
  setAgentMode: (sessionId: string, mode: AgentMode) => void;
  /**
   * Faz 1: oturuma takım tanımı yaz/kaldır (`null` = tek ajan).
   * Profiller `lib/engine/team.normalizeTeamSpec` ile süzülür.
   */
  setSessionTeam: (sessionId: string, team: TeamSpec | null) => void;
  /** P1: oturumun paylaşılan takım görev panosunu yaz (`[]` = panoyu temizle). */
  setTeamTasks: (sessionId: string, tasks: TeamTask[]) => void;
  setMessageUsage: (sessionId: string, messageId: string, usage: UsageLike) => void;
  /** Son isteğin bağlam boyutu (agent'ta `tokens` kümülatif olduğundan ayrı). */
  setMessageLastRequest: (
    sessionId: string,
    messageId: string,
    usage: { input: number; output: number },
  ) => void;
  /** Faz 4: reasoning delta'sini assistant mesajına ekler. */
  appendReasoning: (sessionId: string, messageId: string, delta: string) => void;
  /** Faz 4: turun imzalı thinking bloklarını assistant mesajına yazar. */
  setAssistantThinking: (
    sessionId: string,
    messageId: string,
    blocks: Array<{ thinking: string; signature: string }>,
  ) => void;
  /**
   * Oturumun akış durumunu değiştirir (oturum bazlı).
   * `false` verildiğinde kayıt tamamen silinir (bayrak şişmez).
   */
  setStreaming: (sessionId: string, value: boolean) => void;
  /** Verilen oturumda akış var mı? (oturum kimliği yoksa false). */
  isStreamingFor: (sessionId: string | null | undefined) => boolean;
  getActiveSession: () => Session | null;
}

type PersistedSessionState = Pick<SessionStore, 'sessions' | 'activeSessionId'>;

/**
 * Faz 8 (P2-14) — oturumun kalıcılık kopyasında görselleri referansa çevirir.
 *
 * `partialize` her `set()`'te çağrılır (streaming'de saniyede onlarca kez);
 * görsel içermeyen oturumlar için aynı referans döner, görselli olanlar
 * oturum referansına göre önbelleklenir → streaming boyunca mesaj dizisi
 * yeniden taranmaz (memo). Oturum nesnesi değişince (yeni mesaj/delta) önbellek
 * tazelenir; bu yüzden anahtar **referans** (WeakMap) ve önbelleklenen çıktı
 * o oturumun kopyasıdır.
 */
const refMessageCache = new WeakMap<Message, Message>();

function imageRefMessage(m: Message): Message {
  const images = m.images;
  if (!images || images.length === 0) return m;
  // Faz 10: mesaj zaten referans taşıyorsa dokunma (bellekteki sözleşme).
  if (images.every(isImageRef)) return m;
  const cached = refMessageCache.get(m);
  if (cached) return cached;
  const out = { ...m, images: refImages(images) };
  refMessageCache.set(m, out);
  return out;
}

function imageRefSession(sess: Session): Session {
  // Faz 10: mesajlar zaten referans taşıyorsa oturum aynen döner (kopya yok).
  if (!sess.messages.some((m) => m.images?.some((v) => !isImageRef(v)))) return sess;
  return { ...sess, messages: sess.messages.map(imageRefMessage) };
}

/**
 * Faz 11 (P2-13): localStorage'a arşiv stub'ları küçük haliyle, gövdesi
 * olan oturumlar görsel-referanslı haliyle yazılır.
 *
 * Yeni arşivlenen ama henüz DB'ye yazılmamış gövde (stub değil) burada
 * **tam** kalır: DB yazımı başarılı olmadan localStorage yedeği kaybedilmez
 * (`dropArchivedBodies` yalnız başarılı yazımdan sonra stub'a çevirir).
 * Böylece bir sonraki boot hidrasyonu arşivi stub olarak taşır.
 */
function localStorageSession(sess: Session): Session {
  if (isSessionStub(sess)) return sess;
  return imageRefSession(sess);
}

/**
 * Faz 1: localStorage yazımı ertelenir (streaming sırasında serialize YOK).
 * SQLite asıl depo; localStorage yalnız kapanış/yedek güvenlik ağı.
 */
const sessionPersist = createDeferredSessionStorage<PersistedSessionState>();

/** Bekleyen localStorage yazmasını hemen uygular (test/kapanış). */
export function flushSessionPersist(): void {
  sessionPersist.flush();
}

/** Test gözlemi: yazılmayı bekleyen state var mı? */
export function hasPendingSessionPersist(): boolean {
  return sessionPersist.hasPending();
}

export const useSessionStore = create<SessionStore>()(
  persist(
    (set, get) => ({
      sessions: [],
      activeSessionId: null,
      streamingSessions: {},
      usageRevision: 0,

      createSession: (scopeInput) => {
        const settings = useSettingsStore.getState();
        // Workspace damgası: sohbet, açıldığı anda hangi klasördeyse ona bağlanır.
        // Kök yoksa `''` (genel kova) — alan yine de **yazılır** (yeni oturumun
        // kapsamı bellidir; sonradan `/root` verilirse kullanıcı geçmişten taşır).
        // Çağıran açıkça kapsam verdiyse o kazanır (klasör geçişinin hemen
        // ardından açılan oturum yanlış klasöre damgalanmasın).
        const scope = normalizeScope(scopeInput ?? useWorkspaceStore.getState().root);
        const model = settings.currentModel || DEFAULT_MODELS[settings.currentProvider];
        const meta = getModel(model, settings.customModels);
        const session: Session = {
          id: uid(),
          name: defaultName(),
          createdAt: Date.now(),
          updatedAt: Date.now(),
          messages: [],
          provider: settings.currentProvider,
          model,
          systemPrompt: settings.systemPrompt,
          agentMode: 'build',
          workspace: scope,
          // Model varsayılanı yoksa global varsayılan (medium), modele kırpılır.
          thinkingLevel: defaultThinkingLevelFor(meta, settings),
        };
        set((s) => ({
          sessions: [...s.sessions, session],
          activeSessionId: session.id,
        }));
        // Kapsamın "son aktif oturumu" olarak hatırlanır (klasöre dönüşte geri gelir).
        useWorkspaceStore.getState().rememberActive(scope, session.id);
        return session;
      },

      deleteSession: (id) => {
        set((s) => {
          const target = s.sessions.find((sess) => sess.id === id);
          if (!target || isSessionArchived(target)) return s;
          // Kalıcı silme yerine arşivleme: veri korunur, geçmişten geri
          // yüklenebilir. updatedAt'e dokunmayız (boot tazelik karşılaştırması
          // bozulmasın diye); yalnızca deletedAt yazılır.
          const sessions = s.sessions.map((sess) =>
            sess.id === id ? { ...sess, deletedAt: Date.now() } : sess,
          );
          // Aktif oturum arşivlendiyse kapsam içinde devralacak oturum ara
          // (hatırlanan kayıt arşivdeki oturumu işaret ediyor olabilir).
          const scope = scopeOfSession(target);
          const activeSessionId =
            s.activeSessionId === id
              ? pickActiveForScope(sessions, scope, null)
              : s.activeSessionId;
          // Arşivlenen oturumun akış bayrağı da düşsün (bellekte kalıntı olmasın).
          const streamingSessions = { ...s.streamingSessions };
          delete streamingSessions[id];
          return { sessions, activeSessionId, streamingSessions };
        });
        // Hatırlanan "son aktif" kaydı arşivdeki oturumu göstermemeli.
        useWorkspaceStore.getState().forgetSession(id);
      },

      restoreSession: (id) => {
        const target = get().sessions.find((sess) => sess.id === id);
        if (!target) return Promise.resolve(false);
        if (!isSessionStub(target)) {
          set((s) => {
            const sessions = s.sessions.map((sess) => {
              if (sess.id !== id) return sess;
              const { deletedAt: _drop, ...rest } = sess;
              return rest;
            });
            return { sessions, activeSessionId: id };
          });
          const restored = get().sessions.find((sess) => sess.id === id);
          if (restored) useWorkspaceStore.getState().rememberActive(scopeOfSession(restored), id);
          return Promise.resolve(true);
        }
        // Faz 11 (P2-13): gövde bellekte yok → DB'den yükle. Başarısızsa
        // oturum arşivde/stub olarak kalır (veri kaybı yok).
        return (async () => {
          let loaded: Session | null = null;
          try {
            loaded = await loadSessionBodyFromDb(id);
          } catch {
            loaded = null;
          }
          if (!loaded) return false;
          // Eski gövdedeki data URL görselleri (varsa) referansa çevrilir;
          // başarısız olursa gövde olduğu gibi yüklenir (geri yükleme bozulmaz).
          try {
            loaded = await refSessionImages(loaded);
          } catch {
            // Görsel migrasyonu kritik değil.
          }
          const current = get().sessions.find((sess) => sess.id === id);
          // Bu sırada kalıcı silinmiş olabilir.
          if (!current) return false;
          const merged = isSessionStub(current) ? applyStubMeta(loaded, current) : loaded;
          const { deletedAt: _drop, ...restored } = merged;
          set((s) => ({
            sessions: s.sessions.map((sess) => (sess.id === id ? restored : sess)),
            activeSessionId: id,
          }));
          const finalSess = get().sessions.find((sess) => sess.id === id);
          if (finalSess) {
            useWorkspaceStore.getState().rememberActive(scopeOfSession(finalSess), id);
          }
          return true;
        })();
      },

      dropArchivedBodies: () => {
        const sessions = get().sessions;
        let changed = false;
        const next = sessions.map((sess) => {
          if (!isSessionArchived(sess) || isSessionStub(sess)) return sess;
          changed = true;
          return makeSessionStub(sess);
        });
        if (changed) set({ sessions: next });
      },

      setSessionWorkspace: (id, scopeInput) => {
        // Karar 1a: eski (klasörsüz) sohbetler görünür kalır ve kullanıcı
        // Oturum geçmişinden **elle** taşır. Otomatik damgalama yok.
        const scope = normalizeScope(scopeInput);
        set((s) => {
          const target = s.sessions.find((sess) => sess.id === id);
          if (!target || scopeOfSession(target) === scope) return s;
          const sessions = s.sessions.map((sess) =>
            sess.id === id ? { ...sess, workspace: scope } : sess,
          );
          // Taşınan oturum artık yeni kapsamın "son aktif"i olabilir; eski
          // kapsamdaki hatırlanan kaydı geçersizleşir.
          const activeSessionId =
            s.activeSessionId === id ? pickActiveForScope(sessions, scope, id) : s.activeSessionId;
          return { sessions, activeSessionId };
        });
        const ws = useWorkspaceStore.getState();
        ws.forgetSession(id);
        if (get().activeSessionId === id) ws.rememberActive(scope, id);
      },

      purgeSession: (id) => {
        set((s) => {
          const target = s.sessions.find((sess) => sess.id === id);
          const sessions = s.sessions.filter((sess) => sess.id !== id);
          const scope = scopeOfSession(target);
          const activeSessionId =
            s.activeSessionId === id
              ? pickActiveForScope(sessions, scope, null)
              : s.activeSessionId;
          const streamingSessions = { ...s.streamingSessions };
          delete streamingSessions[id];
          return { sessions, activeSessionId, streamingSessions };
        });
        // Kalıcı silinen oturum hiçbir kapsamda hatırlanmamalı.
        useWorkspaceStore.getState().forgetSession(id);
        // Yarım kalmış composer taslağı da düşsün (bellek birikimi önlemi).
        clearComposerDraft(id);
        // Türev önbelleği de düşsün (silinen oturumun insights'ı bellekte kalmasın).
        dropSessionInsights(id);
        // Canlı kullanım sayacı da düşsün (hayalet tok/s göstergesi kalmasın).
        dropLiveUsage(id);
      },

      renameSession: (id, name) => {
        const clean = name.trim().slice(0, 60);
        // Boş ad yok sayılır (satır silinmesin); updatedAt'e dokunulmaz
        // (yeniden adlandırma grup sırasını oynatmaz).
        if (!clean) return;
        set((s) => ({
          sessions: s.sessions.map((sess) => (sess.id === id ? { ...sess, name: clean } : sess)),
        }));
      },

      setActiveSession: (id) => {
        const target = get().sessions.find((sess) => sess.id === id && !isSessionArchived(sess));
        if (!target) return;
        // Faz 11: gövdesi bellekte olmayan (stub) oturum DB'den yüklenmeden
        // aktif yapılmaz — aksi halde boş gövdeyle mesaj eklenebilirdi.
        if (isSessionStub(target)) {
          void get().restoreSession(id);
          return;
        }
        // Kapsamın son aktif oturumu hatırlanır → klasöre dönüşte geri gelir.
        useWorkspaceStore.getState().rememberActive(scopeOfSession(target), id);
        set({ activeSessionId: id });
      },

      activateScope: (scopeInput) => {
        const ws = useWorkspaceStore.getState();
        const scope = normalizeScope(scopeInput ?? ws.root);
        const s = get();
        const next = pickActiveForScope(s.sessions, scope, ws.activeByScope[scope] ?? null);
        if (next && next !== s.activeSessionId) set({ activeSessionId: next });
        // Kapsamda sohbet yoksa `null`: oturum OLUŞTURULMAZ (App karar verir).
        return next;
      },

      ensureActiveForScope: (scopeInput) => {
        const ws = useWorkspaceStore.getState();
        const scope = normalizeScope(scopeInput ?? ws.root);
        const s = get();
        // 1) Aktif oturum zaten bu kapsamda ve arşivsiz → dokunma.
        const active = s.sessions.find((sess) => sess.id === s.activeSessionId);
        if (active && !isSessionArchived(active) && sameScope(scopeOfSession(active), scope)) {
          return active.id;
        }
        // 2) Kapsamın hatırlanan / en yeni oturumu.
        const remembered = ws.activeByScope[scopeKey(scope)] ?? null;
        const next = pickActiveForScope(s.sessions, scope, remembered);
        if (next) {
          if (next !== s.activeSessionId) set({ activeSessionId: next });
          return next;
        }
        // 3) Kapsam boş → temiz bir oturum aç (eski klasörün sohbeti ekranda kalmasın).
        return get().createSession(scope).id;
      },

      // Açılış: hatırlanan/eski oturum geri getirilmez; taze boş oturum aktif olur.
      // Damga `createSession`da açık kökten vurulur, hatırlama da orada yapılır.
      createBootSession: () => get().createSession(),

      addMessage: (sessionId, message) =>
        set((s) => ({
          usageRevision: s.usageRevision + 1,
          sessions: s.sessions.map((sess) => {
            if (sess.id !== sessionId) return sess;
            const hasUser = sess.messages.some((m) => m.role === 'user');
            const name =
              message.role === 'user' && !hasUser ? autoName(message.content) : sess.name;
            return {
              ...sess,
              name,
              updatedAt: Date.now(),
              messages: [...sess.messages, message],
            };
          }),
        })),

      addToolMessages: (sessionId, items) =>
        set((s) => ({
          usageRevision: s.usageRevision + 1,
          sessions: s.sessions.map((sess) => {
            if (sess.id !== sessionId) return sess;
            const now = Date.now();
            const msgs: Message[] = items.map((it) => ({
              id: it.id ?? uid(),
              role: 'system',
              content: it.content,
              timestamp: it.timestamp ?? now,
              ...(it.model !== undefined ? { model: it.model } : {}),
              ...(it.provider !== undefined ? { provider: it.provider } : {}),
              ...(it.tokens !== undefined ? { tokens: it.tokens } : {}),
              ...(it.images !== undefined ? { images: it.images } : {}),
              ...(it.toolCalls !== undefined ? { toolCalls: it.toolCalls } : {}),
              ...(it.toolCallId !== undefined ? { toolCallId: it.toolCallId } : {}),
              ...(it.toolName !== undefined ? { toolName: it.toolName } : {}),
              ...(it.isError !== undefined ? { isError: it.isError } : {}),
              ...(it.reasoning !== undefined ? { reasoning: it.reasoning } : {}),
              ...(it.thinking !== undefined ? { thinking: it.thinking } : {}),
              ...(it.agentId !== undefined ? { agentId: it.agentId } : {}),
              ...(it.agentName !== undefined ? { agentName: it.agentName } : {}),
              ...(it.runId !== undefined ? { runId: it.runId } : {}),
            }));
            return { ...sess, updatedAt: now, messages: [...sess.messages, ...msgs] };
          }),
        })),

      appendToolCalls: (sessionId, assistantId, calls) =>
        set((s) => ({
          // Bağlam paneli araç çağrısını sonuç beklemeden görsün.
          usageRevision: s.usageRevision + 1,
          sessions: s.sessions.map((sess) => {
            if (sess.id !== sessionId) return sess;
            return {
              ...sess,
              updatedAt: Date.now(),
              messages: sess.messages.map((m) =>
                m.id === assistantId && m.role === 'assistant'
                  ? { ...m, toolCalls: [...(m.toolCalls ?? []), ...calls] }
                  : m,
              ),
            };
          }),
        })),

      updateLastMessage: (sessionId, content) =>
        set((s) => ({
          sessions: s.sessions.map((sess) => {
            if (sess.id !== sessionId) return sess;
            const last = sess.messages[sess.messages.length - 1];
            if (!last || last.role !== 'assistant') {
              const settings = useSettingsStore.getState();
              const fresh: Message = {
                id: uid(),
                role: 'assistant',
                content,
                timestamp: Date.now(),
                model: sess.model || settings.currentModel,
                provider: sess.provider,
              };
              return { ...sess, updatedAt: Date.now(), messages: [...sess.messages, fresh] };
            }
            const updated: Message = { ...last, content: last.content + content };
            return {
              ...sess,
              updatedAt: Date.now(),
              messages: [...sess.messages.slice(0, -1), updated],
            };
          }),
        })),

      appendToMessage: (sessionId, messageId, content) =>
        set((s) => ({
          sessions: s.sessions.map((sess) => {
            if (sess.id !== sessionId) return sess;
            // Streaming hedefi neredeyse her zaman sondadır; uzun geçmişte
            // baştan `findIndex` taraması yerine sondan bak (her delta'da O(n)
            // yerine O(1) arama; kopyalama maliyeti mesaj bazında kalır).
            let idx = -1;
            for (let i = sess.messages.length - 1; i >= 0; i--) {
              if (sess.messages[i].id === messageId) {
                idx = i;
                break;
              }
            }
            if (idx === -1) {
              // Hedef mesaj yok (silinmiş olabilir) → yeni assistant mesajı aç.
              const settings = useSettingsStore.getState();
              const fresh: Message = {
                id: messageId,
                role: 'assistant',
                content,
                timestamp: Date.now(),
                model: sess.model || settings.currentModel,
                provider: sess.provider,
              };
              return { ...sess, updatedAt: Date.now(), messages: [...sess.messages, fresh] };
            }
            const target = sess.messages[idx];
            const updated: Message = { ...target, content: target.content + content };
            return {
              ...sess,
              updatedAt: Date.now(),
              messages: [...sess.messages.slice(0, idx), updated, ...sess.messages.slice(idx + 1)],
            };
          }),
        })),

      restoreMessageSnapshot: (sessionId, messageId, snapshot) =>
        set((s) => ({
          // Geri alma içerik + toolCalls değiştirir → türevleri tazele.
          usageRevision: s.usageRevision + 1,
          sessions: s.sessions.map((sess) => {
            if (sess.id !== sessionId) return sess;
            const idx = sess.messages.findIndex((m) => m.id === messageId);
            if (idx === -1) return sess;
            const target = sess.messages[idx];
            const restored: Message = { ...target, content: snapshot.content };
            if (snapshot.reasoning !== undefined) restored.reasoning = snapshot.reasoning;
            else delete restored.reasoning;
            if (snapshot.toolCalls !== undefined) restored.toolCalls = snapshot.toolCalls;
            else delete restored.toolCalls;
            if (snapshot.thinking !== undefined) restored.thinking = snapshot.thinking;
            else delete restored.thinking;
            return {
              ...sess,
              updatedAt: Date.now(),
              messages: [...sess.messages.slice(0, idx), restored, ...sess.messages.slice(idx + 1)],
            };
          }),
        })),

      setCompaction: (sessionId, compaction) =>
        set((s) => ({
          sessions: s.sessions.map((sess) => {
            if (sess.id !== sessionId) return sess;
            if (!compaction) {
              const { compaction: _drop, ...rest } = sess;
              return { ...rest, updatedAt: Date.now() };
            }
            return { ...sess, compaction, updatedAt: Date.now() };
          }),
        })),

      clearSession: (sessionId) =>
        set((s) => ({
          usageRevision: s.usageRevision + 1,
          sessions: s.sessions.map((sess) => {
            if (sess.id !== sessionId) return sess;
            // Faz 12 B.6: sıfırlamada özet de düşer (eski bağlamın izi kalmasın).
            const { compaction: _drop, ...rest } = sess;
            return { ...rest, messages: [], updatedAt: Date.now() };
          }),
        })),

      removeMessage: (sessionId, messageId) =>
        set((s) => ({
          usageRevision: s.usageRevision + 1,
          sessions: s.sessions.map((sess) =>
            sess.id === sessionId
              ? {
                  ...sess,
                  updatedAt: Date.now(),
                  messages: sess.messages.filter((m) => m.id !== messageId),
                }
              : sess,
          ),
        })),

      updateSessionModel: (sessionId, patch) =>
        set((s) => {
          const settings = useSettingsStore.getState();
          return {
            sessions: s.sessions.map((sess) => {
              if (sess.id !== sessionId) return sess;
              const provider = patch.provider ?? sess.provider;
              const model = patch.model ?? sess.model;
              const next: Session = {
                ...sess,
                provider,
                model,
                updatedAt: Date.now(),
              };
              if (model !== sess.model || provider !== sess.provider) {
                const meta = getModel(model, settings.customModels);
                const requested = sess.thinkingLevel ?? defaultThinkingLevelFor(meta, settings);
                next.thinkingLevel = clampThinkingLevel(meta, requested);
              }
              return next;
            }),
          };
        }),

      setSessionThinkingLevel: (sessionId, level) =>
        set((s) => {
          const settings = useSettingsStore.getState();
          return {
            sessions: s.sessions.map((sess) => {
              if (sess.id !== sessionId) return sess;
              const meta = getModel(sess.model, settings.customModels);
              return {
                ...sess,
                thinkingLevel: clampThinkingLevel(meta, level),
                updatedAt: Date.now(),
              };
            }),
          };
        }),

      setAgentMode: (sessionId, mode) =>
        set((s) => ({
          sessions: s.sessions.map((sess) =>
            sess.id === sessionId
              ? {
                  ...sess,
                  agentMode: mode,
                  updatedAt: Date.now(),
                }
              : sess,
          ),
        })),

      setSessionTeam: (sessionId, team) => {
        // Faz 1: güvenlik sınırı — worker'lar yalnız salt-okunur modda.
        const clean = normalizeTeamSpec(team);
        set((s) => ({
          sessions: s.sessions.map((sess) => {
            if (sess.id !== sessionId) return sess;
            if (!clean) {
              const { team: _drop, ...rest } = sess;
              return { ...rest, updatedAt: Date.now() };
            }
            return { ...sess, team: clean, updatedAt: Date.now() };
          }),
        }));
      },

      setTeamTasks: (sessionId, tasks) => {
        const clean = normalizeTeamTasks(tasks);
        set((s) => ({
          sessions: s.sessions.map((sess) => {
            if (sess.id !== sessionId) return sess;
            if (clean.length === 0) {
              const { teamTasks: _drop, ...rest } = sess;
              return { ...rest, updatedAt: Date.now() };
            }
            return { ...sess, teamTasks: clean, updatedAt: Date.now() };
          }),
        }));
      },

      setMessageUsage: (sessionId, messageId, usage) =>
        set((s) => ({
          usageRevision: s.usageRevision + 1,
          sessions: s.sessions.map((sess) =>
            sess.id === sessionId
              ? {
                  ...sess,
                  updatedAt: Date.now(),
                  messages: sess.messages.map((m) =>
                    m.id === messageId ? { ...m, tokens: { ...usage } } : m,
                  ),
                }
              : sess,
          ),
        })),

      setMessageLastRequest: (sessionId, messageId, usage) =>
        set((s) => ({
          usageRevision: s.usageRevision + 1,
          sessions: s.sessions.map((sess) =>
            sess.id === sessionId
              ? {
                  ...sess,
                  messages: sess.messages.map((m) =>
                    m.id === messageId
                      ? {
                          ...m,
                          lastRequest: {
                            input: Math.max(0, usage.input),
                            output: Math.max(0, usage.output),
                          },
                        }
                      : m,
                  ),
                }
              : sess,
          ),
        })),

      appendReasoning: (sessionId, messageId, delta) =>
        set((s) => ({
          sessions: s.sessions.map((sess) => {
            if (sess.id !== sessionId) return sess;
            let idx = -1;
            for (let i = sess.messages.length - 1; i >= 0; i--) {
              const m = sess.messages[i];
              if (m.id === messageId && m.role === 'assistant') {
                idx = i;
                break;
              }
            }
            if (idx === -1) return sess;
            const target = sess.messages[idx];
            const updated: Message = {
              ...target,
              reasoning: `${target.reasoning ?? ''}${delta}`,
            };
            return {
              ...sess,
              updatedAt: Date.now(),
              messages: [...sess.messages.slice(0, idx), updated, ...sess.messages.slice(idx + 1)],
            };
          }),
        })),

      setAssistantThinking: (sessionId, messageId, blocks) =>
        set((s) => ({
          sessions: s.sessions.map((sess) =>
            sess.id === sessionId
              ? {
                  ...sess,
                  updatedAt: Date.now(),
                  messages: sess.messages.map((m) =>
                    m.id === messageId && m.role === 'assistant'
                      ? { ...m, thinking: blocks.map((b) => ({ ...b })) }
                      : m,
                  ),
                }
              : sess,
          ),
        })),

      setStreaming: (sessionId, value) =>
        set((s) => {
          if (!sessionId) return s;
          const current = s.streamingSessions[sessionId] === true;
          if (current === value) return s;
          const streamingSessions = { ...s.streamingSessions };
          if (value) streamingSessions[sessionId] = true;
          else delete streamingSessions[sessionId];
          // Akış bitince yaklaşık bağlam/token göstergesi tazelensin.
          return value
            ? { streamingSessions }
            : { streamingSessions, usageRevision: s.usageRevision + 1 };
        }),

      isStreamingFor: (sessionId) => !!sessionId && get().streamingSessions[sessionId] === true,

      getActiveSession: () => {
        const { sessions, activeSessionId } = get();
        return (
          sessions.find(
            (sess) =>
              sess.id === activeSessionId && !isSessionArchived(sess) && !isSessionStub(sess),
          ) ?? null
        );
      },
    }),
    {
      name: 'macrocode-sessions',
      // Faz 1: serialize + localStorage yazımı debounce edilir; her token'da
      // tüm transkript stringify edilmez.
      storage: sessionPersist.storage,
      /**
       * Faz 8 (P2-14) — **görseller localStorage kaydından çıkarılır.**
       *
       * `persist` her `set()`'te (streaming'de saniyede onlarca kez) tüm
       * oturumları serialize eder. Ekli görseller tam data URL olarak
       * `Message.images` içinde durduğu için her yazma 200–400 KB'lık base64
       * bloklarını kopyalıyor ve birkaç ekli sohbet ~5 MB localStorage
       * kotasını doldurup **tüm** oturum kaydını düşürebiliyordu.
       *
       * Burada içerik-adresli ayrı depoya (bkz. `lib/imageDepot.ts`) referans
       * yazılır: `images: ['img:abc']`. Hidrasyonda `merge` referansı data
       * URL'ye geri çözer — bellekteki sözleşme (data URL) değişmez.
       *
       * Alabildiğimiz kadar hızlı tutulur: `refImages` yalnız zaten depoda
       * olan (bu süreçte görülmüş) data URL'ler için Map sorgusu yapar; ilk
       * görülüşte hash bir kez hesaplanır.
       */
      partialize: (s): PersistedSessionState => ({
        sessions: s.sessions.map(localStorageSession),
        activeSessionId: s.activeSessionId,
      }),
      /**
       * Bölüm 9 + Workspace kapsamı: localStorage'dan gelen kayıtlarda
       * `agentMode` ve `workspace` doğrulanır.
       *
       * Doğrulama mantığı `normalizePersistedSessions` (SAF) içindedir —
       * burada yalnız bağlanır. Ayrıntılı gerekçe o fonksiyonun docblock'unda.
       */
      merge: (persisted, current) => {
        const p = persisted as Partial<PersistedSessionState> | undefined;
        if (!p || !Array.isArray(p.sessions)) return current;
        return {
          ...current,
          sessions: normalizePersistedSessions(p.sessions),
          activeSessionId:
            typeof p.activeSessionId === 'string' ? p.activeSessionId : current.activeSessionId,
        };
      },
    },
  ),
);
