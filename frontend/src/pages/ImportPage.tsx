/**
 * Import surface — /p/:projectId/import.
 *
 * Four ways in: file upload, pasted text, Hugging Face Hub, raw documents.
 * Tab contents stay mounted (forceMount + hidden) so switching tabs never
 * loses an in-progress import. Documents parsed on the File tab hand their
 * text to the Document tab.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { toast } from 'sonner';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/Tabs';
import { FileDrop } from '@/components/import/FileDrop';
import { PasteImport } from '@/components/import/PasteImport';
import { HfImport } from '@/components/import/HfImport';
import { DocumentImport } from '@/components/import/DocumentImport';
import { usePreferredLocale, translate, type LocaleKey } from '@/lib/locale';
import { ImportReports } from '@/components/import/ImportReports';
import { useAuthUserId } from '@/components/auth/AuthGate';

type ImportTab = 'file' | 'paste' | 'hf' | 'document';

export function ImportPage() {
  const locale = usePreferredLocale();
  const userId = useAuthUserId();
  const { projectId } = useParams<{ projectId: string }>();
  const [tab, setTab] = useState<ImportTab>('file');
  const [doc, setDoc] = useState<{ text: string; title: string } | null>(null);
  const sourceHelp: Record<ImportTab, LocaleKey> = {
    file: 'importSourceHelpFile',
    paste: 'importSourceHelpPaste',
    hf: 'importSourceHelpHf',
    document: 'importSourceHelpDocument',
  };

  // A multi-file drop hands documents up one by one. Keep the first and count
  // the rest; the ref is reset when the user returns to a non-document tab.
  const docOpenRef = useRef(false);
  const skippedDocsRef = useRef(0);
  const skipToastTimer = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (skipToastTimer.current !== null) window.clearTimeout(skipToastTimer.current);
    },
    [],
  );

  const handleDocument = useCallback((d: { text: string; title: string }) => {
    if (docOpenRef.current) {
      skippedDocsRef.current += 1;
      if (skipToastTimer.current !== null) window.clearTimeout(skipToastTimer.current);
      skipToastTimer.current = window.setTimeout(() => {
        const n = skippedDocsRef.current;
        skippedDocsRef.current = 0;
        skipToastTimer.current = null;
        toast.info(translate(locale, 'oneDocumentAtATime').replace('{count}', n.toLocaleString(locale)));
      }, 1000);
      return;
    }
    docOpenRef.current = true;
    setDoc(d);
    setTab('document');
    toast.info(translate(locale, 'documentOpenedTab').replace('{title}', d.title));
  }, [locale]);

  if (!projectId) return null;

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-4xl p-6">
        <header className="animate-rise">
          <h1 className="text-lg font-semibold text-ink">{translate(locale, 'pageImport')}</h1>
          <p className="mt-0.5 text-[13px] text-ink-dim">
            {translate(locale, 'importServerSubtitle')}
          </p>
        </header>

        <section className="mt-4 rounded-(--radius-control) border border-hairline bg-surface-2 px-4 py-3" aria-live="polite">
          <p className="text-xs font-semibold uppercase tracking-wide text-ink-faint">{translate(locale, 'importSourceLabel')}</p>
          <p className="mt-1 text-sm text-ink-dim">{translate(locale, sourceHelp[tab])}</p>
        </section>

        <ImportReports key={`${userId}:${projectId}`} userId={userId} projectId={projectId} />

        <Tabs
          value={tab}
          onValueChange={(v) => {
            const next = v as ImportTab;
            if (next !== 'document') docOpenRef.current = false;
            setTab(next);
          }}
          className="animate-rise mt-4"
          style={{ animationDelay: '40ms' }}
        >
          <TabsList className="grid w-full grid-cols-2 gap-1 sm:inline-flex sm:w-auto sm:grid-cols-none">
            <TabsTrigger className="min-h-11 px-2 sm:px-3" value="file">{translate(locale, 'importFileTab')}</TabsTrigger>
            <TabsTrigger className="min-h-11 px-2 sm:px-3" value="paste">{translate(locale, 'importPasteTab')}</TabsTrigger>
            <TabsTrigger className="min-h-11 px-2 sm:px-3" value="hf">{translate(locale, 'importHfTab')}</TabsTrigger>
            <TabsTrigger className="min-h-11 px-2 sm:px-3" value="document">{translate(locale, 'importDocumentTab')}</TabsTrigger>
          </TabsList>

          <TabsContent value="file" forceMount className="mt-4 data-[state=inactive]:hidden">
            <FileDrop projectId={projectId} onDocument={handleDocument} />
          </TabsContent>
          <TabsContent value="paste" forceMount className="mt-4 data-[state=inactive]:hidden">
            <PasteImport projectId={projectId} />
          </TabsContent>
          <TabsContent value="hf" forceMount className="mt-4 data-[state=inactive]:hidden">
            <HfImport projectId={projectId} />
          </TabsContent>
          <TabsContent value="document" forceMount className="mt-4 data-[state=inactive]:hidden">
            <DocumentImport projectId={projectId} doc={doc} />
          </TabsContent>
        </Tabs>
      </div>
    </div>
  );
}
