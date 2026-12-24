// v355: "vende X por mes" solo si está medido; si no, lo que vendió cada mes
import {test} from 'node:test';
import assert from 'node:assert';
import {readFileSync} from 'node:fs';
const h = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const vendeTxt = new Function(h.slice(h.indexOf('function vendeTxt('), h.indexOf('function apCantMes(')) + ';return vendeTxt')();
test('venta por mes medida y sin medir', () => {
  assert.equal(vendeTxt(11, true), 'vende 11 u./mes');
  assert.equal(vendeTxt(23, false, [['2026-09', 30], ['2026-10', 15], ['2026-11', 24]]), 'vendió 30 en sep, 15 en oct, 24 en nov (sin medir)');
  assert.equal(vendeTxt(4.5, false), 'vendió 4,5 u./mes en promedio (sin medir)');
  assert.equal(vendeTxt(0, false, []), 'sin ventas medidas');
  assert.equal(vendeTxt(8, undefined), 'vende 8 u./mes');
});
