import type { ServerJob } from '@/lib/api';
import { projectReceipts, readReceipt, saveReceipt, type ImportReceipt } from './importPayload';
import { takeImportPollBudget } from './importPollBudget';

const inFlight = new Set<string>();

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
  const queue: ImportReceipt[] = [];
  const queued = new Set<string>();
  const enqueueLatest = () => {
    for (const receipt of projectReceipts(storage, userId, projectId)) {
      if ((receipt.state === 'queued' || receipt.state === 'running') && receipt.jobId && !queued.has(receipt.fingerprint)) {
        queue.push(receipt); queued.add(receipt.fingerprint);
      }
    }
  };
  enqueueLatest();
  const cursorKey = `codataforge.import-recovery.${encodeURIComponent(userId)}.${encodeURIComponent(projectId)}`;
  const cursor = Number(sessionStorage.getItem(cursorKey)) || 0;
  if (queue.length) queue.push(...queue.splice(0, cursor % queue.length));
  let active = true;
  let timer: number | undefined;
  let attempts = 0;
  let paused = false;
  const check = async () => {
    if (!active) return;
    enqueueLatest();
    const receipt = queue.shift();
    if (receipt) queued.delete(receipt.fingerprint);
    if (!receipt || !receipt.jobId) return;
    const latestBefore = readReceipt(storage, userId, projectId, receipt.fingerprint);
    const stillActive = latestBefore?.jobId === receipt.jobId && (latestBefore.state === 'queued' || latestBefore.state === 'running');
    const duplicateRequest = inFlight.has(receipt.jobId);
    const hasBudget = stillActive && attempts < 60 && !duplicateRequest && takeImportPollBudget(userId, projectId);
    if (stillActive && !hasBudget && !duplicateRequest) paused = true;
    if (hasBudget && !inFlight.has(receipt.jobId)) {
      inFlight.add(receipt.jobId);
      try {
        const job = await getJob(receipt.jobId);
        if (!active) return;
        if (saveObservedJob(storage, receipt, job)) {
          if (job.state === 'queued' || job.state === 'running') {
            queue.push({ ...receipt, state: job.state }); queued.add(receipt.fingerprint);
          }
        } else {
          const latest = readReceipt(storage, userId, projectId, receipt.fingerprint);
          if (latest?.jobId === receipt.jobId && (latest.state === 'queued' || latest.state === 'running')) paused = true;
        }
      } catch { paused = true; }
      finally { inFlight.delete(receipt.jobId); }
      attempts += 1;
    }
    if (!active) return;
    enqueueLatest();
    if (queue.length && !paused && attempts < 60) timer = window.setTimeout(() => void check(), 1000);
    else if (queue.length && !paused) {
      paused = true; onPaused(); sessionStorage.setItem(cursorKey, String(cursor + attempts));
    }
    else {
      if (queue.length || paused) onPaused();
      if (queue.length) sessionStorage.setItem(cursorKey, String(cursor + attempts));
    }
  };
  void check();
  return () => { active = false; window.clearTimeout(timer); };
}
