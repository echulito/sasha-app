// v369 (ECHU 9.76): "Ya la cargué a mano" exige adjuntar el impreso de Civil (PDF o foto).
import test from 'node:test'; import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const {chromium} = createRequire(import.meta.url)('playwright');
import {servir} from './servidor-estatico.mjs';
import {crearECHU, URL_ECHU, TOKEN} from './echu-falso.mjs';
let b, web;
test.before(async () => { b = await chromium.launch(); web = await servir(); });
test.after(async () => { await b?.close(); web?.cerrar(); });
test('cargada a mano: sin el impreso no se marca; con el PDF o la foto se manda a ECHU', async () => {
  const ctx = await b.newContext({viewport: {width: 390, height: 844}, serviceWorkers: 'block'});
  const echu = crearECHU(); await ctx.route(URL_ECHU + '**', r => echu.manejar(r));
  await ctx.addInitScript(([u, t]) => { localStorage.setItem('echu_url', u); localStorage.setItem('echu_token', t); }, [URL_ECHU, TOKEN]);
  const page = await ctx.newPage(); const errores = []; page.on('pageerror', e => errores.push(e.stack));
  await page.goto(web.url);
  await page.evaluate(() => {
    const base = {comp: 'F A 0001-00000123', fecha: '2026-12-28', proveedor: 'PROVEEDOR DE PRUEBA', renglones: [], frenos: [], familia: [], civil: null, motivo: ''};
    window.ENVIOS = [];
    window.cPost = (accion, datos) => { window.ENVIOS.push({accion, datos}); return Promise.resolve(Object.assign({}, base, {id: datos.id, estado: 'CONTROLADA', estadoTxt: 'Cargada', aceptaImpreso: false, impreso: 'x', pdfUrl: 'https://drive/x', motivo: 'Cargada a mano en Civil (con el impreso).'})); };
    FC_LISTA = [Object.assign({}, base, {id: 'A', estado: 'FRENADA', estadoTxt: 'Frenada', aceptaImpreso: true}),
      Object.assign({}, base, {id: 'B', estado: 'YA_CARGADA', estadoTxt: 'Ya estaba cargada en Civil', aceptaImpreso: true, faltaImpreso: true})];
    FC_HECHAS = [];
    const d = document.createElement('div'); d.id = 'pruebaimp'; document.body.prepend(d); fcPintar(d);
  });
  const a = page.locator('#pruebaimp [data-fcid="A"]'), bb = page.locator('#pruebaimp [data-fcid="B"]');
  assert.equal(await a.locator('[data-fcdesc]').count(), 0, 'ya no se puede marcar sin impreso');
  assert.equal(await a.locator('[data-fcimpbox]').isVisible(), false);
  assert.equal(await bb.locator('[data-fcimpbox]').isVisible(), true, 'la detectada sola lo pide abierto');
  assert.match(await bb.innerText(), /Falta el impreso de Civil/);
  await a.locator('[data-fcamano]').click();
  assert.match(await a.locator('[data-fcimpbox]').innerText(), /obligatorio[\s\S]*INGRESO FACTURA/);
  assert.equal(await page.evaluate(() => ENVIOS.length), 0, 'tocar el botón no marca nada');
  if (process.env.FOTO) await page.locator('#pruebaimp').screenshot({path: process.env.FOTO});
  await a.locator('input[data-fcimp][multiple]').setInputFiles({name: 'ingreso.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 prueba')});
  await page.waitForFunction(() => ENVIOS.length === 1);
  const e = await page.evaluate(() => ENVIOS[0]);
  assert.equal(e.accion, 'fciv_amano'); assert.equal(e.datos.id, 'A'); assert.equal(e.datos.mime, 'application/pdf'); assert.match(e.datos.imagen, /^data:application\/pdf;base64,/);
  await page.waitForFunction(() => !FC_LISTA.some(f => f.id === 'A') && FC_HECHAS.some(f => f.id === 'A'));
  // fotos de dos hojas: van juntas en una sola imagen
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP8z8DAwMDAxAADDAxIAAAWJAEDb8Sr6QAAAABJRU5ErkJggg==', 'base64');
  await bb.locator('input[data-fcimp][multiple]').setInputFiles([{name: '1.png', mimeType: 'image/png', buffer: png}, {name: '2.png', mimeType: 'image/png', buffer: png}]);
  await page.waitForFunction(() => ENVIOS.length === 2);
  assert.equal(await page.evaluate(() => ENVIOS[1].datos.mime), 'image/jpeg');
  assert.deepEqual(errores, []);
  await ctx.close();
});
test('v377: si el impreso no se lee se guarda igual; la nota de crédito se aplica desde la tarjeta', async () => {
  const ctx = await b.newContext({viewport: {width: 390, height: 844}, serviceWorkers: 'block'});
  const echu = crearECHU(); await ctx.route(URL_ECHU + '**', r => echu.manejar(r));
  await ctx.addInitScript(([u, t]) => { localStorage.setItem('echu_url', u); localStorage.setItem('echu_token', t); }, [URL_ECHU, TOKEN]);
  const page = await ctx.newPage(); const errores = []; page.on('pageerror', e => errores.push(e.stack));
  await page.goto(web.url);
  await page.evaluate(() => {
    const base = {comp: 'F A 0001-00000123', fecha: '2026-12-28', proveedor: 'PROVEEDOR DE PRUEBA', renglones: [], frenos: [], familia: [], civil: {prov: 'X'}, motivo: '', aceptaImpreso: true};
    window.ENVIOS = [];
    window.cPost = (accion, datos) => { window.ENVIOS.push({accion, datos});
      if (accion === 'fciv_amano' && !datos.igual) return Promise.reject(new Error('Falta el final del impreso.'));
      if (accion === 'fciv_nc') return Promise.resolve(Object.assign({}, base, {id: 'C', estado: 'LISTA', estadoTxt: 'Lista', nc: {numero: '00001-00000005', neto: 1000, aplicada: true}}));
      return Promise.resolve(Object.assign({}, base, {id: datos.id, estado: 'YA_CARGADA', estadoTxt: 'Cargada', aceptaImpreso: false})); };
    FC_LISTA = [Object.assign({}, base, {id: 'A', estado: 'FRENADA', estadoTxt: 'Frenada'}),
      Object.assign({}, base, {id: 'C', estado: 'LISTA', estadoTxt: 'Lista', ncPosible: {id: 'N1', numero: '00001-00000005', neto: 1000}})];
    FC_HECHAS = [];
    const d = document.createElement('div'); d.id = 'pruebaimp'; document.body.prepend(d); fcPintar(d);
  });
  const a = page.locator('#pruebaimp [data-fcid="A"]'), cc = page.locator('#pruebaimp [data-fcid="C"]');
  await a.locator('[data-fcamano]').click();
  await a.locator('input[data-fcimp][multiple]').setInputFiles({name: 'i.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 prueba')});
  await a.locator('[data-fcigual]').click();
  await page.waitForFunction(() => ENVIOS.length === 2);
  assert.equal(await page.evaluate(() => ENVIOS[1].datos.igual), '1');
  await page.waitForFunction(() => FC_HECHAS.some(f => f.id === 'A'));
  await page.evaluate(() => { FC_ABIERTAS.C = true; fcPintar(document.getElementById('pruebaimp')); });
  await cc.locator('[data-fcnc]').click();
  await cc.locator('[data-fcncq]').waitFor({state: 'attached'});
  assert.deepEqual(await page.evaluate(() => JSON.parse(ENVIOS[2].datos.datos)), {id: 'C', nc: 'N1'});
  assert.deepEqual(errores, []);
  await ctx.close();
});
test('v378: volver a adjuntar la factura no pregunta nada (lo corregido a mano se conserva)', async () => {
  const ctx = await b.newContext({viewport: {width: 390, height: 844}, serviceWorkers: 'block'});
  const echu = crearECHU(); await ctx.route(URL_ECHU + '**', r => echu.manejar(r));
  await ctx.addInitScript(([u, t]) => { localStorage.setItem('echu_url', u); localStorage.setItem('echu_token', t); }, [URL_ECHU, TOKEN]);
  const page = await ctx.newPage(); let dialogos = 0; page.on('dialog', d => { dialogos++; d.dismiss(); });
  await page.goto(web.url);
  await page.evaluate(() => {
    const f = {id: 'A', comp: 'F A 1', proveedor: 'PRUEBA', estado: 'FRENADA', estadoTxt: 'Frenada', renglones: [{n: 1, codigo: '1', unidades: 1, cant: 1, desc: 'X', avisos: [], estado: 'OK'}], frenos: [], familia: [], civil: {prov: 'X'}, motivo: '', aceptaFoto: true, conservaMano: true};
    window.ENVIOS = []; window.cPost = (accion) => { window.ENVIOS.push(accion); return Promise.resolve(f); };
    FC_LISTA = [f]; FC_HECHAS = []; FC_ABIERTAS.A = true;
    const d = document.createElement('div'); d.id = 'pruebafoto'; document.body.prepend(d); fcPintar(d);
  });
  await page.locator('#pruebafoto input[data-fcfoto][accept*="pdf"]').setInputFiles({name: 'f.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 prueba')});
  await page.waitForFunction(() => ENVIOS.length === 1);
  assert.deepEqual([await page.evaluate(() => ENVIOS[0]), dialogos], ['fciv_foto', 0]);
  await ctx.close();
});
