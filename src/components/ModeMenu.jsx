import styles from '@/pages/HomePage.module.scss';
// Temporary DOM mount avoids initializing the shared React services before selection.
export function mountModeMenu(root, select) {
  root.innerHTML = `<main class="${styles.page}"><section class="${styles.intro}"><p class="${styles.eyebrow}">Pistas Cruzadas</p><h1 class="${styles.title}">¿Cómo querés jugar?</h1><p class="${styles.description}">Elegí la modalidad antes de crear una mesa.</p><div class="${styles.actions}"><button class="button button--primary" data-mode="online">Online · con internet</button><button class="button button--secondary" data-mode="host">Local · sin depender de internet</button><p role="status" data-status></p><details><summary>Diagnóstico</summary><pre style="white-space:pre-wrap;overflow-wrap:anywhere" data-log></pre></details></div></section></main>`;
  const buttons = [...root.querySelectorAll('button')];
  const status = root.querySelector('[data-status]'), output = root.querySelector('[data-log]');
  for (const b of buttons) b.onclick = async () => {
    buttons.forEach(button => button.disabled = true); status.textContent = 'Iniciando…'; output.textContent = '';
    try { await select(b.dataset.mode, msg => { output.textContent += `${msg}\n`; }); }
    catch (error) { status.textContent = error.message || String(error); buttons.forEach(button => button.disabled = false); }
  };
}
