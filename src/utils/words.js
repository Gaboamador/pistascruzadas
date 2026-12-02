import wordCards from '../data/wordCards.json' with { type: 'json' };

const CARD_COUNT = 50;
const WORDS_PER_SIDE = 2;
const ALLOWED_GRID_SIZES = [3, 4, 5];

function getNormalizedWordKey(word) {
  return word.trim().normalize('NFC').toLocaleLowerCase('es');
}

/*
 * Cada palabra oficial identifica una única tarjeta física.
 * Validamos el mazo una sola vez para que ese índice sea inequívoco.
 */
function createWordCardIndex(cards) {
  if (!Array.isArray(cards) || cards.length !== CARD_COUNT) {
    throw new Error('El mazo debe contener 50 tarjetas de palabras.');
  }

  const cardIds = new Set();
  const wordsByKey = new Map();

  for (const card of cards) {
    if (
      !card
      || !Number.isInteger(card.id)
      || card.id < 1
      || card.id > CARD_COUNT
      || cardIds.has(card.id)
      || !Array.isArray(card.side1)
      || !Array.isArray(card.side2)
      || card.side1.length !== WORDS_PER_SIDE
      || card.side2.length !== WORDS_PER_SIDE
    ) {
      throw new Error('El mazo contiene una tarjeta inválida.');
    }

    cardIds.add(card.id);

    for (const word of [...card.side1, ...card.side2]) {
      if (typeof word !== 'string' || !word.trim() || word !== word.trim()) {
        throw new Error(`Palabra inválida en la tarjeta ${card.id}.`);
      }

      const key = getNormalizedWordKey(word);

      if (wordsByKey.has(key)) {
        throw new Error(`Palabra duplicada en el mazo: ${word}.`);
      }

      wordsByKey.set(key, {
        cardId: card.id,
        word,
      });
    }
  }

  return wordsByKey;
}

const wordCardIndex = createWordCardIndex(wordCards);

function getWordCard(word) {
  return typeof word === 'string'
    ? wordCardIndex.get(getNormalizedWordKey(word))
    : undefined;
}

function getAvailableCards(excludedWords = []) {
  const excludedCardIds = new Set(
    excludedWords.map((word) => getWordCard(word)?.cardId),
  );

  return wordCards.filter((card) => !excludedCardIds.has(card.id));
}

function getAvailableWords(excludedWords = []) {
  return getAvailableCards(excludedWords).flatMap(
    (card) => [...card.side1, ...card.side2],
  );
}

function getRandomArrayItem(items) {
  if (items.length === 0) {
    throw new Error('No hay elementos disponibles para seleccionar.');
  }

  const randomIndex = Math.floor(Math.random() * items.length);

  return items[randomIndex];
}

function getRandomCardWord(card) {
  const side = getRandomArrayItem([card.side1, card.side2]);

  return getRandomArrayItem(side);
}

function getRandomWords(count, excludedWords = []) {
  const availableCards = getAvailableCards(excludedWords);

  if (!Number.isInteger(count) || count < 0) {
    throw new Error('Cantidad de palabras inválida.');
  }

  if (availableCards.length < count) {
    throw new Error(
      `No hay suficientes tarjetas disponibles. Se necesitan ${count} y sólo hay ${availableCards.length}.`,
    );
  }

  const shuffledCards = [...availableCards];

  for (
    let currentIndex = shuffledCards.length - 1;
    currentIndex > 0;
    currentIndex -= 1
  ) {
    const randomIndex = Math.floor(
      Math.random() * (currentIndex + 1),
    );

    [
      shuffledCards[currentIndex],
      shuffledCards[randomIndex],
    ] = [
      shuffledCards[randomIndex],
      shuffledCards[currentIndex],
    ];
  }

  return shuffledCards.slice(0, count).map(getRandomCardWord);
}

function isValidBoardWords(boardWords, gridSize) {
  if (
    !ALLOWED_GRID_SIZES.includes(gridSize)
    || !boardWords
    || !Array.isArray(boardWords.columnWords)
    || !Array.isArray(boardWords.rowWords)
    || boardWords.columnWords.length !== gridSize
    || boardWords.rowWords.length !== gridSize
  ) {
    return false;
  }

  const usedCardIds = new Set();

  for (const word of [...boardWords.columnWords, ...boardWords.rowWords]) {
    const entry = getWordCard(word);

    if (
      !entry
      || entry.word !== word
      || usedCardIds.has(entry.cardId)
    ) {
      return false;
    }

    usedCardIds.add(entry.cardId);
  }

  return true;
}

function generateBoardWords(gridSize) {
  if (!ALLOWED_GRID_SIZES.includes(gridSize)) {
    throw new Error('Tamaño de grilla inválido.');
  }

  const selectedWords = getRandomWords(gridSize * 2);

  return {
    columnWords: selectedWords.slice(0, gridSize),
    rowWords: selectedWords.slice(gridSize),
  };
}

function rerollBoardWord({
  columnWords,
  rowWords,
  axis,
  index,
}) {
  if (axis !== 'column' && axis !== 'row') {
    throw new Error(`Eje de palabra inválido: ${axis}`);
  }

  if (!isValidBoardWords({ columnWords, rowWords }, columnWords?.length)) {
    throw new Error('El tablero no contiene una preparación válida del mazo.');
  }

  const axisWords = axis === 'column' ? columnWords : rowWords;

  if (!Number.isInteger(index) || index < 0 || index >= axisWords.length) {
    throw new Error(`Índice de palabra inválido: ${index}`);
  }

  /*
   * Excluimos todas las tarjetas del tablero, incluida la que
   * se reemplaza. La tarjeta saliente queda libre en el próximo reroll.
   */
  const currentWords = [...columnWords, ...rowWords];
  const nextCard = getRandomArrayItem(getAvailableCards(currentWords));
  const nextWord = getRandomCardWord(nextCard);

  if (axis === 'column') {
    return {
      columnWords: columnWords.map((word, wordIndex) =>
        wordIndex === index ? nextWord : word,
      ),
      rowWords,
    };
  }

  return {
    columnWords,
    rowWords: rowWords.map((word, wordIndex) =>
      wordIndex === index ? nextWord : word,
    ),
  };
}

export {
  generateBoardWords,
  getAvailableWords,
  getRandomWords,
  isValidBoardWords,
  rerollBoardWord,
};
