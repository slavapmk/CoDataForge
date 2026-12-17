export type Theme = 'dark' | 'light';

export function resolveBrowserTheme(savedTheme: unknown, prefersDark: boolean): Theme {
  if (savedTheme === 'dark' || savedTheme === 'light') return savedTheme;
  return prefersDark ? 'dark' : 'light';
}
