import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router';
import { Capacitor } from '@capacitor/core';

const root = document.getElementById('root');

async function startOnline() {
  const [{ default: App }] = await Promise.all([
    import('@/App'),
    import('@/styles/main.scss'),
  ]);
  root.replaceChildren();
  createRoot(root).render(
    <StrictMode>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </StrictMode>,
  );
}

async function bootstrap() {
  if (Capacitor.getPlatform() === 'android') {
    const { mountNativeDiagnostic } = await import('@/localDiagnostic/nativeDiagnostic.js');
    mountNativeDiagnostic(root, startOnline);
  } else {
    await startOnline();
  }
}
bootstrap().catch(error => { root.textContent = `No se pudo iniciar la aplicación: ${error.message || error}`; });
