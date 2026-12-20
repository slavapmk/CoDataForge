/**
 * Create-project dialog: name, description, dataset type, optional target
 * model (vendor-grouped, filterable). Creating navigates to the project's
 * Import surface so empty projects land where data comes in.
 */
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import type { DatasetType } from '@/engine/types';
import { DEFAULT_MODEL_ID, getModel, modelsByVendor, searchModels } from '@/engine/registry';
import { apiErrorText, projectsApi } from '@/lib/api';
import { fmtCtx } from '@/lib/utils';
import { Badge, type BadgeProps } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Spinner } from '@/components/ui/Controls';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/Dialog';
import { Input, Label, Textarea } from '@/components/ui/Input';
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger } from '@/components/ui/Select';
import { usePreferredLocale, translate } from '@/lib/locale';

const TYPE_OPTIONS: { value: DatasetType; api: 'sft' | 'dpo' | 'kto' | 'rl'; label: string }[] = [
  { value: 'sft', api: 'sft', label: 'SFT' }, { value: 'preference', api: 'dpo', label: 'DPO' },
  { value: 'kto', api: 'kto', label: 'KTO' }, { value: 'rl', api: 'rl', label: 'RL' },
];
const SIZE_TONES: Record<'small' | 'medium' | 'large', BadgeProps['tone']> = { small: 'ok', medium: 'info', large: 'warn' };
const NONE = 'none';

export function NewProjectDialog({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated?: () => void;
}) {
  const locale = usePreferredLocale();
  const t = (key: Parameters<typeof translate>[1]) => translate(locale, key);
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [datasetType, setDatasetType] = useState<DatasetType>('sft');
  const [targetModelId, setTargetModelId] = useState(DEFAULT_MODEL_ID);
  const [modelQuery, setModelQuery] = useState('');
  const [creating, setCreating] = useState(false);

  // Fresh form every time the dialog opens.
  useEffect(() => {
    if (open) {
      setName('');
      setDescription('');
      setDatasetType('sft');
      setTargetModelId(DEFAULT_MODEL_ID);
      setModelQuery('');
      setCreating(false);
    }
  }, [open]);

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || creating) return;
    setCreating(true);
    try {
      const selectedType = TYPE_OPTIONS.find((option) => option.value === datasetType) ?? TYPE_OPTIONS[0];
      const project = await projectsApi.create({ name: trimmed, description, dataset_type: selectedType.api, target_model_id: targetModelId === NONE ? '' : targetModelId });
      onCreated?.();
      toast.success(`Project "${project.name}" created`);
      onOpenChange(false);
      navigate(`/p/${project.id}/import`);
    } catch (err) {
      toast.error(apiErrorText(err, locale));
      setCreating(false);
    }
  };

  const selectedModel = targetModelId === NONE ? undefined : getModel(targetModelId);
  const modelGroups = useMemo(() => {
    const matched = new Set(searchModels(modelQuery).map((model) => model.id));
    return Object.entries(modelsByVendor()).map(([vendor, models]) => ({ vendor, models: models.filter((model) => matched.has(model.id)) })).filter((group) => group.models.length > 0);
  }, [modelQuery]);

  return (
    <Dialog open={open} onOpenChange={(o) => !creating && onOpenChange(o)}>
      <DialogContent title={t('newProject')} description={t('createProject')}>
        <form onSubmit={handleCreate} className="space-y-4">
          <div>
            <Label htmlFor="np-name">{t('name')}</Label>
            <Input
              id="np-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t('projectNamePlaceholder')}
              maxLength={120}
              required
            />
          </div>

          <div>
            <Label htmlFor="np-description">{t('description')}</Label>
            <Textarea
              id="np-description"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={t('descriptionPlaceholder')}
              className="min-h-16"
            />
          </div>

          <div><Label id="np-type-label">{t('projectType')}</Label><Select value={datasetType} onValueChange={(value) => setDatasetType(value as DatasetType)}><SelectTrigger aria-labelledby="np-type-label">{TYPE_OPTIONS.find((option) => option.value === datasetType)?.label}</SelectTrigger><SelectContent>{TYPE_OPTIONS.map((option) => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}</SelectContent></Select></div>

          <div><Label id="np-model-label">{t('targetModel')}</Label><Select value={targetModelId} onValueChange={setTargetModelId} onOpenChange={(opened) => !opened && setModelQuery('')}><SelectTrigger aria-labelledby="np-model-label">{selectedModel?.name ?? t('noTargetModel')}</SelectTrigger><SelectContent><div className="sticky top-0 z-10 border-b border-hairline bg-surface-2 p-1.5"><Input value={modelQuery} onChange={(event) => setModelQuery(event.target.value)} onKeyDown={(event) => event.stopPropagation()} placeholder={t('filterModels')} aria-label={t('filterModels')} className="h-8" /></div><SelectItem value={NONE}>{t('noTargetModel')}</SelectItem>{modelGroups.map((group) => <SelectGroup key={group.vendor}><SelectLabel>{group.vendor}</SelectLabel>{group.models.map((model) => <SelectItem key={model.id} value={model.id}><span className="inline-flex items-center gap-2"><span>{model.name}</span><span className="font-mono text-[11px] text-ink-faint">{fmtCtx(model.nativeCtx)}</span><Badge tone={SIZE_TONES[model.sizeClass]}>{model.sizeClass}</Badge></span></SelectItem>)}</SelectGroup>)}</SelectContent></Select></div>

          <DialogFooter>
            <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={creating}>
              {t('cancel')}
            </Button>
            <Button type="submit" variant="solid" disabled={!name.trim() || creating}>
              {creating && <Spinner className="border-accent-ink/30 border-t-accent-ink" />}
              {t('create')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
