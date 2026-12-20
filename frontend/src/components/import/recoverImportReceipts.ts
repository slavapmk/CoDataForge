import type { ServerJob } from '@/lib/api';
import { projectReceipts, readReceipt, saveReceipt, type ImportReceipt } from './importPayload';
import { takeImportPollBudget } from './importPollBudget';

// Re-read immediately before writing: another observer or a retry may have
// completed or replaced this attempt while the request was in flight.
export function saveObservedJob(storage: Storage, receipt: ImportReceipt, job: ServerJob): boolean {
  const latest = readReceipt(storage, receipt.userId, receipt.projectId, receipt.fingerprint);
  if (!latest || latest.key !== receipt.key || latest.jobId !== receipt.jobId ||
      (latest.state !== 'queued' && latest.state !== 'running') ||
      job.id !== receipt.jobId || job.project_id !== receipt.projectId || job.kind !== 'import') return false;
  if (job.state === 'queued' || job.state === 'running') {
    if (latest.state !== job.state) saveReceipt(storage, { ...latest, state: job.state });
  } else {
    saveReceipt(storage, { ...latest, state: job.state,
      imported: typeof job.report.imported === 'number' ? job.report.imported : null,
      errorCount: typeof job.report.error_count === 'number' ? job.report.error_count : 0 });
  }
  return true;
}

// At most 60 requests per mount, one at a time. Rotate the starting point
// across mounts so an old backlog cannot permanently hide later receipts.
export function recoverImportReceipts(storage: Storage, userId: string, projectId: string,
  getJob: (id: string) => Promise<ServerJob>, onPaused: () => void) {
  const queue = projectReceipts(storage, userId, projectId)
    .filter((r) => r.state === 'queued' || r.state === 'running');
  const cursorKey = `codataforge.import-recovery.${encodeURIComponent(userId)}.${encodeURIComponent(projectId)}`;
  const cursor = Number(sessionStorage.getItem(cursorKey)) || 0;
  if (queue.length) queue.push(...queue.splice(0, cursor % queue.length));
  let active = true;
  let timer: number | undefined;
  let attempts = 0;
  let paused = false;
  const check = async () => {
    const receipt = queue.shift();
    if (!active || !receipt || !receipt.jobId) return;
    const latestBefore = readReceipt(storage, userId, projectId, receipt.fingerprint);
    const stillActive = latestBefore?.jobId === receipt.jobId && (latestBefore.state === 'queued' || latestBefore.state === 'running');
    const hasBudget = stillActive && takeImportPollBudget(userId, projectId);
    if (stillActive && !hasBudget) paused = true;
    if (hasBudget) {
      try {
        const job = await getJob(receipt.jobId);
        if (!active) return;
        if (saveObservedJob(storage, receipt, job)) {
          if (job.state === 'queued' || job.state === 'running') queue.push({ ...receipt, state: job.state });
        } else {
          const latest = readReceipt(storage, userId, projectId, receipt.fingerprint);
          if (latest?.jobId === receipt.jobId && (latest.state === 'queued' || latest.state === 'running')) paused = true;
        }
      } catch { paused = true; }
      attempts += 1;
    }
    if (!active) return;
    if (queue.length && attempts < 60 && attempts + (Number(sessionStorage.getItem(cursorKey)) || 0) < 60) timer = window.setTimeout(() => void check(), 1000);
    else {
      if (queue.length || paused) onPaused();
      if (queue.length) sessionStorage.setItem(cursorKey, String(cursor + attempts));
    }
  };
  void check();
  return () => { active = false; window.clearTimeout(timer); };
}
