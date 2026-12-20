import { useEffect, useState } from 'react';
import { apiErrorText, jobsApi, projectsApi, type ServerJob } from '@/lib/api';
import { preferredLocale, translate, translateApiError, translateExportWarning } from '@/lib/locale';
import { Button } from '@/components/ui/Button';
import { getModel } from '@/engine/registry';
import { resolveReasoningStyle } from '@/engine/exporters/jsonl';

type Props = { projectId: string; userId: string | null };
type ExportFormat = 'json' | 'jsonl' | 'axolotl' | 'trl' | 'llama-factory' | 'ms-swift' | 'unsloth' | 'openai-ft' | 'alpaca' | 'sharegpt';
type ExportType = 'sft' | 'dpo' | 'kto' | 'rl';
type JobDownloadOptions = { format: ExportFormat; splitFiles: boolean };
type ExportError = { kind: 'api'; reason: unknown } | { kind: 'key'; key: 'exportSelectStatus' | 'exportUnsupportedCombo' };

function warningText(warning: unknown, locale: ReturnType<typeof preferredLocale>): string | null {
  if (typeof warning === 'string') return warning;
  if (!warning || typeof warning !== 'object') return null;
  const item = warning as { code?: unknown; detail?: unknown };
  const code = typeof item.code === 'string' ? item.code : '';
  const detail = typeof item.detail === 'string' ? item.detail : undefined;
  if (!code && !detail) return null;
  const label = code ? translateExportWarning(locale, code, detail) : detail ?? '';
  return label;
}

const FORMAT_SUPPORT: Record<ExportFormat, ExportType[]> = {
  json: ['sft', 'dpo', 'kto', 'rl'],
  jsonl: ['sft', 'dpo', 'kto', 'rl'],
  axolotl: ['sft', 'dpo', 'kto', 'rl'],
  trl: ['sft', 'dpo', 'kto', 'rl'],
  'llama-factory': ['sft', 'dpo', 'kto'],
  'ms-swift': ['sft', 'dpo', 'kto', 'rl'],
  unsloth: ['sft', 'dpo', 'kto', 'rl'],
  'openai-ft': ['sft', 'dpo'],
  alpaca: ['sft', 'dpo'],
  sharegpt: ['sft'],
};

const FORMAT_LABELS: Record<ExportFormat, string> = {
  json: 'JSON', jsonl: 'JSONL', axolotl: 'Axolotl', trl: 'TRL',
  'llama-factory': 'LLaMA-Factory', 'ms-swift': 'MS-SWIFT', unsloth: 'Unsloth',
  'openai-ft': 'OpenAI fine-tuning', alpaca: 'Alpaca', sharegpt: 'ShareGPT',
};

const TYPE_KEYS: Record<ExportType, 'exportSft' | 'exportDpo' | 'exportKto' | 'exportRl'> = {
  sft: 'exportSft', dpo: 'exportDpo', kto: 'exportKto', rl: 'exportRl',
};

