import { isValidBoardWords } from '../utils/words.js';

function getColumnLabel(index) {
  return String.fromCharCode(65 + index);
}

function generateCoordinates(gridSize) {
  const coordinates = [];

  for (let rowIndex = 0; rowIndex < gridSize; rowIndex += 1) {
    for (
      let columnIndex = 0;
      columnIndex < gridSize;
      columnIndex += 1
    ) {
      coordinates.push(
        `${getColumnLabel(columnIndex)}${rowIndex + 1}`,
      );
    }
  }

  return coordinates;
}

function shuffleItems(items) {
  const shuffledItems = [...items];

  for (
    let currentIndex = shuffledItems.length - 1;
    currentIndex > 0;
    currentIndex -= 1
  ) {
    const randomIndex = Math.floor(
      Math.random() * (currentIndex + 1),
    );

    [
      shuffledItems[currentIndex],
      shuffledItems[randomIndex],
    ] = [
      shuffledItems[randomIndex],
      shuffledItems[currentIndex],
    ];
  }

  return shuffledItems;
}

function validateBoardPreparation(boardData, gridSize) {
  if (
    !boardData
    || boardData.gridSize !== gridSize
    || !Array.isArray(boardData.columnWords)
    || !Array.isArray(boardData.rowWords)
    || boardData.columnWords.length !== gridSize
    || boardData.rowWords.length !== gridSize
  ) {
    throw new Error(
      'La preparación del tablero no coincide con la grilla actual.',
    );
  }

  if (!isValidBoardWords(boardData, gridSize)) {
    throw new Error(
      'La preparación contiene palabras no oficiales o tarjetas repetidas. Regenerá el tablero antes de iniciar la partida.',
    );
  }
}

function dealCoordinates(gridSize, playerCount) {
  const shuffledCoordinates = shuffleItems(
    generateCoordinates(gridSize),
  );

  if (
    playerCount
    > shuffledCoordinates.length
  ) {
    throw new Error(
      `Hay ${playerCount} jugadores activos, pero la grilla sólo tiene ${shuffledCoordinates.length} coordenadas.`,
    );
  }

  const assignedCoordinates = shuffledCoordinates.slice(
    0,
    playerCount,
  );

  const availableCoordinates = shuffledCoordinates.slice(
    playerCount,
  );

  return {
    assignedCoordinates,
    availableCoordinates,
    remainingCoordinateCount: shuffledCoordinates.length,
  };
}

export { generateCoordinates, validateBoardPreparation, dealCoordinates };
