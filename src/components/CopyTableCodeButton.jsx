import { useEffect, useState } from 'react';
import { FiCheck, FiCopy } from 'react-icons/fi';

import styles from '@/components/CopyTableCodeButton.module.scss';

async function copyTableCode(tableCode) {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(tableCode);
      return;
    } catch {
      // Intento alternativo si el navegador no permite la API.
    }
  }

  // Compatibilidad con navegadores sin Clipboard API (por ejemplo,
  // durante pruebas desde un teléfono por HTTP en la red local).
  const previousFocus = document.activeElement;
  const field = document.createElement('textarea');

  field.value = tableCode;
  field.readOnly = true;
  field.tabIndex = -1;
  field.style.position = 'fixed';
  field.style.top = '0';
  field.style.left = '0';
  field.style.opacity = '0';
  field.style.pointerEvents = 'none';
  field.style.userSelect = 'text';
  field.style.webkitUserSelect = 'text';
  field.style.fontSize = '16px';

  document.body.appendChild(field);

  try {
    field.focus({ preventScroll: true });
    field.select();
    field.setSelectionRange(0, tableCode.length);

    if (!document.execCommand('copy')) {
      throw new Error('No se pudo copiar el código.');
    }
  } finally {
    field.remove();
    previousFocus?.focus({ preventScroll: true });
  }
}

function CopyTableCodeButton({ tableCode }) {
  const [copyStatus, setCopyStatus] = useState('idle');

  useEffect(() => {
    if (copyStatus !== 'copied') {
      return undefined;
    }

    const timeoutId = window.setTimeout(() => {
      setCopyStatus('idle');
    }, 2500);

    return () => window.clearTimeout(timeoutId);
  }, [copyStatus]);

  const handleCopyTableCode = async () => {
    if (copyStatus === 'copying') {
      return;
    }

    setCopyStatus('copying');

    try {
      await copyTableCode(tableCode);
      setCopyStatus('copied');
    } catch {
      setCopyStatus('error');
    }
  };

  return (
    <>
      <button
        type="button"
        className={`${styles.copyButton}${copyStatus === 'copied' ? ` ${styles.copyButtonSuccess}` : ''}`}
        onClick={handleCopyTableCode}
        disabled={copyStatus === 'copying'}
        aria-label="Copiar código de la mesa"
        title={copyStatus === 'copied' ? 'Código copiado' : 'Copiar código de la mesa'}
      >
        {copyStatus === 'copied' ? (
          <FiCheck aria-hidden="true" />
        ) : (
          <FiCopy aria-hidden="true" />
        )}
      </button>

      <p
        className={`${styles.copyFeedback}${copyStatus === 'error' ? ` ${styles.copyFeedbackError}` : ''}`}
        role="status"
        aria-live="polite"
      >
        {copyStatus === 'copied'
          ? 'Código copiado'
          : copyStatus === 'error'
            ? 'No se pudo copiar. Intentá nuevamente.'
            : ''}
      </p>
    </>
  );
}

export default CopyTableCodeButton;
