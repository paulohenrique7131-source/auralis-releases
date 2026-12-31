import test from 'node:test';
import assert from 'node:assert/strict';
import { conferir, decidir, lerCentral } from './alinhar.mjs';

const h = 'a'.repeat(64);
const releases = [
  { id: 1, tag: 'v1.4.11', codigo: 50, previa: false },
  { id: 2, tag: 'v1.4.16', codigo: 59, previa: true },
  { id: 3, tag: 'v1.4.17', codigo: 60, previa: true },
];
const t = (codigo, nome) => ({ codigo, nome, sha256: h });
const d = (todos, pausadas = [], atual = 'v1.4.11', r = releases) => {
  const p = decidir({ central: { todos, pausadas }, releases: r, atual });
  return p && [p.promover.tag, p.recolher?.tag ?? null];
};

test('liberada para todos vira a atual', () => assert.deepEqual(d(t(60, '1.4.17')), ['v1.4.17', null]));
test('nada liberado para todos não muda nada', () => assert.equal(d(null), null));
test('já é a atual', () => assert.equal(d(t(60, '1.4.17'), [], 'v1.4.17'), null));
test('nunca volta para uma mais velha sem pausa', () => assert.equal(d(t(59, '1.4.16'), [], 'v1.4.17'), null));
test('pausar uma que não é a atual não muda nada', () => assert.equal(d(null, [59]), null));
test('pausada volta para a outra liberada', () => assert.deepEqual(d(t(59, '1.4.16'), [60], 'v1.4.17'), ['v1.4.16', 'v1.4.17']));
test('pausada sem outra liberada volta para a pública anterior, nunca para uma de teste', () => {
  const r = releases.map((x) => (x.codigo === 60 ? { ...x, previa: false } : x));
  assert.deepEqual(d(null, [60], 'v1.4.17', r), ['v1.4.11', 'v1.4.17']);
});
test('liberada sem lançamento público dá erro', () => assert.throws(() => d(t(61, '1.4.18')), /não tem lançamento/));
test('confere arquivo e manifesto', () => {
  const m = { versionCode: 60, versionName: '1.4.17', sha256: h };
  const apk = { state: 'uploaded', digest: `sha256:${h}` };
  conferir(m, apk, t(60, '1.4.17'));
  assert.throws(() => conferir({ ...m, versionCode: 59 }, apk, t(60, '1.4.17')), /código/);
  assert.throws(() => conferir(m, { ...apk, digest: 'sha256:x' }, t(60, '1.4.17')), /APK/);
  assert.throws(() => conferir(m, undefined, t(60, '1.4.17')), /APK/);
});
test('resposta estranha da Central não passa', () => {
  assert.deepEqual(lerCentral({ todos: null, pausadas: [] }), { todos: null, pausadas: [] });
  for (const x of [null, {}, { todos: null }, { todos: { codigo: '60' }, pausadas: [] }]) assert.throws(() => lerCentral(x));
});
