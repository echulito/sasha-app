// v364: cada compra de la ficha dice el proveedor; vacaciones en el Inicio, cerradas.
import test from 'node:test'; import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const fn = n => { const i = html.indexOf('function ' + n + '('); let d = 0; for (let k = html.indexOf('{', i); ; k++) { if (html[k] === '{') d++; else if (html[k] === '}' && !--d) return html.slice(i, k + 1); } };
const c = {esc: String, $$: String, pesos2: n => '$ ' + n, cmpDias: n => n + ' días', INI_ABIERTOS: {}};
vm.createContext(c); vm.runInContext(fn('fichaCompras') + fn('iniVacaciones'), c);
test('toda compra muestra el proveedor, con y sin costo', () => {
  const h = c.fichaCompras([
    {fecha: '21/12/26', cantidad: 3, costo: 7794.35, costoDe: 'sistema', prov: 'DOAN MAYORISTA', primera: 1, agotar: null, vendidas: 2, dias: 7},
    {fecha: '18/12/26', cantidad: 1, costo: 100, costoDe: 'factura', prov: 'EMYFA', primera: 1, agotar: 2},
    {fecha: '01/09/26', cantidad: 2, prov: 'TORNADO', primera: 25, agotar: 37}]);
  assert.equal((h.match(/cmpprov/g) || []).length, 3);
  for (const t of ['>DOAN MAYORISTA<', '>factura EMYFA<', '>TORNADO<']) assert.ok(h.includes(t), t);
  assert.ok(c.fichaCompras([{fecha: '01/09/26', cantidad: 2, prov: 'TORNADO', primera: 1, agotar: 2}]).includes('>TORNADO<'));
});
test('vacaciones en el Inicio: una línea cerrada', () => {
  assert.equal(c.iniVacaciones([]), ''); assert.equal(c.iniVacaciones(undefined), '');
  const h = c.iniVacaciones([{nombre: 'Adrián', desde: '2027-01-04', hasta: '2027-01-17', faltan: 7, enCurso: false}]);
  assert.ok(h.includes('Vacaciones · Adrián en 7 días')); assert.ok(h.includes('4/1 al 17/1'));
  assert.ok(!/<details[^>]* open/.test(h), 'cerrada');
  assert.ok(c.iniVacaciones([{nombre: 'A', desde: '2027-01-04', hasta: '2027-01-17', faltan: 0, enCurso: true}, {nombre: 'B', desde: '2027-02-01', hasta: '2027-02-14', faltan: 30}]).includes('A de vacaciones (+1)'));
});
