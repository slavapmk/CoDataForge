import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import type { Message, ToolDefinition } from '@/engine/types';
import { ApiError, apiErrorText, conversationsApi, type ConversationHistoryEntry, type ConversationStatus, type ServerConversation } from '@/lib/api';
import { usePreferredLocale, translate, type LocaleKey } from '@/lib/locale';
import { Button } from '@/components/ui/Button';
import { Textarea } from '@/components/ui/Input';
import { acquireConfirmedSnapshot, heartbeatConflicts } from './editorSnapshot';
import { PreferenceAuthoring, type PreferenceData } from './PreferenceAuthoring';

type CanonicalData = { type: 'sft' | 'dpo' | 'preference' | 'kto' | 'rl'; messages: Message[]; [key: string]: unknown };
type PanelError = { reason: unknown; fallbackKey: LocaleKey };
type Props = { projectId: string; userId: string | null; canEdit: boolean; conversation: ServerConversation<CanonicalData>; initialLeaseToken?: string; leaveRequest?: { sequence: number; targetId: string | null } | null; onNavigate: (targetId: string | null) => void; onLeaveCancelled?: () => void; onSaved: (saved: ServerConversation<CanonicalData>) => void };

export function ServerConversationPanel({ projectId, userId, canEdit, conversation, initialLeaseToken, leaveRequest, onNavigate, onLeaveCancelled, onSaved }: Props) {
  const locale = usePreferredLocale();
  const t = (key: Parameters<typeof translate>[1]) => translate(locale, key);
  const [isMobile, setIsMobile] = useState(() => typeof window !== 'undefined' && window.matchMedia('(max-width: 767px)').matches);
  const panelRef = useRef<HTMLElement | null>(null);
  const [data, setData] = useState<CanonicalData>(() => structuredClone(conversation.data));
  const [status, setStatus] = useState<ConversationStatus>(conversation.status);
  const [version, setVersion] = useState(conversation.version);
  const [leaseToken, setLeaseToken] = useState<string | null>(initialLeaseToken ?? null);
  const [leaseState, setLeaseState] = useState<'acquiring' | 'held' | 'busy' | 'lost'>('acquiring');
  const [saveState, setSaveState] = useState<'saved' | 'pending' | 'saving' | 'error'>('saved');
  const [error, setError] = useState<PanelError | null>(null);
  const [snapshotConflict, setSnapshotConflict] = useState(false);
  const [recoveryDraft, setRecoveryDraft] = useState<{ data: CanonicalData; status: ConversationStatus; version: number } | null>(null);
  const [history, setHistory] = useState<ConversationHistoryEntry<CanonicalData>[] | null>(null);
  const [toolCallDrafts, setToolCallDrafts] = useState<Record<number, string>>({});
  const invalidToolCallDrafts = useRef(new Set<number>());
  const [toolsJsonDraft, setToolsJsonDraft] = useState<string | null>(null);
  const [invalidToolsJson, setInvalidToolsJson] = useState(false);
  const [restoringVersion, setRestoringVersion] = useState(false);
  const idleDialogRef = useRef<HTMLDivElement | null>(null);
  const [idlePrompt, setIdlePrompt] = useState(false);
  const [idleChoice, setIdleChoice] = useState<'busy' | 'forbidden' | null>(null);
  const [reacquiring, setReacquiring] = useState(false);
  const [draftVersionChanged, setDraftVersionChanged] = useState(false);
  const [closing, setClosing] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const idleTimer = useRef<number | undefined>(undefined);
  const checkpointTimer = useRef<number | undefined>(undefined);
  const queue = useRef(Promise.resolve());
  const observedVersion = useRef(0);
  const conflictRef = useRef(false);
  const ownedToken = useRef<string | null>(null);
  const latest = useRef({ data, status, version, token: leaseToken });
  const baseline = useRef({ data: structuredClone(conversation.data), status: conversation.status });
  const persistRef = useRef<(snapshot: { data: CanonicalData; status: ConversationStatus }) => Promise<void>>(async () => undefined);
  const alive = useRef(true);
  const lastSaveSucceeded = useRef(true);
  const ownsRecoveryDraft = useRef(false);
  const preexistingRecoveryDraft = useRef<string | null>(null);
  const idlePromptRef = useRef(false);
  const closingRef = useRef(false);
  const handledLeaveSequence = useRef(0);
  const requestedTarget = useRef<string | null>(null);
  const hasRequestedTarget = useRef(false);
  const checkpointFingerprint = useRef(JSON.stringify({ data: conversation.data, status: conversation.status }));
  latest.current = { data, status, version, token: leaseToken };

  useEffect(() => {
    const media = window.matchMedia('(max-width: 767px)');
    const update = () => setIsMobile(media.matches);
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);

  useEffect(() => {
    if (!isMobile) return;
    const focusable = Array.from(panelRef.current?.querySelectorAll<HTMLElement>(
      'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])',
    ) ?? []).find((element) => element.getClientRects().length > 0);
    (focusable ?? panelRef.current)?.focus();
  }, [isMobile]);

  useEffect(() => {
    if (!idlePrompt && !idleChoice) return;
    idleDialogRef.current?.querySelector<HTMLElement>('button:not([disabled])')?.focus();
  }, [idlePrompt, idleChoice]);

  function toolCallJsonError() {
    return locale === 'ru' ? 'Исправьте JSON для вызовов инструментов перед сохранением.' : 'Fix the tool call JSON before saving.';
  }

  function toolsJsonError() {
    return locale === 'ru' ? 'Исправьте JSON доступных инструментов перед сохранением.' : 'Fix the available tools JSON before saving.';
  }

  function fingerprint(snapshot: { data: CanonicalData; status: ConversationStatus }) {
    return JSON.stringify(snapshot);
  }

  function preserveDraft(snapshot = latest.current, updateState = true) {
    if (!userId) return;
    const draft = { data: structuredClone(snapshot.data), status: snapshot.status, version: snapshot.version };
    localStorage.setItem(`codataforge.draft:${userId}:${projectId}:${conversation.id}`, JSON.stringify(draft));
    ownsRecoveryDraft.current = true;
    if (updateState) setRecoveryDraft(draft);
  }

  function releaseOwned(token: string) {
    if (ownedToken.current !== token) return Promise.resolve();
    ownedToken.current = null;
    return conversationsApi.releaseLease(projectId, conversation.id, token).catch(() => undefined);
  }

  function checkConflict() {
    if (!conflictRef.current && observedVersion.current > latest.current.version) {
      conflictRef.current = true;
      lastSaveSucceeded.current = false;
      if (fingerprint({ data: latest.current.data, status: latest.current.status }) !== fingerprint(baseline.current)) preserveDraft();
      setSnapshotConflict(true); setLeaseState('lost');
      window.dispatchEvent(new CustomEvent('conversation-presence', { detail: { conversationId: conversation.id, mode: 'view' } }));
    }
    return conflictRef.current;
  }

  function armIdleTimer() {
    if (idleTimer.current !== undefined) window.clearTimeout(idleTimer.current);
    if (!canEdit || !userId || leaseState !== 'held' || idlePromptRef.current) return;
    idleTimer.current = window.setTimeout(() => { void pauseForIdle(); }, 15 * 60 * 1000);
  }

  function noteUserActivity() {
    if (!idlePromptRef.current) armIdleTimer();
  }

  useEffect(() => {
    alive.current = true;
    if (!canEdit || !userId) { setLeaseState('lost'); return () => { alive.current = false; }; }
    try {
      const saved = localStorage.getItem(`codataforge.draft:${userId}:${projectId}:${conversation.id}`);
      preexistingRecoveryDraft.current = saved;
      if (saved) setRecoveryDraft(JSON.parse(saved));
    } catch { setRecoveryDraft(null); }
    let snapshotReady = false;
    let active = true;
    // StrictMode immediately replays effects in development. Defer the request
    // one microtask so the discarded setup is marked inactive before it can
    // acquire a lease that races the active setup.
    queueMicrotask(() => {
      if (!active) return;
      void acquireConfirmedSnapshot(
        async () => {
          const lease = await conversationsApi.acquireLease(projectId, conversation.id, initialLeaseToken);
          ownedToken.current = lease.lease_token;
          if (!active || closingRef.current) {
            await releaseOwned(lease.lease_token);
            throw new Error('Panel closed');
          }
          return lease;
        },
        () => conversationsApi.get(projectId, conversation.id) as Promise<ServerConversation<CanonicalData>>,
        (token) => releaseOwned(token),
      ).then(({ lease, snapshot }) => {
        if (!active || closingRef.current) { void releaseOwned(lease.lease_token); return; }
        snapshotReady = true;
        const freshData = structuredClone(snapshot.data);
        latest.current = { data: freshData, status: snapshot.status, version: snapshot.version, token: lease.lease_token };
        baseline.current = { data: structuredClone(freshData), status: snapshot.status };
        checkpointFingerprint.current = fingerprint({ data: freshData, status: snapshot.status });
        setData(freshData); setStatus(snapshot.status); setVersion(snapshot.version); setLeaseToken(lease.lease_token); setLeaseState('held');
        onSaved(snapshot);
        window.dispatchEvent(new CustomEvent('conversation-presence', { detail: { conversationId: conversation.id, mode: 'edit' } }));
      }).catch((reason: unknown) => {
        if (!active || closingRef.current) return;
        if (reason instanceof Error && reason.name === 'SnapshotConflict') setSnapshotConflict(true);
        else setError({ reason, fallbackKey: 'requestError' });
        setLeaseState(reason instanceof Error && 'status' in reason && reason.status === 423 ? 'busy' : 'lost');
      });
    });
    const heartbeat = window.setInterval(() => {
      const token = latest.current.token;
      if (!alive.current || !snapshotReady || idlePromptRef.current || !token) return;
      void conversationsApi.acquireLease(projectId, conversation.id, token).then((lease) => {
        if (!active || closingRef.current) return;
        observedVersion.current = Math.max(observedVersion.current, lease.version);
        // A heartbeat can arrive before an already-started save response. Wait for it
        // before deciding whether the server has advanced independently.
        void heartbeatConflicts(lease.version, queue.current, () => latest.current.version).then((conflict) => {
          if (!active || closingRef.current || !conflict) return;
          checkConflict();
        });
      }).catch((reason: unknown) => {
        if (active && !closingRef.current) { setLeaseState('lost'); setError({ reason, fallbackKey: 'requestError' }); window.dispatchEvent(new CustomEvent('conversation-presence', { detail: { conversationId: conversation.id, mode: 'view' } })); }
      });
    }, 30_000);
    return () => {
      active = false;
      const snapshot = latest.current;
      const changed = fingerprint({ data: snapshot.data, status: snapshot.status }) !== fingerprint(baseline.current);
      // A route change unmounts this panel without running close(). Persist the
      // latest in-memory edit synchronously before clearing its debounce timer.
      if (changed && !closingRef.current) {
        try { preserveDraft(snapshot, false); } catch { /* Keep teardown and lease release reliable. */ }
      }
      alive.current = false;
      if (ownedToken.current) void releaseOwned(ownedToken.current);
      window.clearInterval(heartbeat);
      if (timer.current !== undefined) window.clearTimeout(timer.current);
      if (idleTimer.current !== undefined) window.clearTimeout(idleTimer.current);
      if (checkpointTimer.current !== undefined) window.clearInterval(checkpointTimer.current);
    };
  }, [projectId, conversation.id, initialLeaseToken, userId, canEdit]);

  useEffect(() => {
    if (leaseState !== 'held' || idlePrompt) return;
    armIdleTimer();
    return () => { if (idleTimer.current !== undefined) window.clearTimeout(idleTimer.current); };
  }, [leaseState, idlePrompt, canEdit, userId, projectId, conversation.id]);

  const persist = useCallback((snapshot: { data: CanonicalData; status: ConversationStatus }): Promise<void> => {
    const token = latest.current.token;
    if (!token || leaseState !== 'held') return Promise.resolve();
      if (invalidToolCallDrafts.current.size > 0 || invalidToolsJson) {
        setSaveState('error'); setError({ reason: new Error(invalidToolsJson ? toolsJsonError() : toolCallJsonError()), fallbackKey: 'saveFailedCopyDraft' });
      return Promise.resolve();
    }
    setSaveState('pending');
    lastSaveSucceeded.current = false;
    queue.current = queue.current.then(async () => {
      if (!alive.current || checkConflict()) return;
      const expected = latest.current.version;
      setSaveState('saving');
      try {
        const saved = await conversationsApi.save(projectId, conversation.id, { lease_token: token, expected_version: expected, status: snapshot.status, data: snapshot.data });
        if (!alive.current) return;
        latest.current.version = saved.version; latest.current.token = saved.lease_token ?? token; ownedToken.current = saved.lease_token ?? token;
        setVersion(saved.version); setLeaseToken(saved.lease_token ?? token); setSaveState('saved'); setError(null); lastSaveSucceeded.current = true; baseline.current = { data: structuredClone(snapshot.data), status: snapshot.status }; checkpointFingerprint.current = fingerprint(snapshot);
        if (fingerprint({ data: latest.current.data, status: latest.current.status }) === fingerprint(snapshot)) {
          if (userId) localStorage.removeItem(`codataforge.draft:${userId}:${projectId}:${conversation.id}`);
          setRecoveryDraft(null);
          ownsRecoveryDraft.current = false;
          preexistingRecoveryDraft.current = null;
        }
        onSaved(saved);
      } catch (reason) {
        if (!alive.current) return;
        setSaveState('error'); lastSaveSucceeded.current = false; if (reason instanceof Error && 'status' in reason && [409, 423, 401, 403].includes(Number(reason.status))) { setLeaseState('lost'); window.dispatchEvent(new CustomEvent('conversation-presence', { detail: { conversationId: conversation.id, mode: 'view' } })); } setError({ reason, fallbackKey: 'saveFailedCopyDraft' });
      }
    });
    return queue.current;
  }, [projectId, conversation.id, leaseState, onSaved]);
  persistRef.current = persist;

  const checkpoint = useCallback((): Promise<void> => {
    if (!canEdit || !userId || leaseState !== 'held' || idlePromptRef.current) return Promise.resolve();
    if (invalidToolCallDrafts.current.size > 0) {
      setSaveState('error'); setError({ reason: new Error(toolCallJsonError()), fallbackKey: 'saveFailedCopyDraft' });
      return Promise.resolve();
    }
    if (timer.current !== undefined) { window.clearTimeout(timer.current); timer.current = undefined; }
    queue.current = queue.current.then(async () => {
      if (!alive.current || idlePromptRef.current || checkConflict()) return;
      const snapshot = latest.current;
      if (!snapshot.token || leaseState !== 'held') return;
      const checkpointValue = { data: structuredClone(snapshot.data), status: snapshot.status };
      const checkpointMark = fingerprint(checkpointValue);
      if (checkpointMark === checkpointFingerprint.current) return;
      setSaveState('saving');
      try {
        const saved = await conversationsApi.save(projectId, conversation.id, { lease_token: snapshot.token, expected_version: snapshot.version, status: checkpointValue.status, data: checkpointValue.data });
        if (!alive.current) return;
        latest.current.version = saved.version; latest.current.token = saved.lease_token ?? snapshot.token; ownedToken.current = saved.lease_token ?? snapshot.token;
        setVersion(saved.version); setLeaseToken(saved.lease_token ?? snapshot.token); setSaveState('saved'); setError(null); lastSaveSucceeded.current = true;
        baseline.current = checkpointValue; checkpointFingerprint.current = checkpointMark;
        if (fingerprint({ data: latest.current.data, status: latest.current.status }) === checkpointMark) {
          localStorage.removeItem(`codataforge.draft:${userId}:${projectId}:${conversation.id}`);
          setRecoveryDraft(null);
          ownsRecoveryDraft.current = false;
          preexistingRecoveryDraft.current = null;
        }
        onSaved(saved);
      } catch (reason) {
        if (!alive.current) return;
        setSaveState('error'); lastSaveSucceeded.current = false; setError({ reason, fallbackKey: 'saveFailedCopyDraft' });
        if (reason instanceof ApiError && [401, 403, 409, 423].includes(reason.status)) {
          setLeaseState('lost'); window.dispatchEvent(new CustomEvent('conversation-presence', { detail: { conversationId: conversation.id, mode: 'view' } }));
        }
      }
    });
    return queue.current;
  }, [canEdit, userId, leaseState, projectId, conversation.id, onSaved]);

  useEffect(() => {
    if (leaseState !== 'held' || idlePrompt || !canEdit || !userId) return;
    checkpointTimer.current = window.setInterval(() => { void checkpoint(); }, 5 * 60 * 1000);
    return () => { if (checkpointTimer.current !== undefined) window.clearInterval(checkpointTimer.current); };
  }, [leaseState, idlePrompt, canEdit, userId, checkpoint]);

  async function pauseForIdle() {
    if (idlePromptRef.current || !canEdit || !userId) return;
    idlePromptRef.current = true;
    setIdlePrompt(true);
    if (timer.current !== undefined) { window.clearTimeout(timer.current); timer.current = undefined; }
    if (checkpointTimer.current !== undefined) { window.clearInterval(checkpointTimer.current); checkpointTimer.current = undefined; }
    await queue.current.catch(() => undefined);
    const snapshot = latest.current;
    const changed = fingerprint({ data: snapshot.data, status: snapshot.status }) !== fingerprint(baseline.current);
    if (changed && snapshot.token && leaseState === 'held') await persistRef.current({ data: snapshot.data, status: snapshot.status });
    const afterFlush = latest.current;
    const stillChanged = fingerprint({ data: afterFlush.data, status: afterFlush.status }) !== fingerprint(baseline.current);
    if (stillChanged || !lastSaveSucceeded.current) preserveDraft(afterFlush);
    if (afterFlush.token) await releaseOwned(afterFlush.token);
    latest.current.token = null;
    setLeaseToken(null);
    setLeaseState('lost');
    window.dispatchEvent(new CustomEvent('conversation-presence', { detail: { conversationId: conversation.id, mode: 'view' } }));
  }

  async function resumeAfterIdle() {
    if (reacquiring) return;
    setReacquiring(true);
    setError(null);
    const previous = latest.current;
    let acquiredToken: string | null = null;
    try {
      const lease = await conversationsApi.acquireLease(projectId, conversation.id);
      acquiredToken = lease.lease_token;
      ownedToken.current = acquiredToken;
      if (!alive.current || closingRef.current) { await releaseOwned(acquiredToken); return; }
      const current = await conversationsApi.get(projectId, conversation.id) as ServerConversation<CanonicalData>;
      if (!alive.current || closingRef.current) { await releaseOwned(acquiredToken); return; }
      if (current.version !== previous.version) {
        preserveDraft(previous);
        setDraftVersionChanged(true);
      }
      const freshData = structuredClone(current.data);
      latest.current = { data: freshData, status: current.status, version: current.version, token: lease.lease_token };
      setData(freshData);
      setStatus(current.status);
      setVersion(current.version);
      setLeaseToken(lease.lease_token);
      baseline.current = { data: structuredClone(freshData), status: current.status };
      checkpointFingerprint.current = fingerprint({ data: freshData, status: current.status });
      setSaveState('saved');
      setLeaseState('held');
      setIdleChoice(null);
      idlePromptRef.current = false;
      setIdlePrompt(false);
      onSaved(current);
      window.dispatchEvent(new CustomEvent('conversation-presence', { detail: { conversationId: conversation.id, mode: 'edit' } }));
    } catch (reason) {
      if (acquiredToken) await releaseOwned(acquiredToken);
      if (!alive.current || closingRef.current) return;
      const code = reason instanceof ApiError ? reason.status : Number((reason as { status?: unknown })?.status);
      if (code === 423) {
        preserveDraft(previous);
        setIdleChoice('busy');
        setIdlePrompt(false);
      } else if (code === 401 || code === 403) {
        preserveDraft(previous);
        setIdleChoice('forbidden');
        setIdlePrompt(false);
      } else {
        setError({ reason, fallbackKey: 'requestError' });
      }
    } finally {
      if (alive.current && !closingRef.current) setReacquiring(false);
    }
  }

  async function leaveIdleEditor(copyDraft: boolean) {
    if (copyDraft) {
      preserveDraft(latest.current);
      await navigator.clipboard.writeText(JSON.stringify({ data: latest.current.data, status: latest.current.status }, null, 2)).catch(() => undefined);
    }
    idlePromptRef.current = false;
    setIdlePrompt(false);
    setIdleChoice(null);
    await close(null, true);
  }

  useEffect(() => {
    if (leaseState !== 'held' || closingRef.current) return;
    if (timer.current !== undefined) window.clearTimeout(timer.current);
    const changed = fingerprint({ data, status }) !== fingerprint(baseline.current);
    if (!changed) return;
    setSaveState('pending');
    timer.current = window.setTimeout(() => persist({ data, status }), 700);
    return () => { if (timer.current !== undefined) window.clearTimeout(timer.current); };
  }, [data, status, leaseState, persist]);

  useLayoutEffect(() => {
    if (closingRef.current || !canEdit || !userId) return;
    const current = latest.current;
    const changed = fingerprint({ data: current.data, status: current.status }) !== fingerprint(baseline.current);
    if (!changed) {
      if (ownsRecoveryDraft.current) {
        if (preexistingRecoveryDraft.current !== null) {
          localStorage.setItem(`codataforge.draft:${userId}:${projectId}:${conversation.id}`, preexistingRecoveryDraft.current);
          try { setRecoveryDraft(JSON.parse(preexistingRecoveryDraft.current)); } catch { setRecoveryDraft(null); }
        } else {
          localStorage.removeItem(`codataforge.draft:${userId}:${projectId}:${conversation.id}`);
          setRecoveryDraft(null);
        }
        ownsRecoveryDraft.current = false;
      }
      return;
    }
    if (leaseState !== 'held') return;
    // Keep recovery independent of the server autosave debounce and page teardown.
    // Read the current ref and baseline so a late effect cannot overwrite a newer edit
    // or resurrect a draft after the matching server save has completed.
    try { preserveDraft(current, false); } catch { /* Autosave and explicit close still report server state. */ }
  }, [data, status, version, leaseState, userId, canEdit, projectId, conversation.id]);

  async function retryEditLock() {
    if (leaseState !== 'busy' || !canEdit || !userId || closingRef.current) return;
    setLeaseState('acquiring');
    setError(null);
    try {
      const { lease, snapshot } = await acquireConfirmedSnapshot(
        async () => {
          const acquired = await conversationsApi.acquireLease(projectId, conversation.id);
          ownedToken.current = acquired.lease_token;
          return acquired;
        },
        () => conversationsApi.get(projectId, conversation.id) as Promise<ServerConversation<CanonicalData>>,
        (token) => releaseOwned(token),
      );
      if (!alive.current || closingRef.current) { await releaseOwned(lease.lease_token); return; }
      const freshData = structuredClone(snapshot.data);
      latest.current = { data: freshData, status: snapshot.status, version: snapshot.version, token: lease.lease_token };
      baseline.current = { data: structuredClone(freshData), status: snapshot.status };
      checkpointFingerprint.current = fingerprint({ data: freshData, status: snapshot.status });
      setData(freshData); setStatus(snapshot.status); setVersion(snapshot.version); setLeaseToken(lease.lease_token); setLeaseState('held');
      onSaved(snapshot);
      window.dispatchEvent(new CustomEvent('conversation-presence', { detail: { conversationId: conversation.id, mode: 'edit' } }));
    } catch (reason) {
      if (!alive.current || closingRef.current) return;
      setError({ reason, fallbackKey: 'requestError' });
      setLeaseState(reason instanceof Error && 'status' in reason && reason.status === 423 ? 'busy' : 'lost');
    }
  }

  function changeMessage(index: number, patch: Partial<Message>) {
    setData((current) => ({ ...current, messages: current.messages.map((message, i) => i === index ? { ...message, ...patch } : message) }));
  }

  function changeToolCallsJson(index: number, text: string) {
    setToolCallDrafts((current) => ({ ...current, [index]: text }));
    try {
      const calls: unknown = JSON.parse(text);
      if (!Array.isArray(calls)) throw new Error('Expected an array');
      invalidToolCallDrafts.current.delete(index);
      changeMessage(index, { toolCalls: calls as Message['toolCalls'] });
      setToolCallDrafts((current) => { const next = { ...current }; delete next[index]; return next; });
    } catch {
      invalidToolCallDrafts.current.add(index);
    }
  }

  function changeToolsJson(text: string) {
    setToolsJsonDraft(text);
    try {
      const parsed: unknown = JSON.parse(text);
      if (!Array.isArray(parsed) || parsed.some((tool) => !tool || typeof tool.name !== 'string' || !tool.name.trim() || !tool.parameters || typeof tool.parameters !== 'object' || Array.isArray(tool.parameters))) throw new Error('invalid tool schema');
      const names = parsed.map((tool) => tool.name as string);
      if (new Set(names).size !== names.length) throw new Error('duplicate tool name');
      setData((current) => ({ ...current, tools: structuredClone(parsed as ToolDefinition[]) }));
      setToolsJsonDraft(null); setInvalidToolsJson(false);
    } catch { setInvalidToolsJson(true); }
  }

  const systemIndex = data.messages.findIndex((message) => message.role === 'system');
  const updateSystemPrompt = (content: string) => setData((current) => {
    const index = current.messages.findIndex((message) => message.role === 'system');
    if (index >= 0) return { ...current, messages: current.messages.map((message, i) => i === index ? { ...message, content } : message) };
    if (!content) return current;
    return { ...current, messages: [{ role: 'system', content }, ...current.messages] };
  });

  async function close(targetId: string | null = null, allowUnsaved = false) {
    if (closingRef.current) return;
    if (invalidToolCallDrafts.current.size > 0 || invalidToolsJson) {
      setSaveState('error'); setError({ reason: new Error(invalidToolsJson ? toolsJsonError() : toolCallJsonError()), fallbackKey: 'saveFailedCopyDraft' });
      hasRequestedTarget.current = false; requestedTarget.current = null; onLeaveCancelled?.();
      return;
    }
    closingRef.current = true;
    setClosing(true);
    if (timer.current !== undefined) window.clearTimeout(timer.current);
    if (idleTimer.current !== undefined) window.clearTimeout(idleTimer.current);
    if (checkpointTimer.current !== undefined) window.clearInterval(checkpointTimer.current);
    await queue.current.catch(() => undefined);
    let current = latest.current;
    let changed = fingerprint({ data: current.data, status: current.status }) !== fingerprint(baseline.current);
    if (changed && current.token && leaseState === 'held') {
      await persistRef.current({ data: current.data, status: current.status });
      current = latest.current;
      changed = fingerprint({ data: current.data, status: current.status }) !== fingerprint(baseline.current);
    }
    const unsaved = changed && (!lastSaveSucceeded.current || !current.token || leaseState !== 'held');
    if (unsaved && !allowUnsaved) {
      try { preserveDraft(current); } catch { /* Leave the editor open if recovery storage is unavailable. */ }
      closingRef.current = false;
      // A rejected leave is a one-shot attempt. A later Close must not reuse
      // the destination requested by the failed A -> B transition.
      hasRequestedTarget.current = false;
      requestedTarget.current = null;
      onLeaveCancelled?.();
      setClosing(false);
      return;
    }
    if (userId) {
      if (unsaved) localStorage.setItem(`codataforge.draft:${userId}:${projectId}:${conversation.id}`, JSON.stringify({ data: current.data, status: current.status, version: current.version }));
      else if (!recoveryDraft) localStorage.removeItem(`codataforge.draft:${userId}:${projectId}:${conversation.id}`);
    }
    if (ownedToken.current) await releaseOwned(ownedToken.current);
    window.dispatchEvent(new CustomEvent('conversation-presence', { detail: { conversationId: null, mode: 'view' } }));
    const destination = hasRequestedTarget.current ? requestedTarget.current : targetId;
    hasRequestedTarget.current = false;
    onNavigate(destination);
  }

  useEffect(() => {
    if (!leaveRequest || leaveRequest.sequence <= handledLeaveSequence.current) return;
    handledLeaveSequence.current = leaveRequest.sequence;
    requestedTarget.current = leaveRequest.targetId;
    hasRequestedTarget.current = true;
    void close(leaveRequest.targetId);
  }, [leaveRequest]);

  function handlePanelKeyDown(event: KeyboardEvent<HTMLElement>) {
    noteUserActivity();
    if (event.key === 'Escape' && !idlePrompt && !idleChoice) {
      if (!isMobile) return;
      event.preventDefault();
      void close();
      return;
    }
    if (event.key !== 'Tab') return;
    const focusRoot = idlePrompt || idleChoice ? idleDialogRef.current : isMobile ? panelRef.current : null;
    if (!focusRoot) return;
    const focusable = Array.from(focusRoot.querySelectorAll<HTMLElement>(
      'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])',
    ) ?? []).filter((element) => element.getClientRects().length > 0);
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (!first || !last) {
      event.preventDefault();
      panelRef.current?.focus();
    } else if (event.shiftKey && (document.activeElement === first || document.activeElement === panelRef.current)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && (document.activeElement === last || document.activeElement === panelRef.current)) {
      event.preventDefault();
      first.focus();
    }
  }

  function restoreDraft() {
    if (!recoveryDraft || recoveryDraft.version !== version || leaseState !== 'held') return;
    setData(structuredClone(recoveryDraft.data));
    setStatus(recoveryDraft.status);
    setRecoveryDraft(null);
  }

  async function loadHistory() {
    try { setHistory(await conversationsApi.history(projectId, conversation.id) as ConversationHistoryEntry<CanonicalData>[]); }
    catch (reason) { setError({ reason, fallbackKey: 'requestError' }); }
  }

  async function restoreVersion(entry: ConversationHistoryEntry<CanonicalData>) {
    if (!leaseToken || leaseState !== 'held' || status !== 'draft' || saveState !== 'saved' || restoringVersion || invalidToolCallDrafts.current.size > 0 || invalidToolsJson || fingerprint({ data: latest.current.data, status: latest.current.status }) !== fingerprint(baseline.current)) return;
    if (!window.confirm(t('historyRestoreConfirm'))) return;
    setRestoringVersion(true);
    try {
      const restored = await conversationsApi.restore(projectId, conversation.id, { version: entry.version, lease_token: leaseToken, expected_version: version });
      const restoredData = restored.data as CanonicalData;
      latest.current = { data: structuredClone(restoredData), status: restored.status, version: restored.version, token: restored.lease_token ?? leaseToken };
      setToolCallDrafts({}); invalidToolCallDrafts.current.clear(); setToolsJsonDraft(null); setInvalidToolsJson(false);
      setData(structuredClone(restoredData)); setStatus(restored.status); setVersion(restored.version); setLeaseToken(restored.lease_token ?? leaseToken);
      baseline.current = { data: structuredClone(restoredData), status: restored.status }; checkpointFingerprint.current = fingerprint({ data: restoredData, status: restored.status }); setSaveState('saved'); setError(null); onSaved(restored as ServerConversation<CanonicalData>);
      await loadHistory();
    } catch (reason) { setError({ reason, fallbackKey: 'requestError' }); }
    finally { setRestoringVersion(false); }
  }

  const statusEditable = canEdit && leaseState === 'held' && !idlePrompt && !idleChoice && !closing;
  const editable = statusEditable && status === 'draft' && !restoringVersion;
  const toolsSection = <section className="rounded border border-hairline bg-surface-2 p-3"><label htmlFor="available-tools" className="mb-1 block text-xs font-semibold uppercase text-ink-dim">{locale === 'ru' ? 'Доступные инструменты' : 'Available tools'}</label><p className="mb-2 text-xs text-ink-faint">{locale === 'ru' ? 'Локальная копия набора этого диалога. Изменения шаблона проекта её не затрагивают.' : 'Conversation-local copy. Project preset changes do not affect it.'}</p><Textarea id="available-tools" className="min-h-28 font-mono text-xs" value={toolsJsonDraft ?? JSON.stringify(data.tools ?? [], null, 2)} disabled={!editable} aria-invalid={invalidToolsJson} onChange={(event) => changeToolsJson(event.target.value)} />{invalidToolsJson && <span role="alert" className="mt-1 block text-xs text-danger">{toolsJsonError()}</span>}</section>;
  return <aside ref={panelRef} onPointerDown={noteUserActivity} onKeyDown={handlePanelKeyDown} onInput={noteUserActivity} role={isMobile ? 'dialog' : undefined} aria-modal={isMobile ? true : undefined} tabIndex={isMobile ? -1 : undefined} className="relative w-[min(45vw,620px)] shrink-0 overflow-auto border-l border-hairline bg-surface p-4 max-md:fixed max-md:inset-x-0 max-md:bottom-0 max-md:top-[72px] max-md:z-20 max-md:w-auto max-md:shadow-xl" aria-label={t('conversationEditor')}>
    <header className="mb-3 flex flex-wrap items-center justify-between gap-2"><div><h2 className="text-sm font-semibold">{t('conversationEditor')}</h2><p className="text-xs text-ink-faint">v{version} · {leaseState === 'held' ? t('editLock') : leaseState === 'busy' ? t('leaseBusy') : leaseState === 'acquiring' ? t('leaseAcquiring') : t('leaseLost')}</p></div><div className="flex items-center gap-2"><select className="h-8 rounded border border-hairline bg-surface-2 px-2 text-xs" value={status} onChange={(event) => setStatus(event.target.value as ConversationStatus)} disabled={!statusEditable || invalidToolsJson || invalidToolCallDrafts.current.size > 0} aria-label={t('conversations')}>{(['draft', 'review', 'ready'] as const).map((value) => <option key={value} value={value}>{t(value)}</option>)}</select><Button data-editor-close={isMobile ? '' : undefined} size="xs" onClick={() => void close()} disabled={closing || idlePrompt || Boolean(idleChoice)}>{closing ? t('saving') : t('close')}</Button></div></header>
    <p className="mb-3 text-xs text-ink-dim" role="status">{saveState === 'saved' ? t('saved') : saveState === 'pending' ? t('unsaved') : saveState === 'saving' ? t('saving') : (locale === 'ru' ? 'Ошибка сохранения' : 'Save failed')}</p>
    {snapshotConflict && <div role="alert" className="mb-3 rounded border border-danger/40 bg-danger/10 p-2 text-sm text-danger">{locale === 'ru' ? 'Версия разговора изменилась. Редактирование остановлено; скопируйте доступный черновик, закройте панель и откройте её снова для загрузки актуальной версии.' : 'The conversation version changed. Editing has stopped; copy any available draft, close the panel and reopen it to load the current version.'}</div>}
    {error !== null && <div role="alert" className="mb-3 rounded border border-danger/40 bg-danger/10 p-2 text-sm text-danger">{apiErrorText(error.reason, locale, error.fallbackKey)}{saveState === 'error' && <p className="mt-1">{t('saveFailedCopyDraft')}</p>}</div>}
    {recoveryDraft && <div className="mb-3 rounded border border-hairline bg-surface-2 p-2 text-sm"><p>{locale === 'ru' ? 'Найден локальный черновик. Он не применяется автоматически.' : 'A saved local draft is available. It is not applied automatically.'}</p>{leaseState === 'busy' && <p className="mt-1 text-xs text-ink-dim">{t('leaseRetryHelp')}</p>}<div className="mt-2 flex flex-wrap gap-2"><Button size="xs" onClick={restoreDraft} disabled={recoveryDraft.version !== version || leaseState !== 'held'}>{t('restoreDraft')}</Button><Button size="xs" variant="ghost" onClick={() => void navigator.clipboard.writeText(JSON.stringify(recoveryDraft.data, null, 2))}>{t('copyDraft')}</Button>{leaseState === 'busy' && <Button size="xs" variant="outline" onClick={() => void retryEditLock()}>{t('retryEditLock')}</Button>}</div></div>}
    <div className="space-y-3">

      {data.type === 'sft' ? <>
      <section className="rounded border border-hairline bg-surface-2 p-3"><label htmlFor="system-prompt" className="mb-1 block text-xs font-semibold uppercase text-ink-dim">{t('systemPrompt')}</label><Textarea id="system-prompt" value={systemIndex >= 0 ? data.messages[systemIndex].content : ''} disabled={!editable} onChange={(event) => updateSystemPrompt(event.target.value)} placeholder={t('optionalSystemPrompt')} /></section>
      {toolsSection}
      {data.messages.map((message, index) => <section key={index} className="rounded border border-hairline bg-surface-2 p-3"><div className="mb-2 flex items-center gap-2"><label className="text-xs font-semibold uppercase text-ink-dim" htmlFor={`role-${index}`}>{t('role')}</label><select id={`role-${index}`} className="h-7 rounded border border-hairline bg-surface px-2 text-xs" value={message.role} disabled={!editable} onChange={(event) => changeMessage(index, { role: event.target.value as Message['role'] })}>{['system','developer','user','assistant','tool'].map((role) => <option key={role}>{role}</option>)}</select><Button size="xs" variant="ghost" disabled={!editable} onClick={() => setData((current) => ({ ...current, messages: current.messages.filter((_, i) => i !== index) }))}>{t('removeMessage')}</Button></div><Textarea value={message.content} onChange={(event) => changeMessage(index, { content: event.target.value })} disabled={!editable} aria-label={locale === 'ru' ? `Текст сообщения: ${message.role}` : `${message.role} message content`} className="min-h-24" />
        <details className="mt-2"><summary className="cursor-pointer text-xs text-ink-dim">{t('additionalFields')}</summary><div className="mt-2 space-y-2">{(message.role === 'assistant' || message.role === 'tool') && <label className="block text-xs text-ink-dim">{t('messageName')}<input className="mt-1 h-8 w-full rounded border border-hairline bg-surface px-2 text-xs" value={message.name ?? ''} disabled={!editable} onChange={(event) => changeMessage(index, { name: event.target.value || undefined })} /></label>}{message.role === 'assistant' && <label className="block text-xs text-ink-dim">{t('reasoning')}<Textarea className="mt-1 min-h-16" value={message.reasoning ?? ''} disabled={!editable} onChange={(event) => changeMessage(index, { reasoning: event.target.value || undefined })} /></label>}{message.role === 'assistant' && <label className="block text-xs text-ink-dim">{t('toolCallsJson')}<Textarea className="mt-1 min-h-20 font-mono text-xs" value={toolCallDrafts[index] ?? JSON.stringify(message.toolCalls ?? [], null, 2)} disabled={!editable} aria-invalid={invalidToolCallDrafts.current.has(index)} onChange={(event) => changeToolCallsJson(index, event.target.value)} />{invalidToolCallDrafts.current.has(index) && <span role="alert" className="mt-1 block text-danger">{toolCallJsonError()}</span>}</label>}{message.role === 'tool' && <label className="block text-xs text-ink-dim">{t('toolCallId')}<input className="mt-1 h-8 w-full rounded border border-hairline bg-surface px-2 text-xs" value={message.toolCallId ?? ''} disabled={!editable} onChange={(event) => changeMessage(index, { toolCallId: event.target.value || undefined })} /></label>}{message.role === 'assistant' && <label className="flex items-center gap-2 text-xs text-ink-dim">{t('trainingWeight')}<select className="h-7 rounded border border-hairline bg-surface px-2" value={message.weight ?? 1} disabled={!editable} onChange={(event) => changeMessage(index, { weight: Number(event.target.value) as 0 | 1 })}><option value={1}>1</option><option value={0}>0</option></select></label>}</div></details></section>)}
      <Button variant="outline" disabled={!editable} onClick={() => setData((current) => ({ ...current, messages: [...current.messages, { role: current.messages.length ? 'assistant' : 'user', content: '' }] }))}>{t('addMessage')}</Button>
      </> : <>{toolsSection}<PreferenceAuthoring data={data as PreferenceData} editable={editable} locale={locale} onChange={(next) => setData(next as CanonicalData)} /></>}
      {canEdit && <section className="rounded border border-hairline bg-surface-2 p-3"><div className="flex items-center justify-between gap-2"><h3 className="text-xs font-semibold text-ink">{t('history')}</h3><Button size="xs" variant="outline" onClick={() => void loadHistory()}>{t('loadHistory')}</Button></div>{status !== 'draft' && <p className="mt-2 text-xs text-ink-dim">{t('historyRestoreHelp')}</p>}{history && <ul className="mt-2 space-y-2">{history.map((entry) => <li key={entry.version} className="flex flex-wrap items-center justify-between gap-2 rounded border border-hairline bg-surface p-2 text-xs"><span>v{entry.version} · {t(entry.status)} · {entry.author_label} · {new Date(entry.created_at).toLocaleString(locale)}</span><Button size="xs" disabled={!editable || saveState !== 'saved' || restoringVersion || fingerprint({ data, status }) !== fingerprint(baseline.current)} onClick={() => void restoreVersion(entry)}>{t('restoreVersion')}</Button></li>)}</ul>}</section>}
    </div>
    {(idlePrompt || idleChoice) && <div className="absolute inset-0 z-20 flex items-center justify-center bg-surface/95 p-5" role="dialog" aria-modal="true" aria-busy={reacquiring} aria-labelledby="idle-title" ref={idleDialogRef}><section className="w-full max-w-sm rounded-lg border border-hairline bg-surface p-4 shadow-lg"><h3 id="idle-title" className="text-base font-semibold">{idleChoice === 'busy' ? t('idleBusyTitle') : idleChoice === 'forbidden' ? t('idleForbiddenTitle') : t('idlePromptTitle')}</h3><p className="mt-2 text-sm text-ink-dim">{idleChoice === 'busy' ? t('idleBusyBody') : idleChoice === 'forbidden' ? t('idleForbiddenBody') : t('idlePromptBody')}</p>{draftVersionChanged && <><p className="mt-2 text-sm text-warning">{t('draftVersionChanged')}</p>{recoveryDraft && <details className="mt-2 text-sm"><summary className="cursor-pointer">{t('copyDraft')}</summary><pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap rounded bg-surface-2 p-2 text-xs">{JSON.stringify({ data: recoveryDraft.data, status: recoveryDraft.status }, null, 2)}</pre><Button size="xs" variant="outline" onClick={() => void navigator.clipboard.writeText(JSON.stringify({ data: recoveryDraft.data, status: recoveryDraft.status }, null, 2))}>{t('copyDraft')}</Button></details>}</>}{error !== null && <p className="mt-2 text-sm text-danger" role="alert">{apiErrorText(error.reason, locale, error.fallbackKey)}</p>}<div className="mt-4 flex flex-wrap justify-end gap-2">{idlePrompt && <Button onClick={() => void resumeAfterIdle()} disabled={reacquiring}>{reacquiring ? t('leaseAcquiring') : t('idleHere')}</Button>}{(idleChoice || idlePrompt) && <><Button variant="outline" onClick={() => void leaveIdleEditor(false)} disabled={reacquiring}>{t('backToViewing')}</Button><Button variant="outline" onClick={() => void leaveIdleEditor(true)} disabled={reacquiring}>{t('copyAndView')}</Button></>}</div></section></div>}
  </aside>;
}
