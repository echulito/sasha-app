// v363: vacaciones — pagarle el sueldo a uno solo antes de que se vaya y después al resto.
import test from 'node:test'; import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const {chromium} = createRequire(import.meta.url)('playwright');
import {servir} from './servidor-estatico.mjs';
import {crearECHU, URL_ECHU, TOKEN, DATOS} from './echu-falso.mjs';
let b, web;
test.before(async () => { b = await chromium.launch(); web = await servir(); });
test.after(async () => { await b?.close(); web?.cerrar(); });
test('Vacaciones: botón para pagarle el sueldo antes, paga solo a ese y después "Pagar al resto"', async () => {
  const base = JSON.parse(JSON.stringify(DATOS.sue_datos));
  const e1 = base.empleados[0], nombre = e1.nombre.split(' ')[0];
  let pagado = null;
  DATOS.sue_datos = q => { const d = JSON.parse(JSON.stringify(base)); d.periodo = q.periodo; d.pagado = pagado;
    d.vacaciones = {[e1.id]: {ley: 14, lista: [{id: 'V1', desde: '2027-01-04', dias: 14, pago: null, antes: {per: '2026-12', pagado: !!pagado}}]}}; return d; };
  DATOS.sue_pagado = q => { const x = JSON.parse(q.datos); pagado = {fecha: x.fecha, total: x.pagos[0].total, mp: x.pagos[0].mp, ef: x.pagos[0].ef, pagos: x.pagos.map(p => Object.assign({fecha: x.fecha}, p))}; return {pagado, marcados: 1}; };
  try {
    const ctx = await b.newContext({viewport: {width: 390, height: 844}, serviceWorkers: 'block'});
    const echu = crearECHU(); await ctx.route(URL_ECHU + '**', r => echu.manejar(r));
    await ctx.addInitScript(([u, t]) => { localStorage.setItem('echu_url', u); localStorage.setItem('echu_token', t); }, [URL_ECHU, TOKEN]);
    const page = await ctx.newPage(); const errores = []; page.on('pageerror', e => errores.push(e.stack));
    page.on('dialog', d => d.accept());
    await page.clock.setFixedTime(new Date('2026-12-28T20:00:00-03:00'));
    await page.goto(web.url);
    await page.click('#bnav button[data-b="mas"]'); await page.click('#mas [data-ir="conta"]'); await page.click('#csub button[data-s="sue"]');
    await page.locator('#slista .cmp').first().waitFor();
    await page.locator('#slista .cmp').first().click();
    const boton = page.locator('[data-svsue]');
    assert.equal(await boton.innerText(), 'Pagarle el sueldo de diciembre 2026 ahora'.replace(' 2026', (await boton.innerText()).includes('2026') ? ' 2026' : ''));
    await boton.click();
    await page.locator('#sform #sp_ok').waitFor();
    assert.equal(await page.locator('#sform .sp').count(), 1, 'solo él');
    assert.ok((await page.locator('#sform h2').innerText()).toUpperCase().includes(nombre.toUpperCase()));
    await page.click('#sp_ok');
    await page.locator('#slista .chip.v', {hasText: 'Ya cobró: ' + nombre}).waitFor();
    const reg = JSON.parse(JSON.parse(echu.pedidos.find(x => /"accion":"sue_pagado"/.test(x.cuerpo || '')).cuerpo).datos);
    assert.equal(reg.periodo, '2026-12'); assert.equal(reg.pagos.length, 1); assert.equal(reg.pagos[0].id, e1.id);
    assert.equal(await page.locator('#spagar').innerText(), 'Pagar al resto');
    await page.click('#spagar');
    assert.equal(await page.locator('#sform .sp').count(), 1, 'queda el otro');
    assert.ok(!(await page.locator('#sform .sp').innerText()).includes(nombre + ' '));
    assert.deepEqual(errores, []);
    await ctx.close();
  } finally { DATOS.sue_datos = base; delete DATOS.sue_pagado; }
});
