/**
 * /settings — workbench configuration, outside the project shell.
 * Sections include browser-local DataForge tools and server-backed account settings.
 */
import { ExternalLink } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { SiteHeader } from '@/components/layout/SiteHeader';
import { db } from '@/lib/db';
import { PROVIDERS } from '@/lib/providers';
import { useProviderConfigs, useSetting } from '@/lib/hooks';
import { useUiStore } from '@/lib/store';
import { authApi } from '@/lib/auth';
import { useAuthUserId } from '@/components/auth/AuthGate';
import { applyThemePreference } from '@/lib/themePreference';
import { Badge } from '@/components/ui/Badge';
import { Spinner, Switch } from '@/components/ui/Controls';
import { Input, Label } from '@/components/ui/Input';
import { ProviderCard } from '@/components/settings/ProviderCard';
import { StorageSection } from '@/components/settings/StorageSection';
import { BackupSection, DangerZone } from '@/components/settings/BackupSection';
import { AccountSecurity } from '@/components/settings/AccountSecurity';
import { preferredLocale, translate } from '@/lib/locale';
import { AdminManagement } from '@/components/settings/AdminManagement';

const ADAPTERS = Object.values(PROVIDERS);

function Section({
  kicker,
  title,
  intro,
  children,
}: {
  kicker: string;
  title: string;
  intro?: string;
  children: ReactNode;
}) {
  return (
    <section className="space-y-3">
      <header>
        <p className="tech-label">{kicker}</p>
        <h2 className="mt-0.5 text-[15px] font-semibold text-ink">{title}</h2>
        {intro && <p className="mt-1 text-[13px] text-ink-dim">{intro}</p>}
      </header>
      {children}
    </section>
  );
}

/** Hugging Face access token, persisted to db.settings under "hf-token". */
function HfTokenSection() {
  const stored = useSetting<string>('hf-token', '');
  const [draft, setDraft] = useState<string | null>(null);
  const latestRef = useRef<string | null>(null);
  const timerRef = useRef<number | null>(null);

  const value = draft ?? (typeof stored === 'string' ? stored : '');

  function handleChange(next: string): void {
    setDraft(next);
    latestRef.current = next;
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      void db.settings.put({ key: 'hf-token', value: latestRef.current ?? '' });
    }, 500);
  }

  // Flush a pending debounced write if the page unmounts mid-typing.
  useEffect(
    () => () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        void db.settings.put({ key: 'hf-token', value: latestRef.current ?? '' });
      }
    },
    [],
  );

  return (
    <div className="panel px-3 py-2.5">
      <Label htmlFor="hf-token">{translate(preferredLocale(), 'accessToken')}</Label>
      <Input
        id="hf-token"
        type="password"
        value={value}
        onChange={(e) => handleChange(e.target.value)}
        placeholder="hf_…"
        autoComplete="off"
        spellCheck={false}
        disabled={stored === undefined}
        className="max-w-96 font-mono"
      />
      <p className="mt-1 text-[13px] text-ink-dim">
        {translate(preferredLocale(), 'gatedDatasetHelp')}
      </p>
    </div>
  );
}

export function SettingsPage() {
  const locale = preferredLocale();
  const t = (key: Parameters<typeof translate>[1]) => translate(locale, key);
  const configs = useProviderConfigs();
  const theme = useUiStore((s) => s.theme);
  const setTheme = useUiStore((s) => s.setTheme);
  const userId = useAuthUserId();
  const [themeSaving, setThemeSaving] = useState(false);
  const [themeSaveFailed, setThemeSaveFailed] = useState(false);

  async function changeTheme(next: 'light' | 'dark') {
    if (themeSaving || next === theme) return;
    setThemeSaveFailed(false);
    setThemeSaving(Boolean(userId));
    try {
      await applyThemePreference(next, theme, userId, setTheme, (value) => authApi.updatePreferences({ theme: value }));
    } catch {
      setThemeSaveFailed(true);
    } finally {
      setThemeSaving(false);
    }
  }

  return (
    <div className="min-h-screen bg-bg">
      <SiteHeader />
      <main className="mx-auto max-w-3xl space-y-8 p-6 animate-rise">
        <AccountSecurity />
        <AdminManagement />
        <header>
          <p className="tech-label">{t('workbenchConfig')}</p>
          <h1 className="mt-0.5 text-lg font-semibold text-ink">{t('settings')}</h1>
        </header>

        <Section
          kicker="Byok"
          title={t('aiProviders')}
          intro={t('providersIntro')}
        >
          {configs === undefined ? (
            <div className="panel flex items-center gap-2 px-3 py-4 text-[13px] text-ink-dim">
              <Spinner /> {t('wait')}
            </div>
          ) : (
            <div className="space-y-3">
              {ADAPTERS.map((adapter) => (
                <ProviderCard
                  key={adapter.id}
                  adapter={adapter}
                  initial={configs.find((c) => c.id === adapter.id)}
                />
              ))}
            </div>
          )}
        </Section>

        <Section kicker={t('hubAccess')} title="Hugging Face">
          <HfTokenSection />
        </Section>

        <Section kicker={t('localData')} title={t('storage')}>
          <StorageSection />
        </Section>

        <Section kicker={t('portability')} title={t('backup')}>
          <BackupSection />
        </Section>

        <Section kicker={t('dangerZone')} title={t('dangerZone')}>
          <DangerZone />
        </Section>

        <Section kicker={t('interface')} title={t('appearance')}>
          <div className="panel flex items-center justify-between gap-3 px-3 py-2.5">
            <div>
              <label htmlFor="light-theme" className="text-sm text-ink">
                {t('lightTheme')}
              </label>
              <p className="text-[13px] text-ink-dim">
                {t('lightThemeHelp')}
              </p>
            </div>
            <Switch
              id="light-theme"
              checked={theme === 'light'}
              disabled={themeSaving}
              onCheckedChange={(checked) => { void changeTheme(checked ? 'light' : 'dark'); }}
            />
          </div>
          {themeSaveFailed && <p role="alert" className="text-[13px] text-danger">{t('themeSaveFailed')}</p>}
        </Section>

        <Section kicker="CoDataForge" title={t('about')}>
          <div className="panel divide-y divide-hairline">
            <div className="flex items-center justify-between gap-3 px-3 py-2.5">
              <span className="text-sm text-ink">CoDataForge</span>
              <Badge tone="neutral">v2.0.0</Badge>
            </div>
            <p className="px-3 py-2.5 text-[13px] text-ink-dim">{t('clientOnlyClaim')}</p>
            <div className="flex items-center justify-between gap-3 px-3 py-2.5">
              <a
                href="https://github.com/natekali/dataforge"
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 text-[13px] text-accent hover:underline"
              >
                {t('githubRepository')} <ExternalLink className="size-3.5" />
              </a>
              <span className="text-[13px] text-ink-faint">
                {t('designSystem')}
              </span>
            </div>
          </div>
        </Section>
      </main>
    </div>
  );
}
