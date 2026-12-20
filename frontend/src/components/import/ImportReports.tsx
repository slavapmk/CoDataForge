import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { ApiError, apiErrorText, jobsApi } from '@/lib/api';
import { usePreferredLocale, translate } from '@/lib/locale';
import { fmtNum } from '@/lib/utils';
import { projectReceipts, type ImportReceipt } from './importPayload';
import { recoverImportReceipts } from './recoverImportReceipts';
import { clearImportPollBudget } from './importPollBudget';

export function ImportReports({ userId, projectId }: { userId: string | null; projectId: string }) {
  const locale = usePreferredLocale();
  const t = (key: Parameters<typeof translate>[1]) => translate(locale, key);
  const [receipts, setReceipts] = useState<ImportReceipt[]>([]);
  const [downloading, setDownloading] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [paused, setPaused] = useState(false);
  const [recoveryAttempt, setRecoveryAttempt] = useState(0);

  useEffect(() => {
    const refresh = () => setReceipts(projectReceipts(localStorage, userId, projectId));
    refresh();
    window.addEventListener('codataforge:import-receipt', refresh);
    window.addEventListener('storage', refresh);
    return () => {
      window.removeEventListener('codataforge:import-receipt', refresh);
      window.removeEventListener('storage', refresh);
    };
  }, [userId, projectId]);

  useEffect(() => {
    if (!userId) return;
    let stop = recoverImportReceipts(localStorage, userId, projectId, jobsApi.get, () => {
      setPaused(true);
    });
    const retry = () => {
      stop();
      setPaused(false);
      clearImportPollBudget(userId, projectId);
      stop = recoverImportReceipts(localStorage, userId, projectId, jobsApi.get, () => {
        setPaused(true);
      });
    };
    window.addEventListener('codataforge:retry-import-recovery', retry);
    return () => { window.removeEventListener('codataforge:retry-import-recovery', retry); stop(); clearImportPollBudget(userId, projectId); };
  }, [userId, projectId, recoveryAttempt]);

  async function download(id: string) {
    setError(null);
    setDownloading(id);
    try {
      const blob = await jobsApi.report(id);
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `report-${id}.json`;
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (reason) {
      setError(reason instanceof ApiError && reason.code === 'JOB_NOT_FOUND' ? t('serverImportReportUnavailable') : apiErrorText(reason, locale));
    } finally {
      setDownloading(null);
    }
  }

  if (!receipts.length) return null;
  return <section className="mt-4 rounded border border-hairline bg-surface-2 p-3" aria-label={t('serverImportReport')}>
    <h2 className="text-sm font-semibold">{t('serverImportReport')}</h2>
    <ul className="mt-2 space-y-2">{receipts.map((receipt) => {
      const summary = receipt.state === 'queued' ? t('serverImportQueued') : receipt.state === 'running' ? t('jobRunning') : receipt.imported == null ? t('serverImportReport')
        : t('serverImportPartial').replace('{imported}', fmtNum(receipt.imported)).replace('{failed}', fmtNum(receipt.errorCount ?? 0));
      return <li key={receipt.jobId} className="flex flex-wrap items-center gap-2 text-xs">
        <span className="font-mono">{receipt.jobId}</span>
        <span>{receipt.state === 'failed' || receipt.state === 'cancelled' ? `${t('serverImportFailed')} ${summary}` : summary}</span>
        {receipt.state !== 'queued' && receipt.state !== 'running' && <Button size="sm" variant="outline" aria-label={`${t('downloadReport')} ${receipt.jobId}`} disabled={downloading !== null} onClick={() => void download(receipt.jobId!)}>{downloading === receipt.jobId ? t('wait') : t('downloadReport')}</Button>}
      </li>;
    })}</ul>
    {paused && <div className="mt-2 flex flex-wrap items-center gap-2 text-sm text-ink-dim"><p role="status">{t('serverImportRecoveryPaused')}</p><Button size="sm" variant="outline" onClick={() => { clearImportPollBudget(userId!, projectId); setPaused(false); setRecoveryAttempt((n) => n + 1); }}>{t('retry')}</Button></div>}
    {error && <p className="mt-2 text-sm text-danger" role="alert">{error}</p>}
  </section>;
}
