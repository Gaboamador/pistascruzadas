import assert from 'node:assert/strict';
import { test } from 'node:test';
import { generateCoordinates, dealCoordinates, validateBoardPreparation } from '../src/domain/gameSetup.js';
import { generateBoardWords } from '../src/utils/words.js';
import { COORDINATE_RESULT, normalizeClue, validateCoordinateResult, validateFailedClue, planCoordinateResolution } from '../src/domain/coordinateResolution.js';

for (const size of [3, 4, 5]) {
  test(`reparto ${size}x${size}: conserva todas las coordenadas sin duplicados`, () => {
    const expected = generateCoordinates(size);
    assert.equal(expected.length, size * size);
    assert.equal(expected[0], 'A1');
    assert.equal(expected.at(-1), `${String.fromCharCode(64 + size)}${size}`);
    for (let count = 1; count <= size * size; count++) {
      const deal = dealCoordinates(size, count);
      assert.equal(deal.assignedCoordinates.length, count);
      assert.equal(deal.remainingCoordinateCount, size * size);
      assert.deepEqual([...deal.assignedCoordinates, ...deal.availableCoordinates].sort(), [...expected].sort());
    }
    assert.throws(() => dealCoordinates(size, size * size + 1), /jugadores activos/);
  });
}

test('validación de tablero conserva las restricciones de tarjetas oficiales', () => {
  const board = { gridSize: 3, ...generateBoardWords(3) };
  assert.doesNotThrow(() => validateBoardPreparation(board, 3));
  assert.throws(() => validateBoardPreparation(board, 4), /no coincide/);
  assert.throws(() => validateBoardPreparation({...board, rowWords: [board.columnWords[0], ...board.rowWords.slice(1)]}, 3), /tarjetas repetidas/);
});

const fixture = () => ({
  boardData: { revealedCoordinates: ['A1'] },
  stateData: { availableCoordinates: ['A3', 'B1'], discardedCoordinates: ['B2'], remainingCoordinateCount: 3 },
  participantData: { currentCoordinate: 'A2', failedCoordinates: [{coordinate: 'B2', clue: 'previa'}] },
  result: COORDINATE_RESULT.CORRECT,
  normalizedClue: 'pista',
});

test('acierto revela, reparte la siguiente y decrementa sin mutar entradas', () => {
  const input = fixture();
  const original = structuredClone(input);
  assert.deepEqual(planCoordinateResolution(input), {
    boardUpdate: {revealedCoordinates: ['A1', 'A2']},
    participantUpdate: {currentCoordinate: 'A3'},
    stateUpdate: {availableCoordinates: ['B1'], discardedCoordinates: ['B2'], remainingCoordinateCount: 2},
    completed: false,
  });
  assert.deepEqual(input, original);
});

test('fallo guarda pista privada y descarta sin revelar', () => {
  const input = fixture();
  input.result = COORDINATE_RESULT.FAILED;
  const original = structuredClone(input);
  assert.deepEqual(planCoordinateResolution(input), {
    boardUpdate: null,
    participantUpdate: {currentCoordinate: 'A3', failedCoordinates: [{coordinate: 'B2', clue: 'previa'}, {coordinate: 'A2', clue: 'pista'}]},
    stateUpdate: {availableCoordinates: ['B1'], discardedCoordinates: ['B2', 'A2'], remainingCoordinateCount: 2},
    completed: false,
  });
  assert.deepEqual(input, original);
});

test('mazo vacío no implica fin hasta resolver la última pendiente', () => {
  const input = fixture();
  input.stateData.availableCoordinates = [];
  const pending = planCoordinateResolution(input);
  assert.equal(pending.participantUpdate.currentCoordinate, null);
  assert.equal(pending.completed, false);
  input.stateData.remainingCoordinateCount = 1;
  for (const result of Object.values(COORDINATE_RESULT)) {
    const final = planCoordinateResolution({...input, result});
    assert.equal(final.completed, true);
    assert.equal(final.stateUpdate.remainingCoordinateCount, 0);
  }
});

test('rechaza contador inválido y coordenadas ya reveladas o descartadas', () => {
  for (const value of [0, -1, 1.5, undefined]) {
    const input = fixture();
    input.stateData.remainingCoordinateCount = value;
    assert.throws(() => planCoordinateResolution(input), /contador.*inválido/);
  }
  for (const coordinate of ['A1', 'B2']) {
    const input = fixture();
    input.participantData.currentCoordinate = coordinate;
    assert.throws(() => planCoordinateResolution(input), /ya había sido procesada/);
  }
});

test('normalización y validación de pistas y resultados', () => {
  assert.equal(normalizeClue('  una\t pista  '), 'una pista');
  assert.equal(normalizeClue(null), '');
  assert.throws(() => validateFailedClue(''), /Ingresá la pista/);
  assert.throws(() => validateFailedClue('x'.repeat(41)), /máximo 40/);
  assert.doesNotThrow(() => validateFailedClue('x'.repeat(40)));
  assert.throws(() => validateCoordinateResult('otro'), /inválido/);
});
