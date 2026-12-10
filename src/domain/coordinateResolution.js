import { CLUE_MAX_LENGTH, CLUE_MIN_LENGTH } from '../constants/table.js';

const COORDINATE_RESULT = Object.freeze({
  CORRECT: 'correct',
  FAILED: 'failed',
});

function validateCoordinateResult(result) {
  if (
    result !== COORDINATE_RESULT.CORRECT
    && result !== COORDINATE_RESULT.FAILED
  ) {
    throw new Error(
      `Resultado de coordenada inválido: ${result}`,
    );
  }
}

function normalizeClue(clue) {
  if (typeof clue !== 'string') {
    return '';
  }

  return clue
    .trim()
    .replace(/\s+/g, ' ');
}

function validateFailedClue(clue) {
  if (
    clue.length
      < CLUE_MIN_LENGTH
  ) {
    throw new Error(
      'Ingresá la pista que diste antes de marcar la coordenada como fallada.',
    );
  }

  if (
    clue.length
      > CLUE_MAX_LENGTH
  ) {
    throw new Error(
      `La pista puede tener como máximo ${CLUE_MAX_LENGTH} caracteres.`,
    );
  }
}

// Recibe datos ya autorizados; no realiza escrituras ni genera timestamps.
function planCoordinateResolution({
  boardData,
  stateData,
  participantData,
  result,
  normalizedClue,
}) {
  const currentCoordinate = participantData.currentCoordinate;
  const revealedCoordinates =
    Array.isArray(
      boardData
        .revealedCoordinates,
    )
      ? boardData
          .revealedCoordinates
      : [];

  const availableCoordinates =
    Array.isArray(
      stateData
        .availableCoordinates,
    )
      ? stateData
          .availableCoordinates
      : [];

  const discardedCoordinates =
    Array.isArray(
      stateData
        .discardedCoordinates,
    )
      ? stateData
          .discardedCoordinates
      : [];

  const failedCoordinates =
    Array.isArray(
      participantData
        .failedCoordinates,
    )
      ? participantData
          .failedCoordinates
      : [];

  const remainingCoordinateCount =
    stateData
      .remainingCoordinateCount;

  if (
    !Number.isInteger(
      remainingCoordinateCount,
    )
    || remainingCoordinateCount
      <= 0
  ) {
    throw new Error(
      'El contador de coordenadas pendientes es inválido.',
    );
  }

  if (
    revealedCoordinates.includes(
      currentCoordinate,
    )
    || discardedCoordinates.includes(
      currentCoordinate,
    )
  ) {
    throw new Error(
      'La coordenada actual ya había sido procesada.',
    );
  }

  const [
    nextCoordinate = null,
    ...remainingCoordinates
  ] = availableCoordinates;

  const nextRemainingCoordinateCount =
    remainingCoordinateCount - 1;

  const participantUpdate = {
    currentCoordinate:
      nextCoordinate,
  };

  let boardUpdate = null;

  if (
    result
      === COORDINATE_RESULT.CORRECT
  ) {
    boardUpdate = {
        revealedCoordinates: [
          ...revealedCoordinates,
          currentCoordinate,
        ],
      };
  }

  if (
    result
      === COORDINATE_RESULT.FAILED
  ) {
    participantUpdate
      .failedCoordinates = [
        ...failedCoordinates,
        {
          coordinate:
            currentCoordinate,
          clue:
            normalizedClue,
        },
      ];
  }

  const stateUpdate = {
      availableCoordinates:
        remainingCoordinates,

      discardedCoordinates:
        result
          === COORDINATE_RESULT.FAILED
          ? [
              ...discardedCoordinates,
              currentCoordinate,
            ]
          : discardedCoordinates,

      remainingCoordinateCount:
        nextRemainingCoordinateCount,
  };
  return {
    boardUpdate,
    participantUpdate,
    stateUpdate,
    completed: nextRemainingCoordinateCount === 0,
  };
}

export { COORDINATE_RESULT, normalizeClue, validateCoordinateResult, validateFailedClue, planCoordinateResolution };