export function ServerExportJobs({ projectId, userId }: Props) {
  const locale = preferredLocale();
  const t = (key: Parameters<typeof translate>[1]) => translate(locale, key);
  const storageKey = userId ? `codataforge.jobs:${userId}:${projectId}` : null;
  const formatStorageKey = userId ? `${storageKey}:formats` : null;
  const guestStorageKey = `codataforge.jobs.guest:${projectId}`;
  const guestFormatStorageKey = `${guestStorageKey}:formats`;
  const [jobs, setJobs] = useState<ServerJob[]>([]);
  const [jobDownloadOptions, setJobDownloadOptions] = useState<Record<string, JobDownloadOptions>>({});
  const [format, setFormat] = useState<ExportFormat>('jsonl');
  const [datasetType, setDatasetType] = useState<ExportType>('sft');
  const [includeDraft, setIncludeDraft] = useState(false);
  const [includeReview, setIncludeReview] = useState(false);
  const [includeReady, setIncludeReady] = useState(true);
  const [splitFiles, setSplitFiles] = useState(false);
  const [includeReasoning, setIncludeReasoning] = useState(true);
  const [stripPriorThinking, setStripPriorThinking] = useState(false);
  const [includeSystem, setIncludeSystem] = useState(true);
  const [targetModelId, setTargetModelId] = useState('');
  const [error, setError] = useState<ExportError | null>(null);

  useEffect(() => {
    let active = true;
    try {
      const idsStore = storageKey ? localStorage : sessionStorage;
      const idsKey = storageKey ?? guestStorageKey;
      const formatsKey = formatStorageKey ?? guestFormatStorageKey;
      const ids: string[] = JSON.parse(idsStore.getItem(idsKey) ?? '[]');
      const savedOptions: Record<string, JobDownloadOptions | ExportFormat> = JSON.parse(idsStore.getItem(formatsKey) ?? '{}');
      const normalizedOptions: Record<string, JobDownloadOptions> = {};
      Object.entries(savedOptions).forEach(([id, value]) => { normalizedOptions[id] = typeof value === 'string' ? { format: value as ExportFormat, splitFiles: false } : value; });
      setJobDownloadOptions(normalizedOptions);
      void Promise.all(ids.map((id) => jobsApi.get(id).catch(() => null))).then((items) => {
        if (active) setJobs(items.filter((item): item is ServerJob => item !== null));
      });
    } catch { setJobs([]); setJobDownloadOptions({}); }
    void projectsApi.get(projectId).then((project) => {
      if (!active) return;
      setDatasetType(project.dataset_type);
      setTargetModelId(project.target_model_id ?? '');
    }).catch(() => undefined);
    return () => { active = false; };
  }, [storageKey, formatStorageKey, guestStorageKey, guestFormatStorageKey, projectId]);

  useEffect(() => {
    const activeJobs = jobs.filter((job) => job.state === 'queued' || job.state === 'running');
    if (!activeJobs.length) return;
    const timer = window.setInterval(() => {
      void Promise.all(activeJobs.map((job) => jobsApi.get(job.id).catch(() => job))).then((updates) => {
        setJobs((current) => current.map((job) => updates.find((update) => update.id === job.id) ?? job));
      });
    }, 2000);
    return () => window.clearInterval(timer);
  }, [jobs]);

  async function start() {
    const statuses = [includeDraft && 'draft', includeReview && 'review', includeReady && 'ready'].filter(Boolean) as string[];
    if (!statuses.length) { setError({ kind: 'key', key: 'exportSelectStatus' }); return; }
    if (!FORMAT_SUPPORT[format].includes(datasetType)) { setError({ kind: 'key', key: 'exportUnsupportedCombo' }); return; }
    setError(null);
    try {
      const key = crypto.randomUUID();
      const model = getModel(targetModelId.trim());
      const reasoningStyle = resolveReasoningStyle(model);
      const options = {
        format,
        dataset_type: datasetType,
        statuses,
        split_files: splitFiles,
        include_reasoning: includeReasoning,
        strip_prior_thinking: stripPriorThinking,
        include_system: includeSystem,
        ...(targetModelId.trim() ? { target_model_id: model?.id ?? targetModelId.trim() } : {}),
        target_model_hf_id: model?.hfId,
        template_family: model?.templateFamily,
        max_length: model?.recommendedSeqLen ?? 4096,
        reasoning_style: reasoningStyle.kind === 'thinking-field' ? 'harmony' : 'inline',
        ...(reasoningStyle.kind === 'inline' ? { think_delimiters: [reasoningStyle.open, reasoningStyle.close] } : {}),
      };
      const job = await jobsApi.create(projectId, { kind: 'export', options, idempotency_key: key });
      setJobs((current) => [job, ...current.filter((item) => item.id !== job.id)]);
      const idsStore = storageKey ? localStorage : sessionStorage;
      const idsKey = storageKey ?? guestStorageKey;
      const formatsKey = formatStorageKey ?? guestFormatStorageKey;
      const ids: string[] = JSON.parse(idsStore.getItem(idsKey) ?? '[]');
      idsStore.setItem(idsKey, JSON.stringify([job.id, ...ids.filter((id) => id !== job.id)].slice(0, 25)));
      const updatedOptions = { ...jobDownloadOptions, [job.id]: { format, splitFiles } };
      setJobDownloadOptions(updatedOptions);
      idsStore.setItem(formatsKey, JSON.stringify(updatedOptions));
    } catch (reason) {
      setError({ kind: 'api', reason });
    }
  }

  async function cancel(id: string) {
    try { const updated = await jobsApi.cancel(id); setJobs((current) => current.map((job) => job.id === id ? updated : job)); }
    catch (reason) { setError({ kind: 'api', reason }); }
  }

  async function download(id: string, kind: 'artifact' | 'report') {
    try {
      const blob = kind === 'artifact' ? await jobsApi.artifact(id) : await jobsApi.report(id);
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      const options = jobDownloadOptions[id] ?? { format: 'jsonl' as const, splitFiles: false };
      const extension = kind === 'report' ? 'json' : !options.splitFiles && (options.format === 'json' || options.format === 'jsonl') ? options.format : 'zip';
      anchor.href = url;
      anchor.download = `${kind === 'artifact' ? 'export' : 'report'}-${id}.${extension}`;
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (reason) { setError({ kind: 'api', reason }); }
  }

  const lossKey = format === 'alpaca' ? 'exportLossAlpaca' : format === 'sharegpt' ? 'exportLossSharegpt' : format === 'openai-ft' ? 'exportLossOpenai' : null;
  const formats = Object.keys(FORMAT_SUPPORT) as ExportFormat[];
  const types = FORMAT_SUPPORT[format];

  return <section className="rounded border border-hairline bg-surface-2 p-4" aria-labelledby="server-export-heading">
    <h2 id="server-export-heading" className="text-sm font-semibold text-ink">{t('serverExport')}</h2><p className="mt-1 text-xs text-ink-dim">{t('serverExportDescription')}</p>
    <div className="mt-3 grid gap-3 sm:grid-cols-2">
      <label className="text-xs">{t('format')}<select className="mt-1 h-9 w-full rounded border border-hairline bg-surface px-2" value={format} onChange={(event) => {
        const next = event.target.value as ExportFormat;
        setFormat(next);
        if (!FORMAT_SUPPORT[next].includes(datasetType)) setDatasetType(FORMAT_SUPPORT[next][0]);
      }}>{formats.map((id) => <option key={id} value={id}>{FORMAT_LABELS[id]}</option>)}</select></label>
      <label className="text-xs">{t('exportType')}<select className="mt-1 h-9 w-full rounded border border-hairline bg-surface px-2" value={datasetType} onChange={(event) => setDatasetType(event.target.value as ExportType)}>{types.map((value) => <option key={value} value={value}>{t(TYPE_KEYS[value])}</option>)}</select></label>
      <label className="text-xs">{t('targetModelId')}<input className="mt-1 h-9 w-full rounded border border-hairline bg-surface px-2" value={targetModelId} onChange={(event) => setTargetModelId(event.target.value)} /></label>
    </div>
    {lossKey && <p className="mt-3 rounded border border-warning/40 bg-warning/10 p-2 text-xs text-ink" role="note">{t(lossKey)}</p>}
    <fieldset className="mt-4"><legend className="mb-1 text-xs font-semibold text-ink-dim">{t('statuses')}</legend><p className="mb-2 text-xs text-ink-faint">{t('serverExportStatusHelp')}</p><div className="grid grid-cols-1 gap-2 sm:grid-cols-3">{([[includeReady, setIncludeReady, 'includeReady'], [includeDraft, setIncludeDraft, 'includeDraft'], [includeReview, setIncludeReview, 'includeReview']] as const).map(([checked, setChecked, key]) => <label key={key} className="flex min-h-11 cursor-pointer items-center gap-3 rounded border border-hairline bg-surface px-3 py-2 text-sm text-ink hover:border-hairline-strong"><input className="size-4 shrink-0 accent-accent" type="checkbox" checked={checked} onChange={(event) => setChecked(event.target.checked)} />{t(key)}</label>)}</div></fieldset>
    <fieldset className="mt-3"><legend className="mb-1 text-xs font-semibold text-ink-dim">{t('exportOptions')}</legend><div className="flex flex-wrap gap-x-4 gap-y-2">{([[splitFiles, setSplitFiles, 'splitFiles'], [includeReasoning, setIncludeReasoning, 'includeReasoning'], [stripPriorThinking, setStripPriorThinking, 'stripPriorThinking'], [includeSystem, setIncludeSystem, 'includeSystem']] as const).map(([checked, setChecked, key]) => <label key={key} className="flex items-center gap-1 text-xs"><input type="checkbox" checked={checked} onChange={(event) => setChecked(event.target.checked)} />{t(key)}</label>)}</div></fieldset>
    <div className="mt-4 sm:flex sm:justify-end"><Button className="min-h-11 w-full sm:w-auto" size="sm" variant="solid" onClick={() => void start()}>{t('startExport')}</Button></div>
    {error !== null && <p className="mt-2 text-sm text-danger" role="alert">{error.kind === 'api' ? apiErrorText(error.reason, locale) : t(error.key)}</p>}
    {jobs.length > 0 && <ul className="mt-3 space-y-2" aria-live="polite" aria-relevant="additions text">{jobs.map((job) => {
      const warnings = Array.isArray(job.report.warnings) ? job.report.warnings.map((warning) => warningText(warning, locale)).filter((warning): warning is string => warning !== null) : [];
      return <li key={job.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded border border-hairline bg-surface p-3 text-xs"><span role="status" className="min-w-24 font-medium">{t(job.state === 'queued' ? 'jobQueued' : job.state === 'running' ? 'jobRunning' : job.state === 'succeeded' ? 'jobSucceeded' : job.state === 'failed' ? 'jobFailed' : 'jobCancelled')}</span><span>{FORMAT_LABELS[jobDownloadOptions[job.id]?.format ?? 'jsonl']}</span>{(job.state === 'queued' || job.state === 'running') && <progress max={100} value={job.progress} aria-label={t('exportJobProgress').replace('{progress}', String(job.progress))} className="h-2 min-w-24 flex-1" />}{job.error_code && <span className="text-danger">{translateApiError(locale, job.error_code, t('jobFailed'))}</span>}{job.state === 'succeeded' && <Button className="min-h-11 flex-1 sm:flex-none" size="xs" variant="ghost" onClick={() => void download(job.id, 'artifact')}>{t('downloadArtifact')}</Button>}{(job.state === 'failed' || Number(job.report.error_count ?? 0) > 0) && <Button className="min-h-11 flex-1 sm:flex-none" size="xs" variant="ghost" onClick={() => void download(job.id, 'report')}>{t('downloadReport')}</Button>}{userId && (job.state === 'queued' || job.state === 'running') && <Button className="min-h-11 flex-1 sm:flex-none" size="xs" variant="ghost" onClick={() => void cancel(job.id)}>{t('cancelJob')}</Button>}{warnings.length > 0 && <div className="basis-full rounded bg-warning/10 p-2" role="note"><p className="font-semibold">{t('exportWarnings')}</p><ul className="mt-1 list-disc space-y-1 pl-4">{warnings.map((warning, index) => <li key={`${job.id}-warning-${index}`}>{warning}</li>)}</ul><p className="mt-1 text-ink-dim">{t('lossesFileIncluded')}</p></div>}</li>;
    })}</ul>}
  </section>;
}
