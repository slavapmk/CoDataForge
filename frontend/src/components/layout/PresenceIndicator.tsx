import { useEffect, useState } from 'react';
import { presenceApi, type PresenceEntry } from '@/lib/api';
import { useAuthUserId } from '@/components/auth/AuthGate';
import { usePreferredLocale } from '@/lib/locale';

type Activity = { conversationId: string | null; mode: 'view' | 'edit' };
export function PresenceIndicator({ projectId }: { projectId: string }) {
  const userId = useAuthUserId();
  const ru = usePreferredLocale() === 'ru';
  const displayName = (person: PresenceEntry) => person.user_id === null && person.guest_id ? `${person.display_name} ${person.guest_id.slice(0, 6)}` : person.display_name;
  const [activity, setActivity] = useState<Activity>({ conversationId: null, mode: 'view' });
  const [people, setPeople] = useState<PresenceEntry[]>([]);

  useEffect(() => {
    const onActivity = (event: Event) => setActivity((event as CustomEvent<Activity>).detail);
    window.addEventListener('conversation-presence', onActivity);
    return () => window.removeEventListener('conversation-presence', onActivity);
  }, []);

  useEffect(() => {
    const storageKey = 'codataforge.presence.tab';
    let tabId = sessionStorage.getItem(storageKey);
    if (!tabId) { tabId = crypto.randomUUID(); sessionStorage.setItem(storageKey, tabId); }
    const guestKey = 'codataforge.presence.guest';
    let guestId = sessionStorage.getItem(guestKey);
    if (!guestId) { guestId = crypto.randomUUID(); sessionStorage.setItem(guestKey, guestId); }
    let alive = true;
    const send = async () => {
      await presenceApi.heartbeat(projectId, { tab_id: tabId!, guest_id: userId ? undefined : guestId!, display_name: ru ? 'Гость' : 'Guest', mode: activity.mode, conversation_id: activity.conversationId }).catch(() => undefined);
      const result = await presenceApi.list(projectId).catch(() => []);
      if (alive) setPeople(result);
    };
    void send();
    const timer = window.setInterval(() => void send(), 5000);
    return () => { alive = false; window.clearInterval(timer); };
  }, [projectId, userId, activity]);

  return <div className="flex items-center gap-1.5 px-2 text-xs text-ink-dim" aria-live="polite" aria-label={ru ? 'Участники проекта' : 'Project presence'}>
    <span className="size-1.5 rounded-full bg-ok" aria-hidden="true" />
    <span>{people.length} {ru ? 'в проекте' : 'here'}</span>
    <span className="hidden max-w-48 truncate sm:inline" title={people.map((p) => `${displayName(p)}: ${p.mode}`).join(', ')}>{people.map((p) => `${displayName(p)} (${p.mode === 'edit' ? (ru ? 'редактирует' : 'editing') : (ru ? 'смотрит' : 'viewing')}${p.conversation_id ? ` ${p.conversation_id.slice(0, 8)}` : ''})`).join(', ')}</span>
  </div>;
}
