import styles from '@/components/CoordinateCardBack.module.scss';

const TITLE_LINES = [
  ['P', 'I', 's', 'T', 'a', 'S'],
  ['C', 'R', 'u', 'Z', 'a', 'd', 'a', 'S'],
];

function CoordinateCardBack({
  coordinate,
  as: Element = 'div',
}) {
  return (
    <Element
      className={styles.card}
      aria-label={
        coordinate
          ? `${coordinate}, coordenada pendiente`
          : 'Coordenada oculta'
      }
    >
      <Element
        className={styles.frame}
        aria-hidden="true"
      >
        <Element className={styles.art}>
          <Element className={styles.titleBlock}>
            {TITLE_LINES.map(
              (letters, lineIndex) => (
                <span
                  key={letters.join('')}
                  className={styles.titleLine}
                >
                  {letters.map(
                    (letter, letterIndex) => (
                      <span
                        key={`${letter}-${letterIndex}`}
                        className={styles.titleLetter}
                      >
                        {letter}
                      </span>
                    ),
                  )}
                </span>
              ),
            )}
          </Element>
        </Element>
      </Element>
    </Element>
  );
}

export default CoordinateCardBack;