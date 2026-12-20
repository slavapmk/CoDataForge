/**
 * Settings — local storage panel: IndexedDB usage gauge, persistent-storage
 * status (with a request action when the grant is missing) and a control to
 * clear the resumable AI response cache.
 */
import { useCallback, useEffect, useState } from 'react';
import { Eraser, ShieldCheck, TriangleAlert } from 'lucide-react';
import { toast } from 'sonner';
import {
  db,
  estimateStorage,
  requestPersistentStorage,
  type StorageEstimate,
} from '@/lib/db';
import { fmtBytes, fmtNum } from '@/lib/utils';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Progress } from '@/components/ui/Controls';
import { usePreferredLocale, translate } from '@/lib/locale';

async function readPersisted(): Promise<boolean> {
  try {
    if (navigator.storage?.persisted) return await navigator.storage.persisted();
  } catch {
    /* unsupported — treat as not persisted */
  }
  return false;
}

export function StorageSection() {
  const locale = usePreferredLocale();
  const t = (key: Parameters<typeof translate>[1]) => translate(locale, key);
  const [estimate, setEstimate] = useState<StorageEstimate | null>(null);
  const [persisted, setPersisted] = useState<boolean | null>(null);
  const [requesting, setRequesting] = useState(false);
  const [clearing, setClearing] = useState(false);

  const refresh = useCallback(async () => {
    const [est, persistent] = await Promise.all([estimateStorage(), readPersisted()]);
    setEstimate(est);
    setPersisted(persistent);
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function handleRequestPersistence(): Promise<void> {
    setRequesting(true);
    try {
      const granted = await requestPersistentStorage();
      if (granted) toast.success(t('storageGranted'));
      else toast.warning(t('storageDenied'));
      await refresh();
    } finally {
      setRequesting(false);
    }
  }

  async function handleClearCache(): Promise<void> {
    setClearing(true);
    try {
      const count = await db.cache.count();
      await db.cache.clear();
      toast.success(`${t('cacheCleared')}: ${fmtNum(count)}`);
      await refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('requestError'));
    } finally {
      setClearing(false);
    }
  }

  return (
    <div className="panel divide-y divide-hairline">
      <div className="px-3 py-2.5">
        <div className="flex items-baseline justify-between gap-3">
          <span className="text-sm text-ink">{t('localStorageUsage')}</span>
          {estimate ? (
            <span className="font-mono text-[13px] tabular-nums text-ink">
              {fmtBytes(estimate.usage)}{' '}
              <span className="text-ink-faint">{t('of')} {fmtBytes(estimate.quota)}</span>
            </span>
          ) : (
            <span className="text-[13px] text-ink-faint">{t('notAvailable')}</span>
          )}
        </div>
        <Progress
          value={estimate && estimate.quota > 0 ? estimate.usage / estimate.quota : 0}
          heat={false}
          className="mt-2"
        />
      </div>

      <div className="flex flex-col items-stretch gap-3 px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0 flex-1">
          <div className="text-sm text-ink">{t('persistence')}</div>
          <p className="text-[13px] text-ink-dim">
            {t('persistenceHelp')}
          </p>
        </div>
        {persisted === null ? (
          <span className="shrink-0 text-[13px] text-ink-faint">{t('checking')}</span>
        ) : persisted ? (
          <Badge tone="ok" className="shrink-0">
            <ShieldCheck className="size-3 shrink-0" />
            {t('persistent')}
          </Badge>
        ) : (
          <div className="flex min-w-0 flex-col items-stretch gap-2 sm:flex-row sm:items-center">
            <Badge tone="warn" className="max-w-full whitespace-normal">
              <TriangleAlert className="size-3 shrink-0" />
              {t('evictable')}
            </Badge>
            <Button className="whitespace-normal" onClick={() => void handleRequestPersistence()} disabled={requesting}>
              {t('requestPersistence')}
            </Button>
          </div>
        )}
      </div>

      <div className="flex items-center justify-between gap-3 px-3 py-2.5">
        <div className="min-w-0">
          <div className="text-sm text-ink">{t('cacheTitle')}</div>
          <p className="text-[13px] text-ink-dim">
            {t('cacheHelp')}
          </p>
        </div>
        <Button
          variant="ghost"
          className="shrink-0"
          onClick={() => void handleClearCache()}
          disabled={clearing}
        >
          <Eraser /> {t('clearCache')}
        </Button>
      </div>
    </div>
  );
}
