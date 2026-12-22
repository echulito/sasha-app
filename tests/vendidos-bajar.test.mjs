// v345: Productos vendidos se baja en PDF y Excel con lo mismo que está filtrado en pantalla (datos inventados).
import test from 'node:test'; import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const {chromium} = createRequire(import.meta.url)('playwright');
import {servir} from './servidor-estatico.mjs';

test('PDF y Excel de productos vendidos respetan búsqueda y descontinuados, con todos los productos', async () => {
  const b = await chromium.launch(), web = await servir();
  try {
    const page = await (await b.newContext({viewport: {width: 390, height: 844}, serviceWorkers: 'block'})).newPage();
    const errores = []; page.on('pageerror', e => errores.push(e.message));
    await page.goto(web.url + 'index.html');
    const r = await page.evaluate(async () => {
      const items = []; for (let i = 0; i < 130; i++) items.push([String(1000 + i), (i % 2 ? 'JABON ' : 'CREMA ') + i + ' <&>', 2, 2000, 1200, 2000, i === 1 ? 1 : 0]);
      VP.d = {desde: '2026-12-21', hasta: '2026-12-21', items}; VP.q = 'jabon'; VP.ord = ''; VP.desc = ''; VP.ver = 10;
      const inf = vpInforme(), L = await cargarLibPDF(), pdf = await vpPdfBytes(L, inf), x = vpExcelBytes(inf);
      return {n: inf.f.l.length, u: inf.f.tu, nombre: inf.nombre, paginas: (await L.PDFDocument.load(pdf)).getPageCount(), zip: [x[0], x[1]], xml: new TextDecoder().decode(x)};
    });
    assert.equal(r.n, 64); assert.equal(r.u, 128);
    assert.equal(r.nombre, 'Productos vendidos 21-12-2026');
    assert.equal(r.paginas, 2);
    assert.deepEqual(r.zip, [80, 75]);
    assert.ok(r.xml.includes('JABON 129 &lt;&amp;&gt;'), 'están todos, no solo los primeros');
    assert.ok(!r.xml.includes('CREMA ') && !r.xml.includes('>JABON 1 &lt;'), 'sin lo que no coincide ni los descontinuados');
    assert.deepEqual(errores, []);
  } finally { await b.close(); web.cerrar(); }
});
