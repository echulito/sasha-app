// v362: "Llegó" (modelo A) al subir una factura o remito de compra: por defecto hoy, se puede cambiar y viaja a ECHU.
import test from 'node:test'; import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const {chromium} = createRequire(import.meta.url)('playwright');
import {servir} from './servidor-estatico.mjs';
import {crearECHU, URL_ECHU, TOKEN, DATOS} from './echu-falso.mjs';
DATOS.conta_guardar = p => ({comprobante: Object.assign(JSON.parse(p.datos), {id: 'N1', periodo: '2026-12', estado: 'ok'})});
let b, web;
test.before(async () => { b = await chromium.launch(); web = await servir(); });
test.after(async () => { await b?.close(); web?.cerrar(); });
test('Llegó: hoy por defecto, se cambia, se guarda; no aparece en ventas, cierre Z ni "ni mercadería ni gasto"', async () => {
  const ctx = await b.newContext({viewport: {width: 390, height: 844}, serviceWorkers: 'block'});
  const echu = crearECHU(); await ctx.route(URL_ECHU + '**', r => echu.manejar(r));
  await ctx.addInitScript(([u, t]) => { localStorage.setItem('echu_url', u); localStorage.setItem('echu_token', t); }, [URL_ECHU, TOKEN]);
  const page = await ctx.newPage(); const errores = []; page.on('pageerror', e => errores.push(e.stack));
  await page.goto(web.url);
  await page.click('#bnav button[data-b="mas"]'); await page.click('#mas [data-ir="conta"]'); await page.click('#csub button[data-s="iva"]');
  await page.locator('#ctiles .card').nth(3).waitFor(); await page.waitForTimeout(800);
  const hoy = await page.evaluate(() => lHoy());
  const abrir = (datos, nuevo = true) => page.evaluate(([d, n]) => { CT.form = {nuevo: n, datos: d}; cForm(); }, [datos, nuevo]);
  const base = {tipo: 'factura', letra: 'A', lado: 'compra', fecha: '2026-12-26', numero: '12', pv: '0021', nombre: 'UPA', total: 1000};
  await abrir(base);
  assert.equal(await page.inputValue('#cf_llego'), hoy);
  assert.equal(await page.getAttribute('#cf_llego', 'max'), hoy);
  // modelo A: al lado de la fecha de la factura
  const [f, l] = await page.evaluate(() => ['cf_fecha', 'cf_llego'].map(i => { const r = document.getElementById(i).getBoundingClientRect(); return {x: r.x, y: r.y}; }));
  assert.ok(Math.abs(f.y - l.y) < 4 && l.x > f.x, 'en la misma línea ' + JSON.stringify([f, l]));
  await page.fill('#cf_llego', '2026-12-27');
  await page.selectOption('#cf_letra', 'B');   // se vuelve a dibujar: no se pierde
  assert.equal(await page.inputValue('#cf_llego'), '2026-12-27');
  await page.click('#cf_guardar'); await page.waitForTimeout(500);
  const q = echu.pedidos.filter(x => /conta_guardar/.test(x.cuerpo || '')).pop();
  assert.equal(JSON.parse(JSON.parse(q.cuerpo).datos).llego, '2026-12-27');
  await abrir({...base, tipo: 'remito', letra: 'R'}); assert.equal(await page.inputValue('#cf_llego'), hoy);
  assert.ok(await page.locator('#cf_total').count(), 'el remito conserva su importe');
  await abrir({...base, creado: '22/12/2026 18:00'}, false); assert.equal(await page.inputValue('#cf_llego'), '2026-12-22', 'ya guardada: el día que se subió');
  for (const d of [{...base, lado: 'venta'}, {...base, tipo: 'cierre_z'}, {...base, tipo: 'nota_credito'}, {...base, ajena: true}]) {
    await abrir(d); assert.equal(await page.locator('#cf_llego').count(), 0, JSON.stringify([d.tipo, d.lado, d.ajena]));
    assert.equal(await page.locator('#cf_fecha').count(), 1);
  }
  assert.deepEqual(errores, []);
  await ctx.close();
});
