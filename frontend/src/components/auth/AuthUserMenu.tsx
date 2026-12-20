import { Languages, LogOut, UserRound } from 'lucide-react';
import { toast } from 'sonner';
import { useAuthControls } from '@/components/auth/AuthGate';
import { Button } from '@/components/ui/Button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '@/components/ui/DropdownMenu';
import { translate } from '@/lib/locale';
import { localeSaveFeedback } from '@/lib/localePreference';

export function AuthUserMenu() {
  const account = useAuthControls();
  if (!account) return null;
  const t = (key: Parameters<typeof translate>[1]) => translate(account.locale, key);
  const nextLocale = account.locale === 'ru' ? 'en' : 'ru';
  async function changeLocale() {
    const currentAccount = account;
    if (!currentAccount || await currentAccount.changeLocale(nextLocale)) return;
    const feedback = localeSaveFeedback(currentAccount.locale, () => { void changeLocale(); });
    toast.error(feedback.message, {
      action: { label: feedback.retryLabel, onClick: feedback.retry },
    });
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="icon" variant="ghost" className="max-[420px]:min-h-11 max-[420px]:min-w-11" aria-label={`${t('accountMenu')}: ${account.login}`}>
          <UserRound />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuLabel>{account.login}</DropdownMenuLabel>
        <DropdownMenuItem onSelect={() => { void changeLocale(); }}>
          <Languages /> {t('changeLanguage')} | {nextLocale.toUpperCase()}
        </DropdownMenuItem>
        <DropdownMenuItem destructive onSelect={() => void account.logout()}>
          <LogOut /> {t('signOut')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
