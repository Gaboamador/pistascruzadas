import { registerPlugin } from '@capacitor/core';
import { mountDiagnosticPanel } from '../../android/app/src/main/assets/local-diagnostic/app.js';
import styles from '../../android/app/src/main/assets/local-diagnostic/styles.css?inline';

const LocalHotspot = registerPlugin('LocalHotspot');
function nativeTransport() {
  let handles = [];
  return {
    async bind({ message, log, stopped }) {
      try {
        handles.push(await LocalHotspot.addListener('hostMessage', event => message(event.text)));
        handles.push(await LocalHotspot.addListener('serverLog', event => log(event.message)));
        handles.push(await LocalHotspot.addListener('hotspotStopped', event => stopped(event.reason)));
      } catch (error) { await this.dispose(); throw error; }
    },
    start: () => LocalHotspot.start(), refresh: () => LocalHotspot.getStatus(), stop: () => LocalHotspot.stop(),
    sendText: text => LocalHotspot.hostSend({ text }),
    async dispose() { const current = handles; handles = []; await Promise.all(current.map(handle => handle.remove())); },
  };
}

// Temporary test menu on the Android APK only. The production web flow is not
// routed here. The existing React App is loaded only after choosing Online.
export function mountNativeDiagnostic(root, startOnline) {
  const container = document.createElement('div');
  root.replaceChildren(container);
  const shadow = container.attachShadow({ mode: 'open' });
  const sheet = document.createElement('style'); sheet.textContent = styles;
  const content = document.createElement('div'); shadow.append(sheet, content);
  function menu() {
    content.innerHTML = `<main class="diag"><header><small>PISTAS CRUZADAS · ETAPA 3D</small><h1>Menú de prueba</h1><p>El diagnóstico local no inicializa Firebase.</p></header><section><button id="local">Diagnóstico local (3D)</button><button id="online">Jugar online (aplicación original)</button><p id="error"></p></section></main>`;
    content.querySelector('#local').onclick = () => mountDiagnosticPanel(content, { host: true, native: nativeTransport(), onExit: menu });
    content.querySelector('#online').onclick = async () => {
      for (const button of content.querySelectorAll('button')) button.disabled = true;
      try { await startOnline(); }
      catch (error) { content.querySelector('#error').textContent = `ERROR: ${error.message || error}`; for (const button of content.querySelectorAll('button')) button.disabled = false; }
    };
  }
  menu();
}
