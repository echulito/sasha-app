// v373: devolución por precio mal en góndola: importe y comprobante obligatorios, es error de caja y va al informe (datos inventados).
import test from 'node:test'; import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const {chromium} = createRequire(import.meta.url)('playwright');
import {servir} from './servidor-estatico.mjs';
import {crearECHU, URL_ECHU, TOKEN, DATOS} from './echu-falso.mjs';
import {normalizeState, allTurns, roster, addPriceRefund, refundsFor, dayObservations, operationalAlerts, cashierBalances, closingBalance} from '../cajas/domain.mjs';
import {mergeStates} from '../cajas/state-merge.mjs';

const date = '2026-10-16';
const estado = () => normalizeState({cashiers: [{id: 'a', name: 'Cajera A', active: true}], manual: [], reports: [{type: 'turnClose', date, branch: '01', rows: [{date, branch: '01', box: '0001', batch: '900', cashier: 'Cajera A', opening: 0, cash: 700000, remainder: 0, sales: 1000000, digital: 0, withdrawals: 0, openTime: '09:00', closeTime: '13:00'}]}]});
const recibo = {id: 'a'.repeat(64), mime: 'image/jpeg', name: 'ticket.jpg', start: 1, count: 1};

test('el importe y el comprobante son obligatorios', () => {
  const s = estado(), t = allTurns(s, date)[0];
  assert.throws(() => addPriceRefund(s, t, 0, recibo), /mayor a cero/);
  assert.throws(() => addPriceRefund(s, t, 300000, null), /ticket de observaciones/);
});
test('queda como faltante de la cajera, en observaciones, y da por revisado el cierre solo si lo explica', () => {
  const s = estado(), t = allTurns(s, date)[0];
  const antes = cashierBalances(s, {date})[0].shortage;
  assert.equal(antes, 300000);
  addPriceRefund(s, t, 100000, recibo);   // explica una parte: quedan $2.000, sigue pidiendo revisión
  assert.equal(operationalAlerts(s, date).find(a => a.type === 'closing').reviewed, false);
  addPriceRefund(s, t, 200000, recibo);
  assert.equal(operationalAlerts(s, date).find(a => a.type === 'closing').reviewed, true);
  assert.equal(cashierBalances(s, {date})[0].shortage, antes, 'el faltante no se borra: es error de caja');
  assert.equal(closingBalance(s, t).net, -300000);
  const obs = dayObservations(s, date).filter(o => o.kind === 'gondola');
  assert.equal(obs.length, 2);
  assert.match(obs[0].text, /precio mal en góndola.*se descuenta en la liquidación/);
  assert.equal(refundsFor(s, t).length, 2);
});
test('dos equipos guardando no pierden devoluciones', () => {
  const base = estado(), a = structuredClone(base), b = structuredClone(base);
  addPriceRefund(a, allTurns(a, date)[0], 100000, recibo);
  b.completedDays.push('2026-10-15');
  const m = mergeStates(a, b, base);
  assert.equal((m.state || m).priceRefunds.length, 1);
});
test('en la app: sin foto no deja guardar; con foto guarda y ofrece quitarla', async () => {
  const antes = DATOS.cajas_estado; DATOS.cajas_estado = {state: estado(), revision: 1, sheetUrl: ''};
  const b = await chromium.launch(), web = await servir();
  try {
    const ctx = await b.newContext({viewport: {width: 390, height: 844}, serviceWorkers: 'block'});
    const echu = crearECHU(); await ctx.route(URL_ECHU + '**', r => echu.manejar(r));
    await ctx.addInitScript(([u, t]) => { localStorage.setItem('echu_url', u); localStorage.setItem('echu_token', t); }, [URL_ECHU, TOKEN]);
    const page = await ctx.newPage(); const errores = []; page.on('pageerror', e => errores.push(e.message));
    await page.goto(web.url + 'cajas/index.html');
    await page.waitForSelector('[data-gondola]', {state: 'attached', timeout: 15000});
    const p = page.locator('[data-gondola-turno]').first();
    await p.locator('details').evaluate(d => { d.open = true; });
    await p.locator('[data-gondola-importe]').evaluate(x => { x.value = '3000'; });
    await p.locator('[data-gondola-guardar]').evaluate(x => x.click());
    await page.waitForTimeout(500);
    assert.match(await page.locator('body').textContent(), /Adjuntá la foto o el PDF del ticket de observaciones/);
    assert.equal(echu.pedidos.filter(q => /"accion":"cajas_guardar"/.test(q.cuerpo || '')).length, 0);
    DATOS.cajas_comp_subir = {receipt: recibo};
    await p.locator('[data-gondola-in]').nth(1).setInputFiles({name: 'ticket.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 prueba')});
    await p.locator('[data-gondola-guardar]').evaluate(x => x.click());
    await page.waitForSelector('[data-gondola-quitar]', {state: 'attached', timeout: 15000});
    await page.waitForTimeout(1500);
    const g = echu.pedidos.filter(q => /"accion":"cajas_guardar"/.test(q.cuerpo || '')).map(q => JSON.parse(JSON.parse(q.cuerpo).datos));
    assert.equal(g.at(-1).state.priceRefunds[0].amount, 300000);
    assert.equal(g.at(-1).state.priceRefunds[0].receipt.id, recibo.id);
    assert.deepEqual(errores, []);
  } finally { DATOS.cajas_estado = antes; delete DATOS.cajas_comp_subir; await b.close(); web.cerrar(); }
});
