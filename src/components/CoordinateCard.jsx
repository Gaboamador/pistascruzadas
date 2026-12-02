import {
  useCallback,
  useRef,
  useState,
} from 'react';

import CoordinateCardBack from '@/components/CoordinateCardBack';
import usePrivacyReset from '@/hooks/usePrivacyReset';
import styles from '@/components/CoordinateCard.module.scss';

function CoordinateCard({
  coordinate,
  className = '',
}) {
  // TablePage monta una instancia nueva al cambiar la coordenada.
  const [isRevealed, setIsRevealed] = useState(false);
  const activeHoldRef = useRef(null);

  const hide = useCallback(() => {
    const activeHold = activeHoldRef.current;
    activeHoldRef.current = null;
    setIsRevealed(false);

    if (
      activeHold?.type === 'pointer'
      && activeHold.target.hasPointerCapture(activeHold.id)
    ) {
      activeHold.target.releasePointerCapture(activeHold.id);
    }
  }, []);

  usePrivacyReset(hide);

  const handlePointerDown = (event) => {
    if (
      !event.isPrimary
      || event.button !== 0
      || activeHoldRef.current
    ) {
      return;
    }

    event.preventDefault();
    const target = event.currentTarget;
    target.focus({ preventScroll: true });

    try {
      target.setPointerCapture(event.pointerId);
    } catch {
      // Sin captura no podemos garantizar que recibiremos la liberación.
      return;
    }

    activeHoldRef.current = {
      type: 'pointer',
      id: event.pointerId,
      target,
    };
    setIsRevealed(true);
  };

  const isActivePointer = (event) => (
    activeHoldRef.current?.type === 'pointer'
    && activeHoldRef.current.id === event.pointerId
  );

  const handlePointerEnd = (event) => {
    if (isActivePointer(event)) {
      hide();
    }
  };

  const handlePointerLeave = (event) => {
    // En pantallas táctiles, el dedo puede salir de la carta sin soltarla.
    if (event.pointerType !== 'touch') {
      handlePointerEnd(event);
    }
  };

  const handlePointerMove = (event) => {
    if (!isActivePointer(event) || event.pointerType === 'touch') {
      return;
    }

    // Con mouse (o lápiz), salir de la carta sigue ocultando la coordenada.
    // La captura redirige los eventos aunque el puntero salga de la carta.
    const bounds = event.currentTarget.getBoundingClientRect();
    if (
      event.clientX < bounds.left
      || event.clientX > bounds.right
      || event.clientY < bounds.top
      || event.clientY > bounds.bottom
      || (event.pointerType === 'mouse' && (event.buttons & 1) === 0)
    ) {
      hide();
    }
  };

  const handleKeyDown = (event) => {
    if (event.key !== ' ' && event.key !== 'Enter') {
      return;
    }

    event.preventDefault();
    if (event.repeat || activeHoldRef.current) {
      return;
    }

    activeHoldRef.current = {
      type: 'keyboard',
      key: event.key,
    };
    setIsRevealed(true);
  };

  const handleKeyUp = (event) => {
    if (event.key !== ' ' && event.key !== 'Enter') {
      return;
    }

    event.preventDefault();
    if (
      activeHoldRef.current?.type === 'keyboard'
      && activeHoldRef.current.key === event.key
    ) {
      hide();
    }
  };

  if (!coordinate) {
    return (
      <div
        className={`${styles.coordinate} ${className}`}
        aria-label="No tenés una coordenada asignada"
      >
        <span aria-hidden="true">—</span>
      </div>
    );
  }

  return (
    <button
      type="button"
      className={`${styles.revealButton} ${className}`}
      aria-label={
        isRevealed
          ? `Tu coordenada es ${coordinate}. Soltá para ocultarla.`
          : 'Coordenada oculta. Mantené pulsado, o mantené Espacio o Enter, para verla.'
      }
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerEnd}
      onPointerCancel={handlePointerEnd}
      onLostPointerCapture={handlePointerEnd}
      onPointerLeave={handlePointerLeave}
      onKeyDown={handleKeyDown}
      onKeyUp={handleKeyUp}
      onBlur={hide}
      onContextMenu={(event) => event.preventDefault()}
      onDragStart={(event) => event.preventDefault()}
    >
      {isRevealed ? (
        <span className={styles.coordinate} aria-hidden="true">
          <span className={styles.coordinateLetter}>
            {coordinate.charAt(0)}
          </span>
          <span className={styles.coordinateBadge}>
            <span className={styles.coordinateNumber}>
              {coordinate.slice(1)}
            </span>
          </span>
        </span>
      ) : (
        <CoordinateCardBack as="span" />
      )}
    </button>
  );
}

export default CoordinateCard;
