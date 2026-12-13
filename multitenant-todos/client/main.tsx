import { Auth0Provider } from '@auth0/auth0-react';
import { CssBaseline, ThemeProvider, createTheme } from '@mui/material';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from '@/App';
import { loadConfig } from '@/api';
import '@/styles.css';

const theme = createTheme({ palette: { primary: { main: '#1b2a4e' } } });
const root = document.getElementById('root');
if (root === null) throw new Error('index.html has no #root element');

// The server hands the browser its Auth0 settings, so one build runs against any tenant.
const config = await loadConfig();

createRoot(root).render(
  <StrictMode>
    <Auth0Provider
      domain={config.auth0.domain}
      clientId={config.auth0.clientId}
      authorizationParams={{
        audience: config.auth0.audience,
        redirect_uri: window.location.origin,
      }}
    >
      <ThemeProvider theme={theme}>
        <CssBaseline />
        <App />
      </ThemeProvider>
    </Auth0Provider>
  </StrictMode>,
);
