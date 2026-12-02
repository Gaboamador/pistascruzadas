import assert from 'node:assert/strict';
import { test } from 'node:test';
import cards from '../src/data/wordCards.json' with { type: 'json' };
import {
  generateBoardWords,
  getAvailableWords,
  getRandomWords,
  isValidBoardWords,
  rerollBoardWord,
} from '../src/utils/words.js';

const cardByWord = new Map(cards.flatMap((card) =>
  [...card.side1, ...card.side2].map((word) => [word, card.id]),
));
const flatten = (board) => [...board.columnWords, ...board.rowWords];
const sample = {
  columnWords: ['Caliente', 'Marte', 'Circo'],
  rowWords: ['Malo', 'Fuente', 'Palmera'],
};

function assertValid(board, size) {
  assert.equal(board.columnWords.length, size);
  assert.equal(board.rowWords.length, size);
  const ids = flatten(board).map((word) => cardByWord.get(word));
  assert.ok(ids.every(Number.isInteger));
  assert.equal(new Set(ids).size, 2 * size);
  assert.equal(isValidBoardWords(board, size), true);
}

function withRandom(values, callback) {
  const originalRandom = Math.random;
  try {
    Math.random = () => {
      assert.ok(values.length, 'Se agotaron los valores aleatorios de prueba');
      return values.shift();
    };
    const result = callback();
    assert.equal(values.length, 0);
    return result;
  } finally {
    Math.random = originalRandom;
  }
}

test('50 tarjetas, 200 palabras únicas y dos palabras por lado', () => {
  assert.deepEqual(cards.map((card) => card.id), Array.from({ length: 50 }, (_, i) => i + 1));
  assert.ok(cards.every((card) => card.side1.length === 2 && card.side2.length === 2));
  assert.equal(cardByWord.size, 200);
  assert.deepEqual(cards[0], { id: 1, side1: ['Caliente', 'Lindo'], side2: ['Vaca', 'Bolsa'] });
  assert.deepEqual(cards[5].side1, ['Palmera', 'Banda elástica']);
  assert.deepEqual(cards[33].side2, ['Avión', 'Casa rodante']);
  assert.deepEqual(cards[48], { id: 49, side1: ['Lento', 'Bombero'], side2: ['Piedra', 'Capa'] });
});

test('excluir una palabra retira las cuatro palabras de su tarjeta', () => {
  const available = getAvailableWords([' caliente ', 'LUNA']);
  assert.equal(available.length, 192);
  assert.ok(available.every((word) => ![1, 2].includes(cardByWord.get(word))));
  assert.equal(getAvailableWords(flatten(sample)).length, 176);
});

test('extraer 50 palabras usa cada tarjeta una sola vez; 51 es imposible', () => {
  const selected = getRandomWords(50);
  assert.equal(new Set(selected.map((word) => cardByWord.get(word))).size, 50);
  assert.throws(() => getRandomWords(51), /tarjetas disponibles/);
  assert.throws(() => getRandomWords(50, ['Caliente']), /tarjetas disponibles/);
  assert.throws(() => getRandomWords(-1), /Cantidad/);
});

test('cada cara y orientación puede seleccionarse de forma independiente', () => {
  for (const [side, orientation, expected] of [
    [0, 0, 'Raro'], [0, 0.75, 'Comida'], [0.75, 0, 'Auto'], [0.75, 0.75, 'Rayo'],
  ]) {
    // Primera tarjeta libre: 7. Las seis iniciales están ocupadas.
    const next = withRandom([0, side, orientation], () =>
      rerollBoardWord({ ...sample, axis: 'column', index: 0 }),
    );
    assert.equal(next.columnWords[0], expected);
  }
});

test('la tarjeta saliente se libera para el siguiente reroll, no el actual', () => {
  const first = withRandom([0, 0, 0], () =>
    rerollBoardWord({ ...sample, axis: 'column', index: 0 }),
  );
  assert.equal(first.columnWords[0], 'Raro');
  const second = withRandom([0, 0, 0], () =>
    rerollBoardWord({ ...first, axis: 'column', index: 0 }),
  );
  assert.equal(second.columnWords[0], 'Caliente');
});

for (const size of [3, 4, 5]) {
  test(`grilla ${size}×${size}: 1000 generaciones y 10000 rerolls`, () => {
    for (let i = 0; i < 1000; i++) {
      assertValid(generateBoardWords(size), size);
    }
    let board = generateBoardWords(size);
    for (let i = 0; i < 10000; i++) {
      const axis = i % 2 ? 'column' : 'row';
      const index = Math.floor(i / 2) % size;
      const before = flatten(board);
      const previousIds = new Set(before.map((word) => cardByWord.get(word)));
      const position = index + (axis === 'row' ? size : 0);
      const next = rerollBoardWord({ ...board, axis, index });
      assertValid(next, size);
      const after = flatten(next);
      assert.equal(previousIds.has(cardByWord.get(after[position])), false);
      assert.deepEqual(flatten(board), before);
      assert.ok(before.every((word, j) => j === position || after[j] === word));
      board = next;
    }
  });
}

test('rechaza preparaciones antiguas, duplicados, colisiones entre ejes y datos malformados', () => {
  assertValid(sample, 3);
  for (const bad of ['Ficticia', 'caliente', 'Lindo', 'Vaca', 'Caliente', null, 1]) {
    const board = { ...sample, rowWords: [bad, 'Fuente', 'Palmera'] };
    assert.equal(isValidBoardWords(board, 3), false);
    assert.throws(() => rerollBoardWord({ ...board, axis: 'column', index: 0 }), /preparación válida/);
  }
  assert.equal(isValidBoardWords({ ...sample, columnWords: ['Caliente', 'Lindo', 'Circo'] }, 3), false);
  assert.equal(isValidBoardWords({ ...sample, rowWords: [] }, 3), false);
  assert.equal(isValidBoardWords(null, 3), false);
  assert.equal(isValidBoardWords(sample, 4), false);
  assert.throws(() => generateBoardWords(6), /grilla/);
  assert.throws(() => rerollBoardWord({ ...sample, axis: 'other', index: 0 }), /Eje/);
  assert.throws(() => rerollBoardWord({ ...sample, axis: 'row', index: 3 }), /Índice/);
});
