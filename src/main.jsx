import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router';
import { Capacitor, registerPlugin } from '@capacitor/core';
import { configureServices } from '@/services/serviceRuntime';
import { isGuestOrigin, startGuestTransport, startHostTransport } from '@/services/local/localTransport';
import '@/styles/main.scss';

const root = document.getElementById('root');
const native = Capacitor.getPlatform() === 'android';
const plugin = registerPlugin('LocalHotspot');
async function renderApp(services, options, unmountMenu) {
  configureServices(services, options);
  const { default: App } = await import('@/App');
  unmountMenu?.();
  root.replaceChildren();
  createRoot(root).render(<StrictMode><BrowserRouter><App /></BrowserRouter></StrictMode>);
}
async function online(unmountMenu) {
  const services = await import('@/services/onlineServices');
  await renderApp(services, { mode: 'online', native }, unmountMenu);
}
async function menu() {
  const { mountModeMenu } = await import('@/components/ModeMenu');
  mountModeMenu(root, async (mode, log, unmountMenu) => {
    history.replaceState(null, '', '/');
    if (mode === 'online') return online(unmountMenu);
    const transport = await startHostTransport(plugin, log);
    try { await renderApp(transport.adapter.services, { mode: 'host', native, adapter: transport.adapter, transport }, unmountMenu); }
    catch (error) { await transport.stop(); throw error; }
  });
}
async function bootstrap() {
  if (native) return menu();
  if (isGuestOrigin(location)) {
    const heading = document.createElement('h1'); heading.textContent = 'Conectando con el anfitrión…';
    const hint = document.createElement('p'); hint.textContent = 'Verificá que seguís conectado al Wi-Fi del anfitrión, aunque indique que no tiene internet. No hace falta apagar los datos móviles.';
    const output = document.createElement('pre'); output.style.cssText = 'white-space:pre-wrap;overflow-wrap:anywhere';
    const retry = document.createElement('button'); retry.className = 'button button--secondary'; retry.textContent = 'Reintentar conexión'; retry.onclick = () => location.reload();
    root.replaceChildren(heading, hint, output, retry);
    const logs = [];
    const report = message => { logs.push(message); output.textContent = logs.slice(-12).join('\n'); };
    report(`Página recibida: ${location.origin}`);
    const transport = startGuestTransport({ onProgress: report, onError: report });
    if (location.pathname === '/') history.replaceState(null, '', '/unirse' + location.search);
    try { await transport.adapter.services.waitForAuthenticatedUser(); } catch (error) { transport.stop(); report(error.message || String(error)); heading.textContent = 'No se pudo conectar con el anfitrión'; return; }
    return renderApp(transport.adapter.services, { mode: 'guest', adapter: transport.adapter, transport });
  }
  return online();
}
bootstrap().catch(error => {
  root.replaceChildren();
  const p = document.createElement('p'); p.textContent = `No se pudo iniciar la aplicación: ${error.message || error}`;
  const b = document.createElement('button'); b.className = 'button button--primary'; b.textContent = 'Reintentar'; b.onclick = () => location.reload(); root.append(p,b);
});
