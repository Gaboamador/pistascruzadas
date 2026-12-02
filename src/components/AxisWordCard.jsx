import { useLayoutEffect, useRef } from 'react';

import styles from '@/components/AxisWordCard.module.scss';

// Sólo separa en espacios; nunca corta una palabra ni altera el mazo.
function splitWord(word) {
  const parts = word.trim().split(/\s+/);

  if (parts.length < 2) {
    return [word];
  }

  let best = [parts[0], parts.slice(1).join(' ')];

  for (let i = 2; i < parts.length; i += 1) {
    const candidate = [parts.slice(0, i).join(' '), parts.slice(i).join(' ')];

    if (Math.max(...candidate.map((part) => part.length))
      < Math.max(...best.map((part) => part.length))) {
      best = candidate;
    }
  }

  return best;
}

function fitWord(card, area, label, canWrap, isRow) {
  // Restablecer los valores CSS permite volver al tamaño original después
  // de un resize, un reroll o de que termine de cargar la fuente.
  area.style.inset = '';
  label.style.fontSize = '';
  label.style.paddingInline = '';
  label.style.paddingBlock = '';
  label.dataset.layout = 'single';

  const original = getComputedStyle(label);
  const baseFont = parseFloat(original.fontSize);
  const baseInline = parseFloat(original.paddingLeft);
  const baseBlock = parseFloat(original.paddingTop);
  const renderScale = isRow ? 2 : 1;

  // Los rectángulos ya incluyen zoom y la transformación de las filas.
  // Se mide el rótulo completo, no una estimación por caracteres.
  const fits = () => {
    const available = area.getBoundingClientRect();
    const actual = label.getBoundingClientRect();

    return actual.width <= available.width + 0.01
      && actual.height <= available.height + 0.01;
  };

  if (!card.getBoundingClientRect().width || fits()) {
    return;
  }

  // Primero recuperamos espacio del padding, sin reducir la fuente.
  label.style.paddingInline = `${Math.min(baseInline, 2 * renderScale)}px`;

  if (fits()) {
    return;
  }

  // En columnas el padding exterior es decorativo, no parte del grid.
  // Se conserva un margen de seguridad dentro del borde de la tarjeta.
  if (!isRow) {
    area.style.inset = '1px';
  }

  if (fits()) {
    return;
  }

  if (canWrap) {
    label.dataset.layout = 'wrapped';
  }

  label.style.paddingBlock = `${Math.min(baseBlock, renderScale)}px`;

  if (fits()) {
    return;
  }

  // Busca la mayor fuente que entre. El área permanece fija, por lo que
  // reducir el texto no afecta a los tracks ni provoca ciclos de resize.
  let low = 1;
  let high = baseFont;

  while (high - low > 0.125 * renderScale) {
    const middle = (low + high) / 2;
    label.style.fontSize = `${middle}px`;

    if (fits()) {
      low = middle;
    } else {
      high = middle;
    }
  }

  label.style.fontSize = `${low}px`;
}

function AxisWordCard({ word, axis }) {
  const cardRef = useRef(null);
  const areaRef = useRef(null);
  const labelRef = useRef(null);
  const isRow = axis === 'row';
  const parts = splitWord(word);
  const canWrap = parts.length > 1;

  useLayoutEffect(() => {
    const card = cardRef.current;
    const area = areaRef.current;
    const label = labelRef.current;
    let active = true;

    const update = () => {
      if (active) {
        fitWord(card, area, label, canWrap, isRow);
      }
    };

    update();

    // Sólo se observa la tarjeta, nunca el texto que estamos ajustando.
    const observer = typeof ResizeObserver === 'function'
      ? new ResizeObserver(update)
      : null;

    observer?.observe(card);
    window.addEventListener('resize', update);
    document.fonts?.addEventListener?.('loadingdone', update);
    document.fonts?.ready.then(update);

    return () => {
      active = false;
      observer?.disconnect();
      window.removeEventListener('resize', update);
      document.fonts?.removeEventListener?.('loadingdone', update);
    };
  }, [word, canWrap, isRow]);

  return (
    <div
      ref={cardRef}
      className={`${styles.card} ${isRow ? styles.row : styles.column}`}
    >
      <div ref={areaRef} className={styles.fitArea}>
        <strong ref={labelRef} className={styles.label}>
          <span className={styles.text}>
            {canWrap ? (
              <>
                <span>{parts[0]}</span>{' '}<span>{parts[1]}</span>
              </>
            ) : word}
          </span>
        </strong>
      </div>
    </div>
  );
}

export default AxisWordCard;
