/**
 * Shared import preview — used by the File, Paste and Hugging Face tabs.
 * Shows the detected schema, warnings, conversion errors and a sample of the
 * converted examples, then commits via withUndo + bulkAddExamples.
 */
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { ChevronDown, ChevronRight, Plus, TriangleAlert } from 'lucide-react';
import type { Example, ImportResult } from '@/engine/types';
import { ApiError, apiErrorText, jobsApi, type JobState, type ServerJob } from '@/lib/api';
import { toJsonl } from '@/engine/exporters/jsonl';
import { createReceipt, getOrCreateReceipt, importFingerprint, importRows, readReceipt, saveReceipt, type ImportReceipt } from './importPayload';
import { saveObservedJob } from './recoverImportReceipts';
import { takeImportPollBudget } from './importPollBudget';
import { cn, fmtNum } from '@/lib/utils';
import { Badge, TypeBadge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Spinner } from '@/components/ui/Controls';
import { usePreferredLocale, translate } from '@/lib/locale';
import { useAuthUserId } from '@/components/auth/AuthGate';

const SAMPLE_COUNT = 5;
const ERROR_COUNT = 5;
const PREVIEW_LEN = 110;
function clip(text: string): string {
  const oneLine = text.replace(/\s+/g, ' ').trim();
  return oneLine.length > PREVIEW_LEN ? `${oneLine.slice(0, PREVIEW_LEN)}…` : oneLine;
}

function firstUserContent(e: Example): string {
  const msg = e.messages.find((m) => m.role === 'user') ?? e.messages[0];
  return msg ? clip(msg.content) : '';
}

