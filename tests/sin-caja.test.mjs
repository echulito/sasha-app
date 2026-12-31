// v374: "vino, pero no estuvo en caja": presente en la asistencia, sin cierres ni declaraciones (datos inventados).
import test from 'node:test'; import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const {chromium} = createRequire(import.meta.url)('playwright');
import {servir} from './servidor-estatico.mjs';
import {crearECHU, URL_ECHU, TOKEN, DATOS} from './echu-falso.mjs';
import {normalizeState, allTurns, assign, roster, dayStatus, cashierMetrics} from '../cajas/domain.mjs';
import {reconcileTeam} from '../cajas/team-domain.mjs';

const date = '2026-10-16';
const cajeras = [{id: 'a', name: 'Cajera A', shift: 'mañana', start: '09:30', end: '15:30', active: true}, {id: 'b', name: 'Cajera B', shift: 'tarde', start: '15:30', end: '19:30', active: true}];
const fila = box => ({date, branch: '01', box, batch: box, cashier: 'X', opening: 0, cash: 100000, remainder: 0, sales: 100000, digital: 0, withdrawals: 0, openTime: '09:40', closeTime: '19:20'});
const estado = sinCaja => normalizeState({cashiers: structuredClone(cajeras), manual: [], reports: [{type: 'turnClose', date, branch: '01', rows: [fila('0001'), fila('0003')]}],
  attendance: [{date, people: [{...cajeras[0], present: true}, {...cajeras[1], present: true, sinCaja}]}]});

test('con las dos en caja se piden 4 cierres; con una sin caja, 2 y todos de la otra', () => {
  assert.equal(dayStatus(estado(false), date).expected, 4);
  const s = estado(true);
  assert.equal(dayStatus(s, date).expected, 2);
  assert.equal(dayStatus(s, date).complete, true);
  for (const t of allTurns(s, date)) assert.equal(assign(s, t, 'close').id, 'a');
});
test('la que no estuvo en caja no queda como ausente', () => {
  const s = estado(true);
  assert.equal(roster(s, date).find(c => c.id === 'b').present, true);
  assert.equal(cashierMetrics(s, '2026-10').find(c => c.id === 'b').absences, 0);
});
test('un envío por cobertura de la otra no la pasa a ausente', () => {
  const s = estado(true);
  s.teamSubmissions = [{id: 'e1', date, shift: 'cover', cashierId: 'a', cashier: 'Cajera A', absentCashierId: 'b', start: '09:30', end: '19:30', boxes: []}];
  reconcileTeam(s);
  const b = roster(s, date).find(c => c.id === 'b');
  assert.equal(b.present, true); assert.equal(b.sinCaja, true);
});
test('en la app: se tilda, queda presente y se guarda', async () => {
  const antes = DATOS.cajas_estado; DATOS.cajas_estado = {state: estado(false), revision: 1, sheetUrl: ''};
  const nav = await chromium.launch(), web = await servir();
  try {
    const ctx = await nav.newContext({viewport: {width: 390, height: 844}, serviceWorkers: 'block'});
    const echu = crearECHU(); await ctx.route(URL_ECHU + '**', r => echu.manejar(r));
    await ctx.addInitScript(([u, t]) => { localStorage.setItem('echu_url', u); localStorage.setItem('echu_token', t); }, [URL_ECHU, TOKEN]);
    const page = await ctx.newPage(); const errores = []; page.on('pageerror', e => errores.push(e.message));
    await page.goto(web.url + 'cajas/index.html');
    await page.waitForSelector('#attendanceList', {state: 'attached', timeout: 15000});
    await page.waitForTimeout(1000);
    await page.evaluate(d => { const i = document.getElementById('attendanceDate'); i.value = d; i.dispatchEvent(new Event('change')); }, date);
    const fila2 = page.locator('#attendanceList [data-person="b"]');
    await fila2.locator('[type=checkbox]').first().evaluate(x => x.click());   // destildada
    await fila2.locator('[data-sin-caja]').evaluate(x => x.click());           // vino, sin caja: vuelve a presente
    assert.equal(await fila2.locator('[type=checkbox]').first().evaluate(x => x.checked), true);
    await page.locator('#attendanceForm button').evaluate(x => x.click());
    await page.waitForTimeout(2000);
    const g = echu.pedidos.filter(q => /"accion":"cajas_guardar"/.test(q.cuerpo || '')).map(q => JSON.parse(JSON.parse(q.cuerpo).datos));
    const b = g.at(-1).state.attendance.find(x => x.date === date).people.find(c => c.id === 'b');
    assert.equal(b.present, true); assert.equal(b.sinCaja, true);
    assert.deepEqual(errores, []);
  } finally { DATOS.cajas_estado = antes; await nav.close(); web.cerrar(); }
});
