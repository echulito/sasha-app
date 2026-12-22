// v344: agregar desde la app un alivio que la cajera no registró (datos inventados).
import test from 'node:test'; import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const {chromium} = createRequire(import.meta.url)('playwright');
import {servir} from './servidor-estatico.mjs';
import {crearECHU, URL_ECHU, TOKEN, DATOS} from './echu-falso.mjs';
import {normalizeState, allTurns, effectiveTurn} from '../cajas/domain.mjs';

test('opción "Agregar un alivio que NO se registró": se suma al turno sin pedir el importe equivocado ni foto', async () => {
  const date = '2026-10-16';
  const st = normalizeState({manual: [], reports: [{type: 'turnClose', date, branch: '01', rows: [{date, branch: '01', box: '0003', batch: '900', cashier: 'Cajera A', opening: 0, cash: 100000, remainder: 0, sales: 1000000, digital: 0, credits: 0, withdrawals: 0, closingWithdrawal: 0, expenses: [], openTime: '09:30', closeTime: '15:30'}]}]});
  const antes = DATOS.cajas_estado; DATOS.cajas_estado = {state: st, revision: 1, sheetUrl: ''};
  const b = await chromium.launch(), web = await servir();
  try {
    const ctx = await b.newContext({viewport: {width: 390, height: 844}, serviceWorkers: 'block'});
    const echu = crearECHU(); await ctx.route(URL_ECHU + '**', r => echu.manejar(r));
    await ctx.addInitScript(([u, t]) => { localStorage.setItem('echu_url', u); localStorage.setItem('echu_token', t); }, [URL_ECHU, TOKEN]);
    const page = await ctx.newPage(); const errores = []; page.on('pageerror', e => errores.push(e.message));
    await page.goto(web.url + 'cajas/index.html');
    await page.waitForSelector('[data-correction-widget]', {state: 'attached', timeout: 15000});
    await page.evaluate(() => { const w = document.querySelector('[data-correction-widget]'); for (let d = w.parentElement; d; d = d.parentElement) if (d.tagName === 'DETAILS') d.open = true; });
    const w = page.locator('[data-correction-widget]').first();
    await w.locator('[data-correction-open]').evaluate(x => x.click());
    const valor = await w.locator('[data-correction-target] option', {hasText: 'NO se registró'}).getAttribute('value');
    await w.locator('[data-correction-target]').evaluate((s, v) => { s.value = v; s.dispatchEvent(new Event('change')); }, valor);
    assert.equal(await w.locator('[data-relief-original]').evaluate(x => x.hidden), true);
    await w.locator('[data-correction-amount]').evaluate(x => { x.value = '50000'; });
    await w.locator('[data-correction-save]').evaluate(x => x.click());
    await page.waitForTimeout(1500);
    const g = echu.pedidos.filter(p => /"accion":"cajas_guardar"/.test(p.cuerpo || '')).map(p => JSON.parse(JSON.parse(p.cuerpo).datos));
    assert.ok(g.length, 'guarda');
    const s = normalizeState(g[g.length - 1].state);
    assert.equal(effectiveTurn(s, allTurns(s, date)[0]).withdrawals, 5000000);
    assert.match(s.closingCorrections[0].note, /^Alivio no registrado/);
    assert.deepEqual(errores, []);
  } finally { await b.close(); web.cerrar(); DATOS.cajas_estado = antes; }
});