export function ImportPreview({
  result,
  projectId,
  onDiscard,
  className,
}: {
  result: ImportResult;
  projectId: string;
  onDiscard: () => void;
  className?: string;
}) {
  const locale = usePreferredLocale();
  const t = (key: Parameters<typeof translate>[1]) => translate(locale, key);
  const userId = useAuthUserId();
  const [adding, setAdding] = useState(false);
  const [jobState, setJobState] = useState<JobState | null>(null);
  const [jobProgress, setJobProgress] = useState(0);
  const [jobErrors, setJobErrors] = useState<string[]>([]);
  const [jobStatusText, setJobStatusText] = useState('');
  const [errorsOpen, setErrorsOpen] = useState(false);
  const [receipt, setReceipt] = useState<ImportReceipt | null>(null);
  const mounted = useRef(true);
  const waits = useRef(new Map<number, () => void>());
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      for (const [timer, resolve] of waits.current) { window.clearTimeout(timer); resolve(); }
      waits.current.clear();
    };
  }, [projectId, userId]);
  const waitForPoll = () => new Promise<void>((resolve) => {
    const timer = window.setTimeout(() => { waits.current.delete(timer); resolve(); }, 1000);
    waits.current.set(timer, resolve);
  });


  const { examples, schema, skipped, errors } = result;
  const count = examples.length;
  const [fingerprint, setFingerprint] = useState('');
  useEffect(() => {
    let active = true;
    importFingerprint(examples).then((value) => { if (active) setFingerprint(value); });
    return () => { active = false; };
  }, [examples]);

  useEffect(() => {
    if (!fingerprint) return;
    const refresh = () => {
      const saved = readReceipt(localStorage, userId, projectId, fingerprint);
      setReceipt(saved);
      if (!saved?.state) return;
      setJobState(saved.state);
      if (saved.state !== 'queued' && saved.state !== 'running' && saved.imported !== undefined) {
        const failed = saved.errorCount ?? Math.max(0, count - (saved.imported ?? 0));
        setJobStatusText(saved.imported === null ? t('serverImportReport')
          : saved.state === 'succeeded' && failed === 0 && saved.imported === count
            ? t('serverImportSucceeded').replace('{count}', fmtNum(saved.imported))
            : t('serverImportPartial').replace('{imported}', fmtNum(saved.imported)).replace('{failed}', fmtNum(failed)));
      }
    };
    refresh();
    window.addEventListener('codataforge:import-receipt', refresh);
    window.addEventListener('storage', refresh);
    return () => {
      window.removeEventListener('codataforge:import-receipt', refresh);
      window.removeEventListener('storage', refresh);
    };
  // Restore once per selected logical import.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, fingerprint, userId]);

  function showJobResult(job: ServerJob, submittedCount: number, current: ImportReceipt) {
    const importedValue = job.report.imported;
    const imported = typeof importedValue === 'number' ? importedValue : null;
    const errorCount = Math.max(typeof job.report.error_count === 'number' ? job.report.error_count : 0, imported === null ? 0 : submittedCount - imported);
    const updated = { ...current, jobId: job.id, state: job.state, imported, errorCount };
    saveReceipt(localStorage, updated);
    setReceipt(updated);
    setJobState(job.state);
    if (job.state === 'failed' || job.state === 'cancelled') {
      const message = job.error_code ?? t('serverImportFailed');
      setJobErrors([message]);
      setJobStatusText(`${t('serverImportFailed')} ${message} ${imported === null ? t('serverImportReport') : t('serverImportPartial').replace('{imported}', fmtNum(imported)).replace('{failed}', fmtNum(Math.max(errorCount, submittedCount - imported)))}`);
      toast.error(`${t('serverImportFailed')} ${job.error_code ?? ''}`);
      return;
    }
    const reportErrors = Array.isArray(job.report.errors) ? job.report.errors : [];
    if (reportErrors.length) setJobErrors(reportErrors.map((item) => {
      if (typeof item === 'string') return item;
      if (item && typeof item === 'object') { const error = item as { row?: unknown; message?: unknown }; return t('serverImportRowError').replace('{row}', String(error.row ?? '?')).replace('{message}', String(error.message ?? 'Invalid record')); }
      return String(item);
    }));
    if (errorCount > 0 || imported === null || imported !== submittedCount) {
      const failed = Math.max(errorCount, imported === null ? 0 : submittedCount - imported);
      const summary = imported === null ? t('serverImportReport') : t('serverImportPartial').replace('{imported}', fmtNum(imported)).replace('{failed}', fmtNum(failed));
      setJobStatusText(summary);
      if (!reportErrors.length && imported === null) setJobErrors([summary]);
      toast.warning(summary);
      return;
    }
    setJobStatusText(t('serverImportSucceeded').replace('{count}', fmtNum(imported)));
    setJobErrors([]);
    toast.success(t('serverImportSucceeded').replace('{count}', fmtNum(imported)));
  }

  async function handleAdd(newAttempt: boolean) {
    if (adding || count === 0 || !userId) return;
    setAdding(true);
    setJobState('queued');
    setJobErrors([]);
    setJobStatusText(newAttempt ? '' : t('serverImportQueued'));
    try {
      const rows = importRows(examples);
      if (!fingerprint) throw new Error('Could not prepare import receipt');
      const current = newAttempt || !receipt ? createReceipt(userId, projectId, fingerprint) : getOrCreateReceipt(localStorage, userId, projectId, fingerprint);
      saveReceipt(localStorage, current);
      setReceipt(current);
      if (current.jobId && !newAttempt) {
        setJobState(current.state ?? 'queued');
        if (current.state === 'queued' || current.state === 'running') {
          setJobStatusText('');
          window.dispatchEvent(new Event('codataforge:retry-import-recovery'));
        }
        setAdding(false);
        return;
      }
      const upload = await jobsApi.upload(projectId, new File([toJsonl(rows)], 'import.jsonl', { type: 'application/x-ndjson' }));
      if (!mounted.current) return;
      const beforeCreate = readReceipt(localStorage, userId, projectId, fingerprint);
      if (beforeCreate?.key !== current.key) return;
      let job = await jobsApi.create(projectId, {
        kind: 'import', options: {}, upload_id: upload.id, idempotency_key: current.key,
      });
      if (!mounted.current) return;
      const latestAttempt = readReceipt(localStorage, userId, projectId, fingerprint);
      if (latestAttempt?.key !== current.key || job.project_id !== projectId || job.kind !== 'import') {
        setAdding(false);
        return;
      }
      const withJob = { ...latestAttempt, jobId: job.id, state: job.state as ImportReceipt['state'] };
      saveReceipt(localStorage, withJob);
      setReceipt(withJob);
      setJobState(job.state);
      setJobProgress(job.progress);
      let polls = 0;
      while ((job.state === 'queued' || job.state === 'running') && polls++ < 60 && mounted.current && takeImportPollBudget(userId, projectId)) {
        await waitForPoll();
        if (!mounted.current) return;
        job = await jobsApi.get(job.id);
        if (!mounted.current) return;
        if (!saveObservedJob(localStorage, withJob, job)) { setAdding(false); return; }
        setJobState(job.state);
        setJobProgress(job.progress);
      }
      if (!mounted.current) return;
      if (job.state === 'queued' || job.state === 'running') setJobStatusText(t('serverImportRecoveryPaused'));
      else {
        const latest = readReceipt(localStorage, userId, projectId, fingerprint);
        if (latest?.jobId === job.id && latest.key === withJob.key) showJobResult(job, count, latest);
      }
      setAdding(false);
    } catch (err) {
      setJobState('failed');
      toast.error(`${t('serverImportFailed')} ${err instanceof ApiError ? apiErrorText(err, locale) : err instanceof Error ? err.message : String(err)}`);
      setJobErrors([err instanceof Error ? err.message : String(err)]);
      setJobStatusText(`${t('serverImportFailed')} ${err instanceof Error ? err.message : String(err)}`);
      setAdding(false);
    }
  }

  return (
    <section className={cn('panel animate-rise', className)} aria-label={translate(locale, 'importPreview')}>
      <div className="panel-header">
        <div className="flex items-center gap-2">
          <h3 className="tech-label">{translate(locale, 'importPreview')}</h3>
          <Badge tone="accent">{schema.format}</Badge>
        </div>
        <span className="font-mono text-xs tabular-nums text-ink-dim">
          {Math.round(schema.confidence * 100)}% confidence
        </span>
      </div>

      <div className="flex flex-col gap-3 p-3">
        <p className="font-mono text-[13px] tabular-nums text-ink">
          {fmtNum(count)} examples
          <span className="text-ink-faint"> · {fmtNum(skipped)} skipped</span>
        </p>

        {schema.warnings.length > 0 && (
          <ul className="flex flex-col gap-1">
            {schema.warnings.map((w) => (
              <li key={w} className="flex items-start gap-1.5 text-[13px] text-warn">
                <TriangleAlert className="mt-px size-4 shrink-0" aria-hidden />
                <span>{w}</span>
              </li>
            ))}
          </ul>
        )}

        {errors.length > 0 && (
          <div>
            <button
              type="button"
              onClick={() => setErrorsOpen((v) => !v)}
              aria-expanded={errorsOpen}
              className="flex items-center gap-1 text-[13px] text-danger hover:underline"
            >
              {errorsOpen ? (
                <ChevronDown className="size-4" aria-hidden />
              ) : (
                <ChevronRight className="size-4" aria-hidden />
              )}
              <span className="font-mono tabular-nums">{fmtNum(errors.length)}</span> errors
            </button>
            {errorsOpen && (
              <ul className="mt-1.5 flex flex-col gap-1 border-l border-danger/30 pl-3">
                {errors.slice(0, ERROR_COUNT).map((e, i) => (
                  <li key={i} className="font-mono text-xs leading-relaxed text-ink-dim">
                    {clip(e)}
                  </li>
                ))}
                {errors.length > ERROR_COUNT && (
                  <li className="font-mono text-xs tabular-nums text-ink-faint">
                    +{fmtNum(errors.length - ERROR_COUNT)} more not shown
                  </li>
                )}
              </ul>
            )}
          </div>
        )}

        {jobState && (
          <p className="font-mono text-xs text-ink-dim" role="status">
            {jobStatusText || (jobState === 'queued' ? t('serverImportQueued') : jobState === 'running' ? t('serverImportRunning').replace('{progress}', String(jobProgress)) : jobState === 'succeeded' ? t('serverImportComplete') : t('serverImportFailed'))}
            {jobState === 'running' && <progress className="ml-2 h-2 align-middle" max={100} value={jobProgress} aria-label={t('serverImportRunning').replace('{progress}', String(jobProgress))} />}
          </p>
        )}
        {jobErrors.length > 0 && (
          <div className="rounded border border-warning/40 bg-warning/10 p-2 text-xs" role="status">
            <p className="font-semibold">{t('serverImportReport')}</p>
            <ul className="mt-1 list-disc space-y-1 pl-4">{jobErrors.slice(0, 10).map((message, index) => <li key={index}>{message}</li>)}</ul>
            {jobErrors.length > 10 && <p className="mt-1">{t('serverImportMoreErrors').replace('{count}', fmtNum(jobErrors.length - 10))}</p>}
          </div>
        )}

        {count > 0 ? (
          <div className="overflow-hidden rounded-(--radius-control) border border-hairline">
            <table className="w-full">
              <thead>
                <tr className="border-b border-hairline bg-surface-2">
                  <th className="tech-label px-2 py-1.5 text-left font-medium">{translate(locale, 'typeColumn')}</th>
                  <th className="tech-label w-full px-2 py-1.5 text-left font-medium">
                    {translate(locale, 'firstUserTurn')}
                  </th>
                  <th className="tech-label px-2 py-1.5 text-right font-medium">{translate(locale, 'turnsColumn')}</th>
                </tr>
              </thead>
              <tbody>
                {examples.slice(0, SAMPLE_COUNT).map((e) => (
                  <tr key={e.id} className="border-b border-hairline/60 last:border-b-0">
                    <td className="px-2 py-1.5 align-top">
                      <TypeBadge type={e.type} />
                    </td>
                    <td className="max-w-0 truncate px-2 py-1.5 text-[13px] text-ink">
                      {firstUserContent(e) || (
                        <span className="italic text-ink-faint">{translate(locale, 'noUserTurn')}</span>
                      )}
                    </td>
                    <td className="px-2 py-1.5 text-right font-mono text-[13px] tabular-nums text-ink-dim">
                      {e.messages.length}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="flex items-start gap-1.5 text-[13px] text-warn">
            <TriangleAlert className="mt-px size-4 shrink-0" aria-hidden />
            {translate(locale, 'nothingConverted')}
          </p>
        )}

        <div className="flex items-center gap-2">
          <Button variant="solid" size="sm" onClick={() => void handleAdd(false)} disabled={adding || count === 0 || !userId}>
            {adding ? <Spinner className="border-accent-ink/30 border-t-accent-ink" /> : <Plus />}
            {receipt ? (locale === 'ru' ? 'Продолжить попытку' : 'Resume same attempt') : `${translate(locale, 'addExamples')} ${fmtNum(count)}`}
          </Button>
          {receipt?.state && receipt.state !== 'queued' && receipt.state !== 'running' && <Button variant="outline" size="sm" onClick={() => void handleAdd(true)} disabled={adding || count === 0 || !userId}>{locale === 'ru' ? 'Новая попытка' : 'Start new attempt'}</Button>}
          <Button variant="ghost" size="sm" onClick={onDiscard} disabled={adding}>
            {translate(locale, 'discard')}
          </Button>
        </div>
      </div>
    </section>
  );
}
