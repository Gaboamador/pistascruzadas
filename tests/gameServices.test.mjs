import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { register } from 'node:module';
import { test } from 'node:test';

// Ejecutar el contrato y los servicios reales con SDK simulado, sin Firebase remoto.
const sourceRoot = new URL('../src/', import.meta.url);
const mockAuth = `
  export const browserLocalPersistence = {};
  export const deleteUser = () => Promise.resolve();
  export const setPersistence = () => Promise.resolve();
  export const signInAnonymously = () => Promise.resolve({user: {uid: 'test'}});
  export const signOut = () => Promise.resolve();
  export const onAuthStateChanged = (_auth, callback) => {
    callback({uid: 'test', isAnonymous: true});
    return () => {};
  };
`;
const mockFirestore = `
  export const doc = (_db, ...parts) => parts.join('/');
  export const onSnapshot = (path, callback) => {
    callback({exists: () => true, id: path.split('/').at(-1), data: () => ({test: true})});
    return () => {};
  };
  export const collection = doc;
  export const query = () => {};
  export const orderBy = () => {};
  export const where = () => {};
  export const getDoc = () => {};
  export const getDocs = () => {};
  export const writeBatch = () => {};
  export const runTransaction = () => {};
  export const serverTimestamp = () => {};
  export const deleteField = () => {};
`;
const asModule = (source) => 'data:text/javascript,' + encodeURIComponent(source);
const mocks = {
  'firebase/auth': asModule(mockAuth),
  'firebase/firestore': asModule(mockFirestore),
  '@/services/firebase/firebase': asModule('export const db = {}; export const auth = {};'),
};
register(asModule(`
  const mocks = ${JSON.stringify(mocks)};
  export async function resolve(specifier, context, nextResolve) {
    if (Object.hasOwn(mocks, specifier)) {
      return {url: mocks[specifier], shortCircuit: true};
    }
    if (specifier.startsWith('@/')) {
      return nextResolve(new URL(specifier.slice(2) + '.js', ${JSON.stringify(sourceRoot.href)}).href, context);
    }
    return nextResolve(specifier, context);
  }
`), import.meta.url);

const { configureServices } = await import('../src/services/serviceRuntime.js');
configureServices(await import('../src/services/onlineServices.js'));
const services = await import('../src/services/gameServices.js');
const serviceModules = [
  'authService', 'boardPreparationService', 'coordinateService',
  'deleteTableService', 'finishGameService', 'gameBoardService',
  'gameService', 'joinRequestService', 'leaveTableService',
  'restartTableService', 'tableRoomService', 'tableService',
];

test('el contrato conserva todos los exports públicos y su identidad', async () => {
  const expected = {};
  for (const name of serviceModules) {
    const implementation = await import(`../src/services/firebase/${name}.js`);
    for (const [key, value] of Object.entries(implementation)) {
      assert.ok(!Object.hasOwn(expected, key), `Export duplicado: ${key}`);
      expected[key] = value;
    }
  }
  assert.deepEqual(Object.keys(services).sort(), Object.keys(expected).sort());
  for (const [key, value] of Object.entries(expected)) {
    assert.equal(services[key], value, key);
  }
});

test('las suscripciones siguen devolviendo una función de limpieza síncrona', () => {
  let user;
  const unsubscribeAuth = services.subscribeToAuthState((value) => { user = value; });
  assert.equal(user.uid, 'test');
  assert.equal(typeof unsubscribeAuth, 'function');
  unsubscribeAuth();
  let table;
  const unsubscribeTable = services.subscribeToTable({
    tableCode: 'TEST01', onTableChanged: (value) => { table = value; },
  });
  assert.deepEqual(table, {id: 'TEST01', test: true});
  assert.equal(typeof unsubscribeTable, 'function');
  unsubscribeTable();
});

test('la presentación no importa Firebase directamente y usa exports existentes', () => {
  function walk(dir) {
    for (const entry of readdirSync(dir, {withFileTypes: true})) {
      const path = new URL(entry.name + (entry.isDirectory() ? '/' : ''), dir);
      if (entry.isDirectory()) {
        if (entry.name !== 'services') walk(path);
      } else if (/\.[jt]sx?$/.test(entry.name)) {
        const source = readFileSync(path, 'utf8');
        assert.doesNotMatch(source, /['"](?:firebase\/|[^'"\s]*services\/firebase(?:\/|['"]))/,
          `${path.pathname}: dependencia directa de Firebase`);
        for (const match of source.matchAll(/import\s*\{([^}]+)\}\s*from\s*['"]@\/services\/gameServices['"]/g)) {
          for (const name of match[1].split(',').map((s) => s.trim()).filter(Boolean)) {
            assert.ok(Object.hasOwn(services, name.split(/\s+as\s+/)[0]), `${path.pathname}: ${name}`);
          }
        }
      }
    }
  }
  walk(sourceRoot);
});
