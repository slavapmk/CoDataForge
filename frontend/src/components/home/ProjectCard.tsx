/**
 * Project tile on the home launcher. The whole card links to the project's
 * data grid; the kebab menu carries Rename and Move to trash.
 */
import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { EllipsisVertical, Pencil, Trash2, TriangleAlert } from 'lucide-react';
import { toast } from 'sonner';
import { apiErrorText, type ProjectSummary, projectsApi } from '@/lib/api';
import { fmtNum, fmtRelativeTime } from '@/lib/utils';
import { Button } from '@/components/ui/Button';
import { Spinner } from '@/components/ui/Controls';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/Dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/DropdownMenu';
import { Input, Label } from '@/components/ui/Input';
import { usePreferredLocale, translate } from '@/lib/locale';

export function ProjectCard({
  project,
  exampleCount,
  onChanged,
}: {
  project: ProjectSummary;
  exampleCount: number | undefined;
  onChanged?: () => void;
}) {
  const locale = usePreferredLocale();
  const t = (key: Parameters<typeof translate>[1]) => translate(locale, key);
  const [dialog, setDialog] = useState<'rename' | 'delete' | null>(null);
  const [renameValue, setRenameValue] = useState(project.name);
  const [busy, setBusy] = useState(false);

  const handleRename = async (e: FormEvent) => {
    e.preventDefault();
    const next = renameValue.trim();
    if (!next || busy) return;
    setBusy(true);
    try {
      await projectsApi.update(project.id, { name: next }, project.version);
      onChanged?.();
      toast.success(t('renameProject'));
      setDialog(null);
    } catch (err) {
      toast.error(apiErrorText(err, locale, 'projectLoadError'));
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await projectsApi.delete(project.id, project.version);
      onChanged?.();
      toast.success(`${project.name}: ${t('moveToTrash')}`);
      setDialog(null);
    } catch (err) {
      toast.error(apiErrorText(err, locale, 'projectLoadError'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <article className="panel group relative flex h-full flex-col gap-2 p-3 transition-colors duration-150 hover:border-hairline-strong">
        <div className="flex items-start justify-between gap-2">
          <Link
            to={`/p/${project.id}/data`}
            className="min-w-0 flex-1 outline-none after:absolute after:inset-0 after:rounded-(--radius-panel) after:content-[''] focus-visible:after:outline focus-visible:after:outline-accent"
          >
            <h3 className="truncate text-sm font-semibold text-ink transition-colors duration-100 group-hover:text-accent">
              {project.name}
            </h3>
          </Link>
          {(project.my_role === 'owner' || project.my_role === 'co_owner') && <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                size="icon"
                variant="ghost"
                className="relative z-10 -mr-1 -mt-0.5"
                aria-label={`${t('projectsLoaded')}: ${project.name}`}
              >
                <EllipsisVertical />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent>
              <DropdownMenuItem
                onSelect={() => {
                  setRenameValue(project.name);
                  setDialog('rename');
                }}
              >
                <Pencil /> {t('rename')}
              </DropdownMenuItem>
              {project.my_role === 'owner' && <DropdownMenuItem destructive onSelect={() => setDialog('delete')}>
                <Trash2 /> {t('moveToTrash')}
              </DropdownMenuItem>}
            </DropdownMenuContent>
          </DropdownMenu>}
        </div>

        <p className="line-clamp-2 min-h-8 text-[13px] leading-4 text-ink-dim">
          {project.description || <span className="italic text-ink-faint">{t('noDescription')}</span>}
        </p>

        <div className="flex min-w-0 items-center gap-2">
          <span className="inline-flex min-w-0 items-center gap-1 rounded-(--radius-control) border border-hairline px-1.5 py-px text-[11px] text-ink-dim">{t(`role_${project.my_role}` as 'role_owner'|'role_co_owner'|'role_editor'|'role_reader')}</span>
        </div>

        <div className="mt-auto flex items-center justify-between border-t border-hairline pt-2">
          <span className="font-mono text-xs tabular-nums text-ink">
            {fmtNum(exampleCount)} <span className="text-ink-faint">{t('examplesCount')}</span>
          </span>
          <span className="font-mono text-[11px] tabular-nums text-ink-faint">
            {fmtRelativeTime(new Date(project.updated_at).getTime())}
          </span>
        </div>
      </article>

      <Dialog open={dialog === 'rename'} onOpenChange={(o) => !o && setDialog(null)}>
        <DialogContent title={t('renameProject')}>
          <form onSubmit={handleRename}>
            <Label htmlFor={`rename-${project.id}`}>{t('projectName')}</Label>
            <Input
              id={`rename-${project.id}`}
              value={renameValue}
              onChange={(e) => setRenameValue(e.target.value)}
              maxLength={120}
              required
            />
            <DialogFooter>
              <Button variant="ghost" onClick={() => setDialog(null)} disabled={busy}>
                {t('cancel')}
              </Button>
              <Button type="submit" variant="solid" disabled={!renameValue.trim() || busy}>
                {t('rename')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={dialog === 'delete'} onOpenChange={(o) => !o && setDialog(null)}>
        <DialogContent title={t('moveToTrash')}>
          <div className="flex items-start gap-2.5 rounded-(--radius-control) border border-danger/40 bg-danger/10 px-3 py-2.5">
            <TriangleAlert className="mt-px size-4 shrink-0 text-danger" aria-hidden="true" />
            <p className="text-[13px] leading-relaxed text-ink">
              {t('moveToTrashQuestion')} <span className="font-semibold">{project.name}</span>
              {exampleCount ? (
                <>
                  {' '}
                  {t('contains')} <span className="font-mono tabular-nums">{fmtNum(exampleCount)}</span>{' '}
                  {t('examplesCount')}.
                </>
              ) : null}
            </p>
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setDialog(null)} disabled={busy}>
              {t('cancel')}
            </Button>
            <Button variant="danger" onClick={handleDelete} disabled={busy}>
              {busy ? <Spinner /> : <Trash2 />} {t('moveToTrash')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
