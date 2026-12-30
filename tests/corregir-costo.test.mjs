// v370: al corregir un renglón sin tocar el producto, el costo escrito se guarda (antes se perdía sin avisar).
import test from 'node:test'; import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const {chromium} = createRequire(import.meta.url)('playwright');
import {servir} from './servidor-estatico.mjs';
import {crearECHU, URL_ECHU, TOKEN} from './echu-falso.mjs';
let b, web;
test.before(async () => { b = await chromium.launch(); web = await servir(); });
test.after(async () => { await b?.close(); web?.cerrar(); });
test('corregir un renglón: el costo escrito viaja a ECHU; si no se toca, no', async () => {
  const ctx = await b.newContext({viewport: {width: 390, height: 844}, serviceWorkers: 'block'});
  const echu = crearECHU(); await ctx.route(URL_ECHU + '**', r => echu.manejar(r));
  await ctx.addInitScript(([u, t]) => { localStorage.setItem('echu_url', u); localStorage.setItem('echu_token', t); }, [URL_ECHU, TOKEN]);
  const page = await ctx.newPage(); const errores = []; page.on('pageerror', e => errores.push(e.stack));
  await page.goto(web.url);
  await page.evaluate(() => {
    const f = {id: 'A', comp: 'F A 0001-00000123', fecha: '2026-12-28', proveedor: 'PRUEBA', estado: 'FRENADA', estadoTxt: 'Frenada', frenos: ['1 dudoso'], familia: [], civil: {prov: 'PRUEBA', cod: '1'}, motivo: '', tipo: 'factura',
      renglones: [{n: 1, codigo: '111', unidades: 20, unitSin: 0, unitCon: 0, desc: 'SIN COSTO', cod: '10', prod: 'P', estado: 'DUDOSO', avisos: []},
        {n: 2, codigo: '222', unidades: 2, unitSin: 100, unitCon: 0, desc: 'CON COSTO', cod: '11', prod: 'Q', estado: 'OK', avisos: []}]};
    window.ENVIOS = []; window.F = f;
    window.cPost = (accion, datos) => { window.ENVIOS.push(JSON.parse(datos.datos)); return Promise.resolve(f); };
    FC_LISTA = [f]; FC_HECHAS = []; FC_ABIERTAS.A = true;
    const d = document.createElement('div'); d.id = 'pruebacor'; document.body.prepend(d); fcPintar(d);
  });
  const corregir = async n => {
    const link = page.locator('#pruebacor [data-fccor="' + n + '"]');
    if (!await link.isVisible()) await page.locator('#pruebacor').getByText(/Ver renglones/).click();
    await link.click();
  };
  const guardar = async () => { const antes = await page.evaluate(() => ENVIOS.length); await page.locator('#pruebacor [data-fcagrok]').click(); await page.waitForFunction(x => ENVIOS.length > x, antes); return page.evaluate(() => ENVIOS.at(-1).renglones[0]); };
  await corregir(1); await page.locator('#pruebacor [data-fccosto]').fill('1.292,66');
  assert.deepEqual(await guardar(), {n: 1, codigo: '111', unidades: '20', costo: 1292.66, iva: 'sin'});
  await corregir(2); await page.locator('#pruebacor [data-fcu]').fill('3');
  assert.deepEqual(await guardar(), {n: 2, codigo: '222', unidades: '3'}, 'sin tocar el costo, no se manda');
  await corregir(2); await page.locator('#pruebacor [data-fciva]').selectOption('con');
  assert.equal((await guardar()).iva, 'con');
  assert.deepEqual(errores, []);
  await ctx.close();
});
