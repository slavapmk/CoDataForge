import { Languages, LogOut, UserRound } from 'lucide-react';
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

export function AuthUserMenu() {
  const account = useAuthControls();
  if (!account) return null;
  const t = (key: Parameters<typeof translate>[1]) => translate(account.locale, key);

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="icon" variant="ghost" className="max-[420px]:min-h-11 max-[420px]:min-w-11" aria-label={`${t('accountMenu')}: ${account.login}`}>
          <UserRound />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuLabel>{account.login}</DropdownMenuLabel>
        <DropdownMenuItem onSelect={() => account.changeLocale(account.locale === 'ru' ? 'en' : 'ru')}>
          <Languages /> {t('changeLanguage')} · {account.locale === 'ru' ? 'EN' : 'RU'}
        </DropdownMenuItem>
        <DropdownMenuItem destructive onSelect={() => void account.logout()}>
          <LogOut /> {t('signOut')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
