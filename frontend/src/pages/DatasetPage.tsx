import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { Plus, Search } from 'lucide-react';
import type { DatasetType, Message, ToolDefinition } from '@/engine/types';
import { apiErrorText, conversationsApi, type ConversationStatus, type ServerConversation, type ServerConversationSummary } from '@/lib/api';
import { ServerConversationPanel } from '@/components/dataset/ServerConversationPanel';
import { createEmptyConversationData } from '@/components/dataset/conversationData';
import { useAuthControls, useAuthUserId } from '@/components/auth/AuthGate';
import { usePreferredLocale, translate } from '@/lib/locale';
import { projectsApi } from '@/lib/api';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Spinner } from '@/components/ui/Controls';
import { EmptyState } from '@/components/ui/EmptyState';
import { DatasetLoader } from '@/lib/datasetLoader';
import { useDatasetLeaveNavigation } from '@/components/layout/datasetLeaveNavigation';
import { ConversationPresetsDialog } from '@/components/dataset/ConversationPresetsDialog';
import type { ProjectSummary } from '@/lib/api';

type ConversationData = { type: DatasetType; messages: Message[]; [key: string]: unknown };
type DatasetError = { kind: 'api'; reason: unknown } | { kind: 'key'; key: 'bulkTagsEmpty' };
export function DatasetPage() {
  const authControls = useAuthControls();
  const preferredLocale = usePreferredLocale();
  const locale = authControls?.locale ?? preferredLocale;
  const t = (key: Parameters<typeof translate>[1]) => translate(locale, key);
  const { projectId } = useParams<{ projectId: string }>();
  const leaveNavigation = useDatasetLeaveNavigation();
  const userId = useAuthUserId();
  const [params, setParams] = useSearchParams();
  const [active, setActive] = useState<ServerConversation<ConversationData> | null>(null);
  const [leaveRequest, setLeaveRequest] = useState<{ sequence: number; targetId: string | null } | null>(null);
  const leaveSequence = useRef(0);
  const pendingLeaveAction = useRef<'create' | 'trash' | null>(null);
  const pendingExternalNavigation = useRef<(() => void) | null>(null);
  const [createdLease, setCreatedLease] = useState<{ id: string; token: string } | null>(null);
  const [query, setQuery] = useState(params.get('q') ?? '');
  const [status, setStatus] = useState<ConversationStatus | ''>((params.get('status') as ConversationStatus) || '');
  const [busy, setBusy] = useState(false);
  const [showTrash, setShowTrash] = useState(false);
  const [canPermanentlyDelete, setCanPermanentlyDelete] = useState(false);
  const [canEdit, setCanEdit] = useState(false);
  const [datasetType, setDatasetType] = useState<DatasetType>('sft');
  const [project, setProject] = useState<ProjectSummary | null>(null);
  const [presetsOpen, setPresetsOpen] = useState(false);
  const [presetsMode, setPresetsMode] = useState<'create' | 'settings'>('create');
  const [error, setError] = useState<DatasetError | null>(null);
  const [selected, setSelected] = useState<Record<string, number>>({});
  const [bulkBusy, setBulkBusy] = useState(false);
  const [addTags, setAddTags] = useState('');
  const [removeTags, setRemoveTags] = useState('');
  const [split, setSplit] = useState<'train' | 'validation' | 'test'>('train');
  const [bulkResults, setBulkResults] = useState<Awaited<ReturnType<typeof conversationsApi.bulk>>['results']>([]);
  const [isMobile, setIsMobile] = useState(() => typeof window !== 'undefined' && window.matchMedia('(max-width: 767px)').matches);
  const lastActiveId = useRef<string | null>(null);

  useEffect(() => {
    const media = window.matchMedia('(max-width: 767px)');
    const update = () => setIsMobile(media.matches);
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);

  useEffect(() => {
    if (active) {
      lastActiveId.current = active.id;
      return;
    }
    const id = lastActiveId.current;
    if (!id) return;
    lastActiveId.current = null;
    window.requestAnimationFrame(() => {
      document.querySelector<HTMLButtonElement>(`[data-conversation-id="${CSS.escape(id)}"]`)?.focus();
    });
  }, [active]);

  const loaderRef = useRef<DatasetLoader<{ projectId: string; status: ConversationStatus | ''; query: string; showTrash: boolean }, ServerConversationSummary> | null>(null);
  if (!loaderRef.current) loaderRef.current = new DatasetLoader((filter, cursor) => conversationsApi.list(filter.projectId, { cursor, limit: 50, status: filter.status || undefined, q: filter.query || undefined, include_trash: filter.showTrash }));
  const loader = loaderRef.current;
  const listState = useSyncExternalStore(loader.subscribe, loader.snapshot, loader.snapshot);
  const listKey = JSON.stringify([projectId, status, query, showTrash]);
  // Hide the previous filter immediately, before the next effect starts its request.
  const currentList = listState.key === listKey ? listState : { items: [], cursor: null, loading: true, error: null, failedAppend: false };
  const { items, cursor, loading } = currentList;
  const load = useCallback((append = false) => loader.load(append), [loader]);

  useEffect(() => { if (projectId) void projectsApi.get(projectId).then((loaded) => { setProject(loaded); setCanPermanentlyDelete(loaded.my_role === 'owner' || loaded.my_role === 'co_owner'); setCanEdit(loaded.my_role !== 'reader'); setDatasetType(loaded.dataset_type === 'dpo' ? 'preference' : loaded.dataset_type ?? 'sft'); }).catch(() => { setProject(null); setCanPermanentlyDelete(false); setCanEdit(false); setDatasetType('sft'); }); }, [projectId]);

  useEffect(() => {
    if (projectId) void loader.start(listKey, { projectId, status, query, showTrash });
    return loader.invalidate;
  }, [loader, listKey, projectId, status, query, showTrash]);
  useEffect(() => {
    const id = params.get('ex');
    if (!projectId || !id) { setActive(null); return; }
    let alive = true;
    void conversationsApi.get(projectId, id).then((detail) => { if (alive) setActive(detail as ServerConversation<ConversationData>); })
      .catch((reason) => { if (alive) setError({ kind: 'api', reason }); });
    return () => { alive = false; };
  }, [projectId, params]);

  async function create(data: { messages: Message[]; tools: ToolDefinition[] }) {
    if (!projectId || busy) return;
    setBusy(true);
    try {
      const created = await conversationsApi.create(projectId, { ...createEmptyConversationData(datasetType), ...data });
      if (created.lease_token) setCreatedLease({ id: created.id, token: created.lease_token });
      setParams((previous) => { const next = new URLSearchParams(previous); next.set('ex', created.id); return next; });
      await load(false);
    } catch (reason) { setError({ kind: 'api', reason }); }
    finally { setBusy(false); }
  }

  function startCreate() { if (!project) return; setPresetsMode('create'); setPresetsOpen(true); }

  function select(id: string | null) {
    window.dispatchEvent(new CustomEvent('conversation-presence', { detail: { conversationId: id, mode: 'view' } }));
    setParams((previous) => { const next = new URLSearchParams(previous); if (id) next.set('ex', id); else next.delete('ex'); return next; }, { replace: true });
  }

  function requestSelect(id: string | null) {
    if (!active || id === active.id) return select(id);
    setLeaveRequest({ sequence: ++leaveSequence.current, targetId: id });
  }

  function finishLeave(id: string | null) {
    setLeaveRequest(null);
    select(id);
    const action = pendingLeaveAction.current;
    pendingLeaveAction.current = null;
    if (action === 'create') startCreate();
    if (action === 'trash') { setSelected({}); setBulkResults([]); setShowTrash((value) => !value); }
    const proceed = pendingExternalNavigation.current;
    pendingExternalNavigation.current = null;
    proceed?.();
  }

  function cancelPendingLeaveAction() {
    pendingLeaveAction.current = null;
    pendingExternalNavigation.current = null;
  }

  useEffect(() => {
    if (!leaveNavigation) return;
    const handler = (proceed: () => void) => {
      if (!active) { proceed(); return; }
      pendingExternalNavigation.current = proceed;
      setLeaveRequest({ sequence: ++leaveSequence.current, targetId: null });
    };
    leaveNavigation.register(handler);
    return () => leaveNavigation.register(null);
  }, [leaveNavigation, active]);

  function toggleSelected(item: ServerConversationSummary, checked: boolean) {
    setSelected((current) => {
      const next = { ...current };
      if (checked) next[item.id] = item.version;
      else delete next[item.id];
      return next;
    });
  }

  async function runBulk(operation: 'tags' | 'split' | 'trash' | 'restore') {
    if (!projectId || bulkBusy) return;
    const ids = Object.entries(selected).filter(([id]) => operation !== 'trash' || id !== active?.id);
    if (!ids.length) return;
    const toAdd = addTags.split(',').map((tag) => tag.trim()).filter(Boolean);
    const toRemove = removeTags.split(',').map((tag) => tag.trim()).filter(Boolean);
    if (operation === 'tags' && !toAdd.length && !toRemove.length) { setError({ kind: 'key', key: 'bulkTagsEmpty' }); return; }
    if (operation === 'trash') {
      const prompt = t('bulkTrashConfirm').replace('{count}', String(ids.length));
      if (!window.confirm(prompt)) return;
    }
    setBulkBusy(true); setError(null); setBulkResults([]);
    const completed: Awaited<ReturnType<typeof conversationsApi.bulk>>['results'] = [];
    try {
      for (let offset = 0; offset < ids.length; offset += 100) {
        const batch = ids.slice(offset, offset + 100);
        const result = await conversationsApi.bulk(projectId, {
          operation,
          items: batch.map(([id, expected_version]) => ({ id, expected_version })),
          ...(operation === 'tags' ? { add_tags: toAdd, remove_tags: toRemove } : {}),
          ...(operation === 'split' ? { split } : {}),
          ...(operation === 'trash' ? { confirm: true } : {}),
        });
        completed.push(...result.results);
        setBulkResults([...completed]);
      }
      const updated = new Set(completed.filter((row) => row.state === 'updated').map((row) => row.id));
      setSelected((current) => Object.fromEntries(Object.entries(current).filter(([id]) => !updated.has(id))));
      await load(false);
    } catch (reason) {
      setBulkResults([...completed]);
      const updated = new Set(completed.filter((row) => row.state === 'updated').map((row) => row.id));
      setSelected((current) => Object.fromEntries(Object.entries(current).filter(([id]) => !updated.has(id))));
      setError({ kind: 'api', reason });
      if (completed.length) await load(false);
    }
    finally { setBulkBusy(false); }
  }

  if (!projectId) return null;
  return <div className="flex min-h-0 flex-1 flex-col">
    <div inert={isMobile && Boolean(active)} aria-hidden={isMobile && Boolean(active)} className="flex flex-wrap items-center gap-2 border-b border-hairline p-3">
      <label className="relative min-w-48 flex-1"><Search className="absolute left-2 top-2.5 size-4 text-ink-faint"/><Input className="pl-8" value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t('searchConversations')} aria-label={t('searchConversations')} /></label>
      <select className="h-9 rounded border border-hairline bg-surface-2 px-2 text-sm text-ink" value={status} onChange={(event) => setStatus(event.target.value as ConversationStatus | '')} aria-label={t('allStatuses')}><option value="">{t('allStatuses')}</option>{(['draft', 'review', 'ready'] as const).map((key) => <option key={key} value={key}>{t(key)}</option>)}</select>
      {canEdit && <Button variant="outline" onClick={() => { if (active) { pendingLeaveAction.current = 'trash'; requestSelect(null); } else { setSelected({}); setBulkResults([]); setShowTrash((value) => !value); } }}>{showTrash ? t('currentConversations') : t('trash')}</Button>}
      {!showTrash && canEdit && <Button variant="solid" onClick={() => { if (active) { pendingLeaveAction.current = 'create'; requestSelect(null); } else startCreate(); }} disabled={busy}><Plus /> {t('newConversation')}</Button>}
      {!showTrash && project && (project.my_role === 'owner' || project.my_role === 'co_owner') && <Button variant="outline" onClick={() => { setPresetsMode('settings'); setPresetsOpen(true); }}>{locale === 'ru' ? 'Шаблоны и инструменты' : 'Prompts and tools'}</Button>}
    </div>
    {canEdit && <div inert={isMobile && Boolean(active)} aria-hidden={isMobile && Boolean(active)} className="flex flex-wrap items-center gap-2 border-b border-hairline bg-surface-2 px-3 py-2">
      <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={items.length > 0 && items.every((item) => selected[item.id] !== undefined)} onChange={(event) => setSelected((current) => { const next = { ...current }; for (const item of items) { if (event.target.checked) next[item.id] = item.version; else delete next[item.id]; } return next; })} aria-label={t('selectAll')} />{t('selectAll')}</label>
      {Object.keys(selected).length > 0 && <><span className="text-xs text-ink-dim">{Object.keys(selected).length} {t('selectedCount')}</span>{showTrash ? <Button size="xs" variant="outline" disabled={bulkBusy} onClick={() => void runBulk('restore')}>{t('bulkRestore')}</Button> : <><Input className="h-8 w-36" value={addTags} onChange={(event) => setAddTags(event.target.value)} placeholder={t('addTags')} aria-label={t('addTags')} /><Input className="h-8 w-36" value={removeTags} onChange={(event) => setRemoveTags(event.target.value)} placeholder={t('removeTags')} aria-label={t('removeTags')} /><Button size="xs" variant="outline" disabled={bulkBusy} onClick={() => void runBulk('tags')}>{t('applyTags')}</Button><select className="h-8 rounded border border-hairline bg-surface px-2 text-xs" value={split} onChange={(event) => setSplit(event.target.value as typeof split)} aria-label={t('bulkSplit')}><option value="train">{t('splitTrain')}</option><option value="validation">{t('splitValidation')}</option><option value="test">{t('splitTest')}</option></select><Button size="xs" variant="outline" disabled={bulkBusy} onClick={() => void runBulk('split')}>{t('applySplit')}</Button><Button size="xs" variant="danger" disabled={bulkBusy} onClick={() => void runBulk('trash')}>{t('bulkTrash')}</Button></>}<Button size="xs" variant="ghost" onClick={() => setSelected({})}>{t('clearSelection')}</Button></>}
    </div>}
    {error !== null && <p inert={isMobile && Boolean(active)} aria-hidden={isMobile && Boolean(active)} role="alert" className="m-3 rounded border border-danger/40 bg-danger/10 p-2 text-sm text-danger">{error.kind === 'api' ? apiErrorText(error.reason, locale) : t(error.key)}</p>}
    {currentList.error !== null && <div inert={isMobile && Boolean(active)} aria-hidden={isMobile && Boolean(active)} role="alert" className="m-3 rounded border border-danger/40 bg-danger/10 p-2 text-sm text-danger">{apiErrorText(currentList.error, locale)} <Button size="xs" variant="outline" onClick={() => void load(currentList.failedAppend)}>{t('retry')}</Button></div>}
    {bulkResults.length > 0 && <section inert={isMobile && Boolean(active)} aria-hidden={isMobile && Boolean(active)} className="mx-3 my-2 rounded border border-hairline bg-surface-2 p-2" aria-live="polite"><p className="text-sm font-medium">{t('bulkComplete')}: {bulkResults.filter((row) => row.state === 'updated').length} {t('bulkUpdated')}, {bulkResults.filter((row) => row.state === 'skipped').length} {t('bulkSkipped')}</p><ul className="mt-1 space-y-1 text-xs">{bulkResults.filter((row) => row.state === 'skipped').map((row) => <li key={row.id} className="flex flex-wrap gap-x-2"><span className="font-mono">{row.id.slice(0, 8)}</span><span>{t('bulkSkipped')}</span><span>{row.reason_code ? t((`bulkReason_${row.reason_code.toLowerCase()}`) as 'bulkReason_lease_busy' | 'bulkReason_version_conflict' | 'bulkReason_not_found' | 'bulkReason_project_forbidden' | 'bulkReason_in_trash' | 'bulkReason_not_in_trash') : t('requestError')}</span>{row.current_version !== null && <span>{t('bulkVersion')}: v{row.current_version}</span>}</li>)}</ul></section>}
    <div className="flex min-h-0 flex-1">
      <section inert={isMobile && Boolean(active)} aria-hidden={isMobile && Boolean(active)} className="min-h-0 flex-1 overflow-auto" aria-label={t('conversations')}>
      {loading && items.length === 0 ? <div className="grid h-48 place-items-center"><Spinner /></div> : items.length === 0 && currentList.error !== null ? null : items.length === 0 ? <EmptyState icon={Plus} title={showTrash ? t('trashEmpty') : t('noConversations')} description={showTrash ? '' : t('createConversation')} action={!showTrash && canEdit ? <Button onClick={startCreate}><Plus /> {t('newConversation')}</Button> : undefined} /> : <div role="list" className="divide-y divide-hairline">{items.map((item) => <div key={item.id} role="listitem" className="flex items-center gap-2 px-3 py-2 hover:bg-surface-2">{canEdit && <input type="checkbox" checked={selected[item.id] !== undefined} onChange={(event) => toggleSelected(item, event.target.checked)} aria-label={`${t('selectConversation')} ${item.preview ?? item.id}`} /> }<button data-conversation-id={item.id} onClick={() => !showTrash && requestSelect(item.id)} disabled={showTrash} className="flex min-w-0 flex-1 items-center gap-3 text-left"><span className="w-16 shrink-0 text-xs text-ink-dim">{t(item.status)}</span><span className="min-w-0 flex-1 truncate text-sm text-ink">{item.preview || t('untitledConversation')}</span><span className="text-xs text-ink-faint">v{item.version}</span></button>{canEdit && (showTrash ? <><Button size="xs" onClick={() => void conversationsApi.untrash(projectId, item.id).then(() => void load(false)).catch((reason) => setError({ kind: 'api', reason }))}>{locale === 'ru' ? 'Восстановить' : 'Restore'}</Button>{canPermanentlyDelete && <Button size="xs" variant="danger" onClick={() => { if (window.confirm(locale === 'ru' ? 'Удалить диалог навсегда?' : 'Permanently delete this conversation?')) void conversationsApi.permanentlyDelete(projectId, item.id).then(() => void load(false)).catch((reason) => setError({ kind: 'api', reason })); }}>{locale === 'ru' ? 'Удалить навсегда' : 'Delete permanently'}</Button>}</> : <Button size="xs" variant="ghost" disabled={item.id === active?.id} title={item.id === active?.id ? (locale === 'ru' ? 'Сначала закройте редактор' : 'Close the editor first') : undefined} onClick={() => { if (window.confirm(locale === 'ru' ? 'Переместить диалог в корзину?' : 'Move this conversation to trash?')) void conversationsApi.trash(projectId, item.id).then(() => void load(false)).catch((reason) => setError({ kind: 'api', reason })); }}>{locale === 'ru' ? 'В корзину' : 'Trash'}</Button>)}</div>)}</div>}
        {cursor && <div className="flex justify-center p-3"><Button variant="outline" disabled={loading} onClick={() => void load(true)}>{loading ? t('wait') : t('loadMore')}</Button></div>}
      </section>
      {active && <ServerConversationPanel key={active.id} projectId={projectId} userId={userId} canEdit={canEdit} conversation={active} initialLeaseToken={createdLease?.id === active.id ? createdLease.token : undefined} leaveRequest={leaveRequest} onNavigate={finishLeave} onLeaveCancelled={cancelPendingLeaveAction} onSaved={(saved) => { setActive(saved as ServerConversation<ConversationData>); void load(false); }} />}
    </div>
    {project && <ConversationPresetsDialog open={presetsOpen} onOpenChange={setPresetsOpen} project={project} canManage={project.my_role === 'owner' || project.my_role === 'co_owner'} mode={presetsMode} onCreated={(data) => void create(data)} onSaved={setProject} />}
  </div>;
}
