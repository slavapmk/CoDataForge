import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { HashRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { consumeShareTokenFromHash, setActiveShareToken } from './lib/shareContext';

import '@fontsource/ibm-plex-sans/400.css';
import '@fontsource/ibm-plex-sans/500.css';
import '@fontsource/ibm-plex-sans/600.css';
import '@fontsource/ibm-plex-mono/400.css';
import '@fontsource/ibm-plex-mono/500.css';
import './styles/globals.css';

import App from './App';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: 1, staleTime: 60_000, refetchOnWindowFocus: false },
  },
});

// HashRouter snapshots location when it mounts. Capture and remove the secret
// before that snapshot, otherwise later search-param updates can restore it.
const shareLink = consumeShareTokenFromHash(window.location.hash);
if (shareLink.token) {
  setActiveShareToken(shareLink.token);
  window.history.replaceState(window.history.state, '', `${window.location.pathname}${window.location.search}${shareLink.cleanHash}`);
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <HashRouter>
        <App />
      </HashRouter>
    </QueryClientProvider>
  </StrictMode>,
);
