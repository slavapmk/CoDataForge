/**
 * Generate workbench — /p/:projectId/generate.
 *
 * Four AI sections stacked in one scroll column: synthetic data, enhancement,
 * preference pairs and LLM judging. One ProviderSelection chosen at the top
 * (sticky panel) powers every section; each section resolves its own targets
 * with TargetPicker and reports through a shared JobProgress readout.
 */
import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import {
  ProviderModelPicker,
  type ProviderSelection,
} from '@/components/shared/ProviderModelPicker';
import { SyntheticSection } from '@/components/generate/SyntheticSection';
import { EnhanceSection } from '@/components/generate/EnhanceSection';
import { PreferenceSection } from '@/components/generate/PreferenceSection';
import { JudgeSection } from '@/components/generate/JudgeSection';
import { preferredLocale, translate } from '@/lib/locale';
import { projectsApi, type ProjectSummary } from '@/lib/api';
import { Button } from '@/components/ui/Button';

export function GeneratePage() {
  const locale = preferredLocale();
  const { projectId } = useParams<{ projectId: string }>();
  const [provider, setProvider] = useState<ProviderSelection | null>(null);
  const [destination, setDestination] = useState<'local' | 'server'>('local');
  const [serverProject, setServerProject] = useState<ProjectSummary | null>(null);
  const [serverProjectError, setServerProjectError] = useState(false);

  useEffect(() => {
    if (!projectId) return;
    let active = true;
    void projectsApi.get(projectId).then((project) => {
      if (active) setServerProject(project);
    }).catch(() => {
      if (active) setServerProjectError(true);
    });
    return () => { active = false; };
  }, [projectId]);

  if (!projectId) return null;

  let riseIdx = 0;
  const rise = () => ({ animationDelay: `${riseIdx++ * 40}ms` });

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto flex max-w-4xl flex-col gap-4 p-6">
        <header className="animate-rise" style={rise()}>
          <h1 className="text-lg font-semibold text-ink">{translate(locale, 'pageGenerate')}</h1>
          <p className="mt-0.5 text-[13px] text-ink-dim">
            Synthetic data, enhancement, preference pairs and judging. Calls go straight from
            this browser to your provider.
          </p>
        </header>

        <div className="animate-rise sticky top-0 z-20 -my-2 bg-bg py-2" style={rise()}>
          <section className="panel">
            <div className="panel-header">
              <h2 className="tech-label">{translate(locale, 'model')}</h2>
              <span className="text-xs text-ink-faint">{translate(locale, 'modelUsedBelow')}</span>
            </div>
            <div className="p-3">
              <ProviderModelPicker value={provider} onChange={setProvider} />
            </div>
          </section>
        </div>

        <div className="animate-rise" style={rise()}>
          <section className="panel">
            <div className="panel-header"><h2 className="tech-label">Save generated conversations to</h2></div>
            <div className="flex flex-wrap items-center gap-2 p-3">
              <Button size="xs" variant={destination === 'local' ? 'solid' : 'outline'} aria-pressed={destination === 'local'} onClick={() => setDestination('local')}>This browser</Button>
              {serverProject && <Button size="xs" variant={destination === 'server' ? 'solid' : 'outline'} aria-pressed={destination === 'server'} disabled={serverProject.my_role === 'reader' || serverProject.dataset_type !== 'sft'} onClick={() => setDestination('server')}>Server: {serverProject.name}</Button>}
              {serverProject?.my_role === 'reader' && <span className="text-xs text-ink-dim">Read-only access</span>}
              {serverProject && serverProject.dataset_type !== 'sft' && <span className="text-xs text-ink-dim">Server generation currently supports SFT projects only. This project uses {serverProject.dataset_type}.</span>}
              {serverProjectError && <span className="text-xs text-ink-dim">This route is not an accessible server project.</span>}
            </div>
          </section>
          <SyntheticSection projectId={projectId} provider={provider} destination={destination} serverDatasetType={serverProject?.dataset_type ?? null} />
        </div>
        <div className="animate-rise" style={rise()}>
          <EnhanceSection projectId={projectId} provider={provider} />
        </div>
        <div className="animate-rise" style={rise()}>
          <PreferenceSection projectId={projectId} provider={provider} />
        </div>
        <div className="animate-rise" style={rise()}>
          <JudgeSection projectId={projectId} provider={provider} />
        </div>
      </div>
    </div>
  );
}
