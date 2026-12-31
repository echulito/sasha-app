// v372: últimas facturas cargadas (Inicio y consultas) y el proveedor en Buscar › Lista.
import test from 'node:test'; import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const {chromium} = createRequire(import.meta.url)('playwright');
import {servir} from './servidor-estatico.mjs';
import {crearECHU, URL_ECHU, TOKEN, DATOS} from './echu-falso.mjs';
let navegador, web;
test.before(async () => { navegador = await chromium.launch(process.env.CHROME ? {executablePath: process.env.CHROME} : {}); web = await servir(); });
test.after(async () => { await navegador?.close(); web?.cerrar(); });
async function abrir(consulta) {
  const ctx = await navegador.newContext({viewport: {width: 390, height: 844}, serviceWorkers: 'block', locale: 'es-AR', timezoneId: 'America/Argentina/Buenos_Aires'});
  const echu = crearECHU();
  await ctx.route(URL_ECHU + '**', r => echu.manejar(r));
  await ctx.addInitScript(([u, t, cq]) => { localStorage.setItem('echu_url', u); localStorage.setItem('echu_token', t); if (cq) localStorage.setItem('echu_modo', 'consulta'); }, [URL_ECHU, TOKEN, consulta]);
  const page = await ctx.newPage(), errores = [];
  page.on('pageerror', e => errores.push(e.message));
  await page.goto(web.url + (consulta ? '?consulta' : ''));
  return {ctx, page, echu, errores};
}
const FAC = [{comp: '0004-00465889 de EMYFA', fin: '31/12 01:05', ok: true}, {comp: '0150-00142537 de RAZ', fin: '30/12 23:10', ok: false}];
const LISTA = {items: [['100', 'PRODUCTO UNO', '779', 2, 0, 1000, 600, 0, 0, 0, 'EMYFA'], ['200', 'PRODUCTO DOS', '', 0, 0, 500, 300, 0, 0, 0, '']], elegidos: 0, fecha: ''};

test('consultas: arriba de Ventas, qué se está cargando y las últimas (cerrado); el proveedor en la lista', async () => {
  DATOS.facturas_civil = {cargando: 'Cargando en Civil 0004-00238776 de DISMA', hechos: 2, total: 9, facturas: FAC};
  DATOS.lista_productos = LISTA;
  const {ctx, page, errores} = await abrir(true);
  await page.getByText('Cargando en Civil 0004-00238776 de DISMA').waitFor();
  assert.equal(await page.getByText('0004-00465889 de EMYFA').isVisible(), false, 'cerrado hasta que se toca');
  await page.getByText('Últimas facturas cargadas').click();
  assert.equal(await page.getByText('0004-00465889 de EMYFA').isVisible(), true);
  assert.match(await page.locator('#cfac').innerText(), /con error/);
  await page.click('#bnav button[data-b="buscar"]');
  await page.click('#bseg button[data-v="lista"]');
  await page.locator('#lxlista .lx[data-c="100"]').waitFor();
  assert.match(await page.locator('#lxlista .lx[data-c="100"]').innerText(), /EMYFA/);
  const x = await page.evaluate(() => lxExcelDatos());
  assert.equal(x.cols.length, x.filas[0].length);
  const i = x.cols.findIndex(c => c.t === 'Proveedor');
  assert.deepEqual(x.filas.map(f => f[i]).sort(), ['', 'EMYFA']);
  assert.deepEqual(errores, []);
  await ctx.close();
});

test('Inicio: la tarjeta del agente tiene las últimas facturas cargadas, cerradas, y no navega al tocarlas', async () => {
  const antes = DATOS.inicio;
  DATOS.inicio = Object.assign({}, antes, {agente: {estado: 'DISPONIBLE', cola: [], facturas: FAC, ultima: null}});
  try {
    const {ctx, page, errores} = await abrir(false);
    await page.getByText('Últimas facturas cargadas').click();
    assert.equal(await page.getByText('0004-00465889 de EMYFA').isVisible(), true);
    assert.equal(await page.locator('#inicio').isVisible(), true);
    assert.deepEqual(errores, []);
    await ctx.close();
  } finally { DATOS.inicio = antes; }
});
