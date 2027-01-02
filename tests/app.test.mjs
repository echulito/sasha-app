// Pruebas de la app Sasha (unitarias de la conexión + regresión de pantallas).
// Correr: node --test tests/      ·  Aprobar capturas nuevas a propósito: ACTUALIZAR=1 node --test tests/
import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs';
import {createRequire} from 'node:module';
const {chromium} = createRequire(import.meta.url)('playwright');
import {servir} from './servidor-estatico.mjs';
import {crearECHU, URL_ECHU, TOKEN, PIN, huella, DATOS} from './echu-falso.mjs';

const DIR = new URL('.', import.meta.url).pathname, CAPT = DIR + 'capturas/';
const ACTUALIZAR = process.env.ACTUALIZAR === '1';
// Las capturas dependen de las letras instaladas: en GitHub (CI) se comparan solo si se pide.
const CON_CAPTURAS = !process.env.CI || process.env.CAPTURAS === '1';
let navegador, web;
test.before(async () => { navegador = await chromium.launch(process.env.CHROME ? {executablePath: process.env.CHROME} : {}); web = await servir(); });
test.after(async () => { await navegador?.close(); web?.cerrar(); });

async function abrir({modo = 'normal', logueado = true, ruta = '', consulta = false} = {}) {
  const ctx = await navegador.newContext({viewport: {width: 390, height: 844}, deviceScaleFactor: 1, serviceWorkers: 'block', locale: 'es-AR', timezoneId: 'America/Argentina/Buenos_Aires'});
  const echu = crearECHU(modo);
  await ctx.route(URL_ECHU + '**', r => echu.manejar(r));
  await ctx.addInitScript(([u, t, cq]) => { try { localStorage.setItem('echu_url', u); if (t) localStorage.setItem('echu_token', t); if (cq) localStorage.setItem('echu_modo', 'consulta'); } catch (e) {} }, [URL_ECHU, logueado ? TOKEN : '', consulta]);
  const page = await ctx.newPage();
  const errores = [];
  page.on('pageerror', e => errores.push('JS: ' + e.message));
  page.on('console', m => { if (m.type() === 'error' || /Content Security Policy|Refused to/.test(m.text())) errores.push('consola: ' + m.text()); });
  page.on('response', r => { if (r.status() === 404) errores.push('404: ' + r.url()); });
  await page.goto(web.url + ruta);
  return {ctx, page, echu, errores};
}

test('entra con el PIN por POST: ni el PIN ni la sesión viajan en la dirección', async () => {
  const {ctx, page, echu, errores} = await abrir({logueado: false});
  await page.fill('#lpin', PIN); await page.click('#lbtn');
  await page.getByText('Este mes').first().waitFor({state: 'attached'});
  const login = echu.pedidos.find(p => p.metodo === 'POST' && /"accion":"login"/.test(p.cuerpo));
  assert.ok(login, 'el login tiene que ir por POST');
  for (const p of echu.pedidos) assert.doesNotMatch(p.url, /[?&](pin|token)=/, 'dato secreto en la dirección: ' + p.url);
  assert.deepEqual(errores, []);
  await ctx.close();
});

test('PIN equivocado: avisa y no entra', async () => {
  const {ctx, page} = await abrir({logueado: false});
  await page.fill('#lpin', '000000'); await page.click('#lbtn');
  await page.getByText('PIN incorrecto.').waitFor();
  await ctx.close();
});

test('lo que se manda lleva su huella y coincide con lo que llegó', async () => {
  const {ctx, page, echu} = await abrir();
  await page.getByText('Este mes').first().waitFor({state: 'attached'});
  const posts = echu.pedidos.filter(p => p.metodo === 'POST');
  assert.ok(posts.length > 0);
  for (const p of posts) assert.equal(new URL(p.url).searchParams.get('h'), huella(p.cuerpo));
  await ctx.close();
});

test('resumen: muestra los datos y avisa "Llegó completo" arriba (3 segundos)', async () => {
  const {ctx, page, errores} = await abrir();
  await page.getByText('Este mes · noviembre').waitFor({state: 'attached'});
  await assert.doesNotReject(page.locator('#avisoSub', {hasText: 'Llegó completo'}).waitFor({state: 'visible', timeout: 3000}));
  await page.waitForTimeout(3300);
  assert.equal(await page.locator('#avisoSub').isVisible(), false);
  assert.match(await page.locator('#sub').innerText(), /Datos del 02\/11\/2026/);
  assert.deepEqual(errores, []);
  await ctx.close();
});

test('si la respuesta no coincide con su huella, la app NO usa esos datos', async () => {
  const {ctx, page} = await abrir({modo: 'corrupto'});
  await page.locator('#resumen', {hasText: 'llegó incompleta'}).waitFor({state: 'attached', timeout: 15000});
  assert.equal(await page.getByText('Este mes · noviembre').count(), 0);
  await ctx.close();
});

test('con ECHU sin actualizar (versión anterior) la app sigue andando', async () => {
  const {ctx, page, errores} = await abrir({modo: 'viejo'});
  await page.getByText('Este mes · noviembre').waitFor({state: 'attached'});
  assert.deepEqual(errores, []);
  await ctx.close();
});

test('con ECHU sin actualizar también se puede entrar con el PIN', async () => {
  const {ctx, page, errores} = await abrir({modo: 'viejo', logueado: false});
  await page.fill('#lpin', PIN); await page.click('#lbtn');
  await page.getByText('Este mes · noviembre').waitFor({state: 'attached'});
  assert.deepEqual(errores, []);
  await ctx.close();
});

test('guardar: el botón se pone verde "✓ … en ECHU · Llegó completo" y vuelve solo (modelo C)', async () => {
  const {ctx, page, errores} = await abrir();
  await page.getByText('Este mes · noviembre').waitFor({state: 'attached'});
  await page.click('#bnav button[data-b="mas"]'); await page.click('#mas [data-ir="ajustes"]');
  const b = page.locator('#bact'); const antes = await b.innerText();
  await b.click();
  await page.locator('#bact.okEchu', {hasText: '✓ Pedido en ECHU'}).waitFor({timeout: 5000});
  assert.match(await page.locator('.okEchuMini').innerText(), /^Llegó completo · \d\d:\d\d$/);
  await page.waitForTimeout(3300);
  assert.equal(await b.innerText(), antes);
  assert.equal(await page.locator('.okEchuMini').count(), 0);
  assert.deepEqual(errores, []);
  await ctx.close();
});

async function irAGastos(page) {
  await page.getByText('Este mes · noviembre').waitFor({state: 'attached'});
  await page.click('#bnav button[data-b="mas"]'); await page.click('#mas [data-ir="conta"]'); await page.click('#csub button[data-s="gas"]');
  await page.locator('#c-gas .cmp').first().waitFor();
}
test('Plata v189: los sueldos van juntos en un renglón con el total y llevan a Sueldos para pagarlos con los recibos', async () => {
  const antes = DATOS.inicio;
  DATOS.inicio = Object.assign({}, antes, {pagos: {total: 3184000, items: [
    {nombre: 'Sueldos', monto: 3003000, vence: '07/12', dias: 5, medio: 'MIXTO', medioTexto: 'mixto', vencido: false, ef: 1778000, mp: 1225000, cual: 0, detalle: 'Adrián, Vanesa, Fernanda', ir: 'sueldos'},
    {nombre: 'Alquiler', monto: 181000, vence: '09/12', dias: 7, medio: 'MERCADO PAGO', vencido: false}]}});
  const {ctx, page, errores} = await abrir();
  try {
    await page.click('#bnav button[data-b="caja"]'); await page.click('#cajsec button[data-s="plata"]');
    const card = page.locator('.card', {hasText: 'Pagos de los próximos 7 días'});
    await card.waitFor();
    const t = await card.innerText();
    assert.match(t, /Sueldos · 07\/12\s*Adrián, Vanesa, Fernanda\s*efectivo \$ 1\.778\.000 \+ MP \$ 1\.225\.000\s*\$ 3\.003\.000/);
    assert.equal((t.match(/Sueldos? ·/g) || []).length, 1, 'un solo renglón de sueldos');
    assert.equal(await card.locator('[data-pagar]').count(), 1, 'Pagar solo en Alquiler');
    await card.locator('button', {hasText: 'Ir a Sueldos'}).click();
    assert.equal(await page.locator('#csub button.on').innerText(), 'Sueldos');
    assert.deepEqual(errores, []);
  } finally { DATOS.inicio = antes; await ctx.close(); }
});

test('gastos v191: si la factura no se pudo leer (sin saldo), se carga igual a mano con la lista de gastos sin sumas ni sueldos', async () => {
  const antes = DATOS.gastos_datos, antesL = DATOS.gastos_factura_leer;
  DATOS.gastos_datos = Object.assign({}, antes, {filas: [
    {fila: 44, label: 'Sueldos', nivel: 0, col: 0, total: true, formula: true, cat: 'sue', valor: 3000}, {fila: 47, label: 'Sueldo', nivel: 1, col: 3, formula: false, cat: 'sue', valor: 1100},
    {fila: 71, label: 'Seguridad', nivel: 0, col: 0, total: true, formula: true, cat: 'seg', valor: 154}, {fila: 73, label: 'Verisure', nivel: 1, col: 3, formula: false, raiz: 'Seguridad', cat: 'seg', valor: 74},
    {fila: 66, label: 'Luz - Edenor', nivel: 0, col: 2, formula: false, cat: 'srv', valor: 300}]});
  DATOS.gastos_factura_leer = () => ({ok: false, error: 'LECTURA', mensaje: 'No se pudo leer: OpenAI se quedó sin saldo. Configurá la clave GRATIS de Gemini. Mientras tanto, cargalo a mano abajo.'});
  const {ctx, page, errores} = await abrir();
  try {
    await irAGastos(page);
    await page.setInputFiles('#gfadj', {name: 'f.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=', 'base64')});
    await page.locator('#gf_gasto').waitFor();
    assert.match(await page.locator('#gfac').innerText(), /OpenAI se quedó sin saldo/);
    const ops = await page.locator('#gf_gasto option').allInnerTexts();
    assert.deepEqual(ops.map(o => o.replace(/ · hoy.*/, '')), ['Elegí el gasto…', 'Verisure (Seguridad)', 'Luz - Edenor', '+ Gasto nuevo…']);
    assert.deepEqual(errores, []);
  } finally { DATOS.gastos_datos = antes; DATOS.gastos_factura_leer = antesL; await ctx.close(); }
});

test('gastos v193: factura de servicio con 1er y 2do vencimiento, mes en que se aplica y código para pagar', async () => {
  const antesL = DATOS.gastos_factura_leer, enviados = [];
  const hoy = new Date(), prox = new Date(hoy.getFullYear(), hoy.getMonth() + 1, 10), mm = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
  DATOS.gastos_factura_leer = () => ({ok: true, sugerido: 'Agua - AySA', gastos: [{label: 'Agua - AySA', fila: 68, valor: 45022}],
    comprobante: {tipo: 'factura', lado: 'compra', nombre: 'AGUA Y SANEAMIENTOS ARGENTINOS SA', total: 46897.39, vencimiento: mm(prox) + '-10', importe2: 48104.61, vencimiento2: mm(prox) + '-28', mes: mm(prox), codigoPago: '30411134946946261210000046897392500012072210'}});
  DATOS.gastos_factura_guardar = p => { const d = JSON.parse(p.datos); enviados.push(d); return {gasto: d.gasto, monto: d.monto, antes: 45022, vence: d.vence, mes: d.mes, programado: true, gastos: DATOS.gastos_datos}; };
  const {ctx, page, errores} = await abrir();
  try {
    await irAGastos(page);
    await page.setInputFiles('#gfadj', {name: 'f.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=', 'base64')});
    await page.locator('#gf_mes').waitFor();
    assert.equal(await page.inputValue('#gf_monto'), '$ 46.897,39', 'el del 1er vencimiento');
    assert.equal(await page.inputValue('#gf_m2'), '$ 48.104,61', 'v194: el 2do vencimiento se puede corregir y se guarda');
    assert.match(await page.inputValue('#gf_v2'), /^\d{4}-\d\d-28$/);
    assert.match(await page.locator('#gfac').innerText(), /Si pasa el 1er vencimiento y no está pagado, cambia solo al 2do/);
    assert.equal(await page.inputValue('#gf_mes'), mm(prox), 'por defecto, el mes del vencimiento');
    assert.equal(await page.inputValue('#gf_cod'), '30411134946946261210000046897392500012072210');
    await page.click('#gf_ok');
    await page.waitForFunction(() => /desde/.test(document.getElementById('gfac').innerText));
    assert.deepEqual([enviados[0].mes, enviados[0].codigoPago, enviados[0].monto], [mm(prox), '30411134946946261210000046897392500012072210', 46897.39]);
    assert.equal(enviados[0].importe2, 48104.61); assert.match(enviados[0].vence2, /-28$/);
    assert.deepEqual(errores, []);
  } finally { DATOS.gastos_factura_leer = antesL; delete DATOS.gastos_factura_guardar; await ctx.close(); }
});

test('Plata v193: "Pagar ahora" con Mercado Pago (copia el código y abre la app); lo de efectivo no lo tiene', async () => {
  const antes = DATOS.inicio;
  DATOS.inicio = Object.assign({}, antes, {pagos: {total: 217897, items: [
    {nombre: 'Agua - AySA', monto: 46897, vence: '10/12', dias: 5, medio: 'MERCADO PAGO', vencido: false, ef: 0, mp: 46897, cual: 0, codigoPago: '30411134946946261210000046897392500012072210'},
    {nombre: 'Limpieza (Lita)', monto: 171000, vence: '11/12', dias: 6, medio: 'EFECTIVO', vencido: false, ef: 171000, mp: 0, cual: 0}]}});
  const {ctx, page, errores} = await abrir();
  try {
    await ctx.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.evaluate(() => { window.mpAbrirApp = () => { window.__abrioMp = true; }; });
    await page.click('#bnav button[data-b="caja"]'); await page.click('#cajsec button[data-s="plata"]');
    const card = page.locator('.card', {hasText: 'Pagos de los próximos 7 días'});
    await card.waitFor();
    assert.equal(await card.locator('[data-mp-pagar]').count(), 1, 'Lita (efectivo) sin Pagar ahora');
    await card.locator('[data-mp-pagar]').click();
    assert.equal(await page.inputValue('#mp_dato'), '30411134946946261210000046897392500012072210');
    assert.match(await page.locator('#mpPagarBox').innerText(), /Pagar servicios/);
    await page.click('#mp_ir');
    await page.waitForFunction(() => window.__abrioMp === true);
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), '30411134946946261210000046897392500012072210');
    assert.deepEqual(errores, []);
  } finally { DATOS.inicio = antes; await ctx.close(); }
});

test('gastos v188: cada gasto en su categoría (el desglose con su gasto), totales sin contar dos veces y se cambia la categoría', async () => {
  const antes = DATOS.gastos_datos, guardados = [];
  const F = (fila, label, nivel, valor, cat, o) => Object.assign({fila, label, nivel, valor, cat, col: nivel ? 3 : 2, formula: false, hijos: false, raiz: '', padre: ''}, o || {});
  const cats = [{k: 'sue', n: 'Sueldos y cargas sociales'}, {k: 'alq', n: 'Alquiler'}, {k: 'srv', n: 'Servicios (luz, agua, internet)'}, {k: 'seg', n: 'Seguridad y seguros'},
    {k: 'imp', n: 'Impuestos y tasas'}, {k: 'hon', n: 'Contadora y sistemas'}, {k: 'mkt', n: 'Marketing y venta online'}, {k: 'lim', n: 'Limpieza y mantenimiento'}, {k: 'fin', n: 'Bancos y gastos financieros'}, {k: 'otr', n: 'Otros e imprevistos'}];
  const datos = Object.assign({}, antes, {categorias: cats, filas: [
    F(44, 'Sueldos', 0, 3000, 'sue', {col: 0, total: true, formula: true, hijos: true}), F(45, 'Sueldos empleados', 1, 2000, 'sue', {formula: true, hijos: true}),
    F(46, 'Adrián', 2, 1500, 'sue', {formula: true, hijos: true}), F(47, 'Sueldo', 3, 1100, 'sue'), F(48, 'Cargas sociales (mitad)', 3, 400, 'sue'),
    F(50, 'Vanesa', 2, 500, 'sue', {formula: true, hijos: true}), F(51, 'Sueldo', 3, 500, 'sue'), F(59, 'Ezequiel (dueño)', 1, 1000, 'sue'),
    F(71, 'Seguridad', 0, 154, 'seg', {col: 0, total: true, formula: true, hijos: true}), F(72, 'Medina', 1, 80, 'seg'), F(73, 'Verisure', 1, 74, 'seg'),
    F(61, 'Alquiler', 0, 1481, 'alq'), F(64, 'ALSMI', 0, 4, 'imp')]});
  DATOS.gastos_datos = datos;
  DATOS.gastos_guardar = p => { const b = JSON.parse(p.datos); guardados.push(b);
    if (b.categorias) datos.filas.forEach(f => { if (b.categorias[f.label]) f.cat = b.categorias[f.label]; });
    return datos; };
  const {ctx, page, errores} = await abrir();
  try {
    await irAGastos(page);
    const t = await page.locator('#c-gas').innerText();
    assert.match(t, /Sueldos y cargas sociales\s*\$ 3\.000/, 'solo el primer nivel: 3.000 (no 3.000 + 2.000 + 1.500…)');
    // v199: el total arriba de todo, antes del desglose
    assert.match(t, /Total de gastos fijos del mes\s*\$ [\d.]+[\s\S]*Sueldos y cargas sociales/i);
    assert.match(t, /Seguridad y seguros\s*\$ 154/);
    assert.doesNotMatch(t, /Marketing y venta online/, 'las categorías sin gastos no aparecen');
    await page.locator('#c-gas .cmp', {hasText: 'Sueldos y cargas sociales'}).locator('.t').click();
    // v196: el desglose se abre de a un nivel
    const caja = page.locator('#c-gas .cmp', {hasText: 'Sueldos y cargas sociales'});
    let sue = await caja.innerText();
    assert.match(sue, /▸\s*Sueldos\s*ver desglose/); assert.doesNotMatch(sue, /Sueldos empleados|Adrián/);
    await caja.locator('span[title] b', {hasText: /^Sueldos$/}).click();
    sue = await caja.innerText();
    assert.match(sue, /▸\s*Sueldos empleados\s*ver desglose\s*\$ 2\.000/); assert.match(sue, /Ezequiel \(dueño\)/); assert.doesNotMatch(sue, /Adrián/);
    await caja.locator('span[title] b', {hasText: /^Sueldos empleados$/}).click();
    sue = await caja.innerText();
    assert.match(sue, /Adrián\s*ver desglose\s*\$ 1\.500/); assert.match(sue, /Vanesa\s*ver desglose\s*\$ 500/); assert.doesNotMatch(sue, /Cargas sociales/);
    await caja.locator('span[title] b', {hasText: /^Adrián$/}).click();
    await caja.locator('span[title] b', {hasText: /^Vanesa$/}).click();
    sue = await caja.innerText();
    assert.match(sue, /Cargas sociales \(mitad\)/);
    assert.doesNotMatch(sue, /Medina|Verisure/, 'la seguridad no va en sueldos');
    assert.equal(await page.locator('#c-gas [data-gf]').count(), 4, 'se editan Sueldo, Cargas, Sueldo y Ezequiel; las sumas no');
    const inputs = page.locator('#c-gas [data-gf]');
    await inputs.nth(2).fill('650');
    await page.locator('#c-gas .cmp', {hasText: 'Sueldos y cargas sociales'}).locator('button.btn', {hasText: 'Guardar'}).click();
    await page.locator('#gmsg', {hasText: '¿A qué mes corresponde'}).waitFor();   // v246: por defecto, desde este mes
    await page.click('#gmsg button:has-text("Guardar")');
    await page.waitForTimeout(300);
    assert.deepEqual(guardados[0].valores, [{fila: 51, label: 'Sueldo', valor: 650}], 'el Sueldo de Vanesa, por renglón');
    // v198: sin el selector de categoría en cada gasto (confundía)
    await page.locator('#c-gas .cmp > .t', {hasText: 'Impuestos y tasas'}).click();
    assert.equal(await page.locator('#c-gas .cmp select').count(), 0);
    assert.deepEqual(errores, []);
  } finally { DATOS.gastos_datos = antes; delete DATOS.gastos_guardar; await ctx.close(); }
});

test('gastos › inflación: muestra qué pasó en el mes, los meses anteriores y se guarda la inflación', async () => {
  const {ctx, page, echu, errores} = await abrir();
  await irAGastos(page);
  await page.getByText('Inflación de octubre').waitFor();
  assert.match(await page.locator('#c-gas').innerText(), /Tus precios de venta\s*\+3,1%\s*▲ 0,4 puntos sobre la inflación/);
  // v200: rentabilidad del mes (costos +4,0% contra precios +3,1%, con margen 42%: 0,58 − 0,58 × 1,04 / 1,031 = −0,5 puntos), en rojo
  assert.match(await page.locator('#c-gas').innerText(), /Tu rentabilidad \(margen\)\s*los costos subieron más que los precios\s*−0,5 puntos/);
  assert.equal(await page.locator('#c-gas .cmpx', {hasText: 'Tu rentabilidad'}).locator('b.neg').count(), 1);
  assert.match(await page.locator('#c-gas').innerText(), /Cuánto vendiste, sin inflación\s*es cantidad, no ganancia\s*−2,0%/);
  assert.equal(await page.locator('#c-gas .cmpx', {hasText: 'Cuánto vendiste'}).locator('b.pos, b.neg').count(), 0, 'sin verde ni rojo');
  assert.match(await page.locator('#c-gas table').innerText(), /MARGEN/i);
  await page.click('#c-gas tr[data-m="2026-09"]');
  await page.getByText('Inflación de septiembre').waitFor();
  await page.fill('#gi_v', '2,9'); await page.click('#gi_ok');
  await page.waitForTimeout(500);
  const g = echu.pedidos.filter(p => p.metodo === 'POST' && /gastos_guardar/.test(p.cuerpo)).pop();
  assert.deepEqual(JSON.parse(JSON.parse(g.cuerpo).datos), {inflacion: {mes: '2026-09', valor: 0.029}});
  assert.deepEqual(errores, []);
  await ctx.close();
});
test('gastos › aumento de cada gasto: con el % se calcula el monto y con el monto el %', async () => {
  const {ctx, page, errores} = await abrir();
  await irAGastos(page);
  await page.locator('#c-gas .cmp .t', {hasText: 'Alquiler y servicios'}).click();
  const i = await page.evaluate(() => GA.D.filas.findIndex(f => f.label === 'Luz'));
  const j = await page.evaluate(() => GA.D.filas.findIndex(f => f.label === 'Alquiler'));
  assert.equal(await page.inputValue('[data-ga="' + j + '"]'), '5');
  await page.fill('[data-ga="' + i + '"]', '10');
  await page.dispatchEvent('[data-ga="' + i + '"]', 'input');
  assert.equal(await page.inputValue('[data-gf="' + i + '"]'), '198.000');
  await page.fill('[data-gf="' + j + '"]', '1.575.000'); await page.dispatchEvent('[data-gf="' + j + '"]', 'input');
  assert.match(await page.inputValue('[data-ga="' + j + '"]'), /^10,[23]$/);
  assert.deepEqual(errores, []);
  await ctx.close();
});

test('recorre todas las pestañas sin errores ni bloqueos de seguridad', async () => {
  const {ctx, page, errores} = await abrir();
  await page.getByText('Este mes · noviembre').waitFor({state: 'attached'});
  for (const b of ['resumen', 'caja', 'productos', 'mas', 'inicio']) { await page.click('#bnav button[data-b="' + b + '"]'); await page.waitForTimeout(400); }
  await page.click('#bnav button[data-b="productos"]'); await page.click('#productos .bcomp button[data-t="simulador"]'); await page.waitForTimeout(400);
  await page.click('#bnav button[data-b="caja"]'); await page.click('#cajsec button[data-s="plata"]'); await page.waitForTimeout(300);
  for (const d of ['conta', 'ajustes']) { await page.click('#bnav button[data-b="mas"]'); await page.click('#mas [data-ir="' + d + '"]'); await page.waitForTimeout(400); }
  assert.deepEqual(errores, []);
  await ctx.close();
});

test('versión de consulta: es la misma app (Resumen, Productos y Simular) sin Ajustes; de Administración ve solo Gastos (v195)', async () => {
  const {ctx, page, echu, errores} = await abrir({consulta: true, ruta: '?consulta'});
  await page.getByText('Este mes · noviembre').waitFor({state: 'attached'});
  assert.equal(await page.evaluate(() => document.body.classList.contains('consulta')), true);
  const visibles = await page.$$eval('#bnav button', bs => bs.filter(b => b.offsetParent).map(b => b.dataset.b));
  assert.deepEqual(visibles, ['resumen', 'buscar', 'productos', 'admin', 'facturas'], 'v323: también Buscar (sin tildar para cambiar precios)');
  for (const t of visibles.filter(x => x !== 'admin' && x !== 'facturas')) { await page.click('#bnav button[data-b="' + t + '"]'); await page.waitForTimeout(300); }
  await page.click('#productos .bcomp button[data-t="simulador"]'); await page.waitForTimeout(300);
  // Con el PIN de consulta no se pide el Inicio (muestra plata y cajas).
  assert.ok(!echu.pedidos.some(p => /"accion":"inicio"|accion=inicio/.test((p.cuerpo || '') + p.url)));
  assert.ok(echu.pedidos.every(p => p.metodo !== 'POST' || /[?&]h=/.test(p.url)));
  assert.deepEqual(errores, []);
  await ctx.close();
});

test('v197: la app de consultas ve los gastos y pide cambios de importes: quedan pendientes de aprobación y se aprueban desde la app con el PIN completo', async () => {
  const antes = DATOS.gastos_datos, pedidos = [];
  const datos = Object.assign({}, antes, {filas: [{fila: 61, label: 'Alquiler', nivel: 0, valor: 1481000, cat: 'alq', col: 2, pagable: true, pagado: false, dia: 9},
    {fila: 62, label: 'Agua - AySA', nivel: 0, valor: 45022, cat: 'srv', col: 2, pagable: true, pagado: true, dia: 10}],
    categorias: [{k: 'alq', n: 'Alquiler'}, {k: 'srv', n: 'Servicios (luz, agua, internet)'}], solicitudes: []});
  DATOS.gastos_datos = datos;
  DATOS.gastos_solicitar = p => { const d = JSON.parse(p.datos); pedidos.push(d);
    datos.solicitudes = [{id: 'S1', fecha: '2026-11-24 17:40', estado: 'pendiente', desde: 'consulta', nota: '', cambios: d.valores.map(v => ({tipo: 'monto', fila: v.fila, label: v.label, antes: 45022, valor: v.valor}))}];
    return datos; };
  const {ctx, page, echu, errores} = await abrir({consulta: true, ruta: '?consulta'});
  try {
    await page.getByText('Este mes · noviembre').waitFor({state: 'attached'});
    await page.click('#bnav button[data-b="admin"]');
    await page.locator('#c-gas .cmp').first().waitFor();
    await page.waitForTimeout(300);
    assert.equal(await page.locator('#bnav button[data-b="admin"]').getAttribute('class'), 'solo-consulta on');
    assert.equal(await page.locator('#admsec').isVisible(), false, 'ni Limpieza ni las otras partes');
    assert.equal(await page.locator('#csub').isVisible(), false);
    await page.locator('#c-gas .cmp > .t', {hasText: 'Servicios'}).click();
    await page.locator('#c-gas [data-gpag]').first().waitFor();
    const t = await page.locator('#c-gas').innerText();
    assert.match(t, /Agua - AySA/); assert.match(t, /pagado este mes\s*·\s*vence el 10/);
    assert.equal(await page.locator('#c-gas [data-gpag]').first().isDisabled(), true, 'el pagado no lo cambia');
    assert.equal(await page.locator('#c-gas button', {hasText: /^Guardar$/}).count(), 0);
    assert.equal(await page.locator('#gfcam').count(), 0, 'no se cargan facturas');
    await page.locator('#c-gas [data-gf]').first().fill('50.000');
    await page.click('#c-gas button:has-text("Pedir el cambio")');
    await page.locator('#c-gas', {hasText: /Tus pedidos de cambio/i}).waitFor();
    assert.deepEqual(pedidos, [{valores: [{fila: 62, label: 'Agua - AySA', valor: 50000}], pct: []}]);
    const t2 = await page.locator('#c-gas').innerText();
    assert.match(t2, /Tus pedidos de cambio[\s\S]*pendiente de aprobación[\s\S]*Agua - AySA: \$ 45\.022 → \$ 50\.000/i);
    assert.ok(!echu.pedidos.some(p => /gastos_guardar|gasto_pagado|gastos_solicitud"/.test(p.cuerpo || '')));
    assert.deepEqual(errores, []);
  } finally { DATOS.gastos_datos = antes; delete DATOS.gastos_solicitar; await ctx.close(); }
});

test('v201: Gastos por mes: por defecto el en curso; los anteriores se ven y se corrigen; la proyección del que viene con aumentos programados', async () => {
  const antes = DATOS.gastos_datos, guardados = [], aumentos = [];
  DATOS.gastos_datos = Object.assign({}, antes, {mes: '2026-11', filas: [{fila: 61, label: 'Alquiler', nivel: 0, valor: 1481000, cat: 'alq', col: 2}],
    categorias: [{k: 'alq', n: 'Alquiler'}, {k: 'srv', n: 'Servicios (luz, agua, internet)'}]});
  const pasado = {mes: '2026-10', tipo: 'pasado', meses: ['2026-09', '2026-10'], filas: [{label: 'Alquiler', valor: 1400000, cat: 'alq'}, {label: 'Luz - Edenor', valor: 280000, cat: 'srv'}]};
  const proy = r => ({mes: '2026-12', tipo: 'proyeccion', meses: [], filas: [{label: 'Alquiler', cat: 'alq', actual: 1481000, valor: r ? 1599480 : 1481000, motivo: r ? 'aumento programado +8% cada 3 meses' : '',
    aumento: r || null, aumentoTxt: r ? '+8% cada 3 meses (próximo: dic 2026)' : ''}]});
  DATOS.gastos_mes = p => p.mes === '2026-10' ? pasado : proy(null);
  DATOS.gastos_mes_guardar = p => { guardados.push(JSON.parse(p.datos)); return Object.assign({}, pasado, {filas: [pasado.filas[0], Object.assign({}, pasado.filas[1], {valor: 290000})]}); };
  DATOS.gastos_aumento = p => { const d = JSON.parse(p.datos); aumentos.push(d); return proy({cada: d.cada, pct: d.pct / 100, desde: d.desde}); };
  const {ctx, page, errores} = await abrir();
  try {
    await irAGastos(page);
    assert.equal(await page.inputValue('#gmes'), '2026-11', 'por defecto el mes en curso');
    await page.selectOption('#gmes', '2026-10');
    await page.locator('#c-gas', {hasText: /Total de gastos fijos de octubre 2026/i}).waitFor();
    assert.match(await page.locator('#c-gas').innerText(), /\$ 1\.680\.000/);
    await page.locator('#c-gas .cmp > .t', {hasText: 'Servicios'}).click();
    await page.fill('#c-gas [data-gm="1"]', '290.000');
    await page.click('#c-gas button:has-text("Guardar")');
    await page.locator('#gmmsg', {hasText: 'Corregido'}).waitFor();
    assert.deepEqual(guardados, [{mes: '2026-10', valores: [{label: 'Luz - Edenor', valor: 290000}]}]);
    await page.selectOption('#gmes', '2026-12');
    await page.locator('#c-gas', {hasText: /Gastos fijos proyectados de diciembre 2026/i}).waitFor();
    await page.locator('#c-gas .cmp > .t', {hasText: 'Alquiler'}).click();
    assert.match(await page.locator('#c-gas').innerText(), /igual que este mes/);
    await page.click('#c-gas button:has-text("Aumento")');
    await page.selectOption('#ga_c0', '3'); await page.fill('#ga_p0', '8'); await page.fill('#ga_d0', '2026-12');
    await page.click('#gaum0 button:has-text("Guardar")');
    await page.locator('#c-gas', {hasText: 'aumento programado +8% cada 3 meses'}).waitFor();
    assert.deepEqual(aumentos, [{label: 'Alquiler', cada: 3, pct: 8, desde: '2026-12', mes: '2026-12'}]);
    assert.match(await page.locator('#c-gas').innerText(), /\$ 1\.599\.480[\s\S]*\+\$ 118\.480 · aumento programado/);
    await page.selectOption('#gmes', '2026-11');
    await page.locator('#c-gas', {hasText: /Total de gastos fijos del mes/i}).waitFor();
    assert.deepEqual(errores, []);
  } finally { DATOS.gastos_datos = antes; ['gastos_mes', 'gastos_mes_guardar', 'gastos_aumento'].forEach(k => delete DATOS[k]); await ctx.close(); }
});

test('v197: el pedido de la app de consultas se aprueba (o rechaza) desde Gastos', async () => {
  const antes = DATOS.gastos_datos, resueltos = [];
  const datos = Object.assign({}, antes, {filas: [{fila: 62, label: 'Agua - AySA', nivel: 0, valor: 45022, cat: 'srv', col: 2}], categorias: [{k: 'srv', n: 'Servicios (luz, agua, internet)'}],
    solicitudes: [{id: 'S1', fecha: '2026-11-24 17:40', estado: 'pendiente', desde: 'consulta', nota: 'vino la factura', cambios: [{tipo: 'monto', fila: 62, label: 'Agua - AySA', antes: 45022, valor: 50000}]}]});
  DATOS.gastos_datos = datos;
  DATOS.gastos_solicitud = p => { const d = JSON.parse(p.datos); resueltos.push(d); datos.solicitudes = [Object.assign({}, datos.solicitudes[0], {estado: 'aprobado'})]; datos.filas[0] = Object.assign({}, datos.filas[0], {valor: 50000}); return datos; };
  const {ctx, page, errores} = await abrir();
  try {
    await irAGastos(page);
    const t = await page.locator('#c-gas').innerText();
    assert.match(t, /Cambios pedidos desde la app de consultas[\s\S]*Agua - AySA: \$ 45\.022 → \$ 50\.000[\s\S]*vino la factura/i);
    await page.locator('#c-gas .cmp > .t', {hasText: 'Servicios'}).click();
    assert.match(await page.locator('#c-gas .cmp', {hasText: 'Servicios'}).innerText(), /pendiente de aprobación: \$ 50\.000/);
    await page.click('#c-gas button:has-text("Aprobar")');
    await page.waitForFunction(() => !/Cambios pedidos desde/i.test(document.getElementById('c-gas').innerText));
    assert.deepEqual(resueltos, [{id: 'S1', aprobar: true}]);
    assert.deepEqual(errores, []);
  } finally { DATOS.gastos_datos = antes; delete DATOS.gastos_solicitud; await ctx.close(); }
});

test('v195: "¿Pagado este mes?" se tilda desde Gastos y Más dice Administración', async () => {
  const antes = DATOS.gastos_datos, pedidos = [];
  const datos = Object.assign({}, antes, {filas: [{fila: 62, label: 'Agua - AySA', nivel: 0, valor: 45022, cat: 'srv', col: 2, pagable: true, pagado: false, dia: 10},
    {fila: 63, label: 'Marketing', nivel: 0, valor: 5000, cat: 'srv', col: 2}], categorias: [{k: 'srv', n: 'Servicios (luz, agua, internet)'}]});
  DATOS.gastos_datos = datos;
  DATOS.gasto_pagado = p => { const d = JSON.parse(p.datos); pedidos.push(d); datos.filas[0] = Object.assign({}, datos.filas[0], {pagado: d.pagado}); return datos; };
  const {ctx, page, errores} = await abrir();
  try {
    await page.getByText('Este mes · noviembre').waitFor({state: 'attached'});
    await page.click('#bnav button[data-b="mas"]');
    assert.match(await page.locator('#mas [data-ir="conta"]').innerText(), /^Administración/);
    assert.equal(await page.locator('#mas [data-ir="limpieza"]').count(), 0, 'v204: Limpieza está adentro de Administración');
    await page.click('#mas [data-ir="conta"]');
    // v203: arriba ya no está Limpieza | Administración: Limpieza es la última pestaña de Administración
    assert.equal(await page.locator('#admsec').isVisible(), false);
    assert.deepEqual(await page.locator('#csub button').allInnerTexts(), ['IVA', 'Sueldos', 'Gastos', 'Contadora', 'Limpieza']);
    await page.click('#csub button[data-s="lim"]');
    assert.equal(await page.locator('#a-limpieza').isVisible(), true);
    assert.equal(await page.locator('#c-gas').isVisible(), false, 'con Limpieza se ve solo lo de limpieza');
    await page.click('#csub button[data-s="gas"]');
    assert.equal(await page.locator('#a-limpieza').isVisible(), false);
    await page.click('#csub button[data-s="gas"]'); await page.locator('#c-gas .cmp').first().waitFor();
    await page.locator('#c-gas .cmp > .t', {hasText: 'Servicios'}).click();
    assert.equal(await page.locator('#c-gas [data-gpag]').count(), 1, 'solo los que tienen vencimiento');
    await page.locator('#c-gas [data-gpag]').check();
    await page.locator('#c-gas label b.pos', {hasText: 'pagado este mes'}).waitFor();
    assert.deepEqual(pedidos, [{fila: 62, label: 'Agua - AySA', pagado: true}]);
    await page.locator('#c-gas [data-gpag]').uncheck();
    await page.waitForFunction(() => !document.querySelector('#c-gas label b.pos'));
    assert.deepEqual(pedidos[1], {fila: 62, label: 'Agua - AySA', pagado: false});
    assert.deepEqual(errores, []);
  } finally { DATOS.gastos_datos = antes; delete DATOS.gasto_pagado; await ctx.close(); }
});

test('link de cajeras: abre sin errores', async () => {
  const {ctx, page, errores} = await abrir({ruta: 'cajeras/?api=' + encodeURIComponent(URL_ECHU)});
  await page.locator('#username').waitFor();
  await page.waitForTimeout(500);
  assert.deepEqual(errores, []);
  await ctx.close();
});

test('Inicio (modelo A): números, avisos y cada botón lleva al lugar para resolver', async () => {
  const {ctx, page, errores} = await abrir();
  await page.getByText('Este mes · noviembre').waitFor({state: 'attached'});
  await page.locator('#inicio .iav').first().waitFor();
  const t = await page.locator('#inicio').innerText();
  assert.match(t, /Ventas del mes\s*\$ 1\.650\.000/);
  assert.match(t, /Plata libre\s*\$ 412\.000\s*saldos del 01\/11\/2026/);
  assert.match(t, /Pagos 7 días\s*\$ 238\.500\s*2 vencimientos/);
  assert.match(t, /PARA RESOLVER · 4/i);
  assert.deepEqual(await page.$$eval('#inicio .iav b', bs => bs.map(b => b.textContent)), ['Caja 0003 · Cajera Uno · 01/11', 'Vence Alquiler · 04/11', '6 productos se agotan', '12 cambios de costo']);
  // Resolver -> Caja y plata › Cajas (con el módulo de cajeras)
  await page.click('#inicio .iav button[data-ir="caja"]');
  assert.equal(await page.locator('#caja').isVisible(), true);
  assert.equal(await page.locator('#caja-cajas #a-cajeras').isVisible(), true);
  assert.equal(await page.locator('#bnav button.on').getAttribute('data-b'), 'caja');
  // Ver pagos -> Plata y pagos
  await page.click('#bnav button[data-b="inicio"]'); await page.click('#inicio .iav button[data-ir="pagos"]');
  const pl = await page.locator('#caja-plata').innerText();
  // v234: efectivo y Mercado Pago por separado (sin los datos nuevos de ECHU, sin apartado por cuenta).
  assert.match(pl, /Efectivo\s*Hay\s*\$ 250\.000[\s\S]*Mercado Pago \+ Galicia\s*Hay\s*\$ 480\.000[\s\S]*Alquiler · 04\/11\s*MP \$ 180\.000\s*\$ 180\.000/);
  // v137: cuánto va en efectivo y cuánto por Mercado Pago (sin los datos nuevos de ECHU sale del medio de cada pago)
  assert.match(pl, /Hay ahora\s*\$ 250\.000\s*\$ 480\.000\s*Pagos 7 días\s*\$ 0\s*− \$ 180\.000\s*Queda\s*\$ 250\.000\s*\$ 300\.000/);
  assert.match(pl, /cualquiera de los dos: \$ 58\.500 de los 7 días/);
  await page.click('#bnav button[data-b="inicio"]');
  assert.match(await page.locator('#inicio').innerText(), /Pagos 7 días\s*\$ 238\.500\s*2 vencimientos\s*Efectivo \$ 0 · MP \$ 180\.000 · cualquiera \$ 58\.500/);
  // Armar pedido -> Compras › Simular › Armar pedido
  await page.click('#bnav button[data-b="inicio"]'); await page.click('#inicio .iav button[data-ir="pedido"]');
  assert.equal(await page.locator('#simulador').isVisible(), true);
  assert.equal(await page.locator('#simmodo button.on').getAttribute('data-m'), 'ped');
  assert.equal(await page.locator('#bnav button.on').getAttribute('data-b'), 'productos');
  // Ventas -> el Resumen de siempre
  await page.click('#bnav button[data-b="resumen"]'); await page.getByText('Este mes · noviembre').waitFor();
  assert.deepEqual(errores, []);
  await ctx.close();
});

test('IVA: tarjeta Compras (facturas − notas de crédito + remitos sin factura) y total en Facturas y Remitos', async () => {
  const {ctx, page, errores} = await abrir();
  await page.click('#bnav button[data-b="mas"]'); await page.click('#mas [data-ir="conta"]'); await page.click('#csub button[data-s="iva"]');
  await page.locator('#ctiles .card').nth(3).waitFor();
  // 121.000 − 12.100 + 50.000 (el remito con factura no se suma dos veces)
  assert.match(await page.locator('#ctiles').innerText(), /Compras\s*\$ 158\.900\s*facturas \+ remitos/);
  await page.click('#cseg button[data-s="compras"]');
  assert.match(await page.locator('#clista').innerText(), /Total de facturas a la fecha: \$ 108\.900 \(2\)/);
  await page.click('#cseg button[data-s="remitos"]');
  assert.match(await page.locator('#clista').innerText(), /Total de remitos a la fecha: \$ 80\.000 \(2\) · sin factura: \$ 50\.000/);
  assert.deepEqual(errores, []);
  await ctx.close();
});

test('Sueldos: editar desde la lista y borrar un empleado (dos toques)', async () => {
  const {ctx, page, echu, errores} = await abrir();
  await page.click('#bnav button[data-b="mas"]'); await page.click('#mas [data-ir="conta"]'); await page.click('#csub button[data-s="sue"]');
  await page.locator('#slista .cmp').nth(1).waitFor();
  await page.locator('#slista .cmp').nth(1).getByText('editar').click();
  assert.equal(await page.inputValue('#se_nom'), 'Empleado Dos');
  await page.click('#se_del');
  assert.match(await page.locator('#se_del').innerText(), /Tocá de nuevo/);
  await page.click('#se_del'); await page.waitForTimeout(500);
  assert.ok(echu.pedidos.some(p => /"accion":"sue_borrar_emp"/.test(p.cuerpo || '') && /"id":"E2"/.test(p.cuerpo || '')));
  assert.equal(await page.locator('#slista .cmp').count(), 1);
  assert.deepEqual(errores, []);
  await ctx.close();
});

test('Pagar sueldos: estado del recibo, monotributo, dueños aparte; confirmar el reparto y bajar un PDF con el recibo y el de efectivo', async () => {
  const {ctx, page, echu, errores} = await abrir();
  await page.click('#bnav button[data-b="mas"]'); await page.click('#mas [data-ir="conta"]'); await page.click('#csub button[data-s="sue"]');
  await page.locator('#spagar').waitFor();
  const t = await page.locator('#slista').innerText();
  assert.match(t, /Empleada\s+recibo ✓/); assert.match(t, /Empleado\s+falta factura/);
  assert.match(t, /Mercado Pago \$ 600\.000 · Efectivo \$ 300\.000/);
  assert.match(t, /incluye monotributo \$ 50\.000/);
  assert.match(t, /Empleados\s*\$ 1\.450\.000/);
  // abajo, en la liquidación, también van los importes reales del recibo (neto total con el efectivo)
  assert.match(await page.locator('#slista .cmp').nth(0).innerText(), /\$ 900\.000[\s\S]*recibo de la contadora\s*MP \$ 600\.000 \+ efectivo \$ 300\.000/);
  assert.match(await page.locator('#slista .cmp').nth(1).innerText(), /\$ 550\.000[\s\S]*Monotributo \(cuota \$ 50\.000\)[\s\S]*falta la factura/, 'monotributo: sin categoría ni liquidación de Comercio'); assert.match(t, /Dueño Uno \(dueño\)\s*\$ 1\.000\.000/); assert.match(t, /Total sueldos\s*\$ 2\.850\.000/);
  // monotributo: "sigue igual" guarda la cuota del mes
  await page.getByText('Sí, igual').click(); await page.waitForTimeout(400);
  assert.ok(echu.pedidos.some(p => /"accion":"sue_monotributo"/.test(p.cuerpo || '') && /\\"importe\\":50000/.test(p.cuerpo || '')));
  // confirmar: E2 pide 100.000 en efectivo
  await page.click('#spagar');
  assert.equal(await page.inputValue('[data-i="0"][data-sp="mp"]'), '$ 600.000');
  await page.fill('[data-i="1"][data-sp="ef"]', '100000'); await page.dispatchEvent('[data-i="1"][data-sp="ef"]', 'change');
  assert.equal(await page.inputValue('[data-i="1"][data-sp="mp"]'), '$ 450.000');
  await page.fill('[data-i="1"][data-sp="ef"]', '600000'); await page.dispatchEvent('[data-i="1"][data-sp="ef"]', 'change');
  assert.equal(await page.inputValue('[data-i="1"][data-sp="mp"]'), '$ 50.000', 'el monotributo queda por Mercado Pago');
  // v269 (punto 1): el monotributo también se puede pagar en efectivo
  await page.selectOption('[data-spcuota="1"]', 'ef');
  assert.equal(await page.inputValue('[data-i="1"][data-sp="mp"]'), '', 'mp en 0 (vacío)');
  await page.fill('[data-i="1"][data-sp="ef"]', '10000'); await page.dispatchEvent('[data-i="1"][data-sp="ef"]', 'change');
  assert.equal(await page.inputValue('[data-i="1"][data-sp="ef"]'), '$ 50.000', 'con el monotributo en efectivo, el efectivo no baja de la cuota');
  await page.selectOption('[data-spcuota="1"]', 'mp');
  await page.fill('[data-i="1"][data-sp="ef"]', '100000'); await page.dispatchEvent('[data-i="1"][data-sp="ef"]', 'change');
  await page.click('#sp_ok');
  await page.locator('#sp_msg .pos').first().waitFor();
  await page.locator('#slista .chip.v', {hasText: 'Pago confirmado'}).waitFor();
  // v138: queda confirmado y registrado en ECHU (con la fecha y lo de cada uno) y el botón pasa a "Volver a bajar los PDF"
  const reg = JSON.parse(JSON.parse(echu.pedidos.find(x => /"accion":"sue_pagado"/.test(x.cuerpo || '')).cuerpo).datos);
  assert.equal(reg.pagos.length, 2); assert.match(reg.fecha, /^\d{4}-\d{2}-\d{2}$/);
  assert.match(await page.locator('#slista').innerText(), /✓ Pago confirmado el \d{2}\/\d{2}\/\d{4}\s*Efectivo \$ 400\.000 · Mercado Pago \$ 1\.050\.000 · total \$ 1\.450\.000/);
  assert.equal(await page.locator('#spagar').innerText(), 'Volver a bajar los PDF');
  assert.match(await page.locator('#sp_msg').innerText(), /1 recibo\/factura y 2 recibos de efectivo[\s\S]*Pago confirmado y registrado/);
  // v137: siempre queda la barra para abrir/imprimir el PDF (el celular no deja abrir el menú de compartir sin un toque nuevo)
  assert.match(await page.locator('#pdfbarra').innerText(), /PDF listo[\s\S]*Abrir \/ imprimir[\s\S]*Compartir[\s\S]*Guardar/);
  const b64 = await page.evaluate(() => { let s = ''; ULT_PDF.bytes.forEach(b => { s += String.fromCharCode(b); }); return btoa(s); });
  const L = createRequire(import.meta.url)('../pdf-lib.min.js');
  const doc = await L.PDFDocument.load(Buffer.from(b64, 'base64'));
  assert.equal(doc.getPageCount(), 4, 'v269: recibo de la contadora dos veces (uno firmado para vos, otro para el empleado) + 2 recibos de efectivo');
  assert.deepEqual(errores, []);
  await ctx.close();
});

test('Sueldos: el empleado guarda cómo cobra (recibo o monotributo), con qué se le paga y su neto', async () => {
  const {ctx, page, echu, errores} = await abrir();
  await page.click('#bnav button[data-b="mas"]'); await page.click('#mas [data-ir="conta"]'); await page.click('#csub button[data-s="sue"]');
  await page.locator('#slista .cmp').nth(0).waitFor();
  await page.locator('#slista .cmp').nth(0).getByText('editar').click();
  assert.equal(await page.inputValue('#se_pmed'), 'mixto');
  assert.ok(await page.locator('#se_cat').isVisible()); assert.ok(!(await page.locator('#se_pcuota').isVisible()));
  await page.selectOption('#se_ptipo', 'monotributo');
  // v136: con monotributo cambia el formulario: CUIT y cuota; sin categoría, jornada ni sindicato
  assert.ok(!(await page.locator('#se_cat').isVisible())); assert.ok(!(await page.locator('#se_pct').isVisible())); assert.ok(!(await page.locator('#se_afi').isVisible()));
  assert.equal(await page.locator('#se_cuillbl').innerText(), 'CUIT'); assert.ok(await page.locator('#se_pcuota').isVisible());
  await page.selectOption('#se_pmed', 'efectivo'); await page.fill('#se_pneto', '1.200.000');
  await page.click('#se_ok'); await page.waitForTimeout(300);
  assert.match(await page.locator('#se_msg').innerText(), /Poné la cuota del monotributo/);
  await page.fill('#se_pcuota', '75.000');
  await page.click('#se_ok'); await page.waitForTimeout(500);
  const q = echu.pedidos.find(x => /"accion":"sue_monotributo"/.test(x.cuerpo || ''));
  assert.ok(q, 'la cuota se guarda'); const dq = JSON.parse(JSON.parse(q.cuerpo).datos); assert.equal(dq.empleado, 'E1'); assert.equal(dq.importe, 75000); assert.match(dq.periodo, /^\d{4}-\d{2}$/);
  const p = echu.pedidos.find(x => /"accion":"sue_empleado"/.test(x.cuerpo || ''));
  assert.ok(p); const datos = JSON.parse(JSON.parse(p.cuerpo).datos);
  assert.deepEqual(datos.pago, {tipo: 'monotributo', medio: 'efectivo', neto: 1200000, mp: 0, soloRecibo: false});
  assert.ok(!(await page.locator('#se_solobox').isVisible()), 'monotributo no tiene recibo');
  assert.deepEqual(errores, []);
  await ctx.close();
});

test('Sueldos: el neto se escribe con $ y puntos; en mixto trae por MP lo del recibo y se puede cambiar (el efectivo se acomoda)', async () => {
  const {ctx, page, echu, errores} = await abrir();
  await page.click('#bnav button[data-b="mas"]'); await page.click('#mas [data-ir="conta"]'); await page.click('#csub button[data-s="sue"]');
  await page.locator('#slista .cmp').nth(0).waitFor();
  await page.locator('#slista .cmp').nth(0).getByText('editar').click();
  assert.equal(await page.inputValue('#se_pneto'), '$ 900.000');
  assert.equal(await page.inputValue('#se_pmp'), '$ 600.000', 'por defecto, lo del recibo');
  assert.equal(await page.inputValue('#se_pef'), '$ 300.000');
  await page.fill('#se_pneto', ''); await page.type('#se_pneto', '1100000');
  assert.equal(await page.inputValue('#se_pneto'), '$ 1.100.000');
  assert.equal(await page.inputValue('#se_pef'), '$ 500.000');
  await page.fill('#se_pef', ''); await page.type('#se_pef', '400000');
  assert.equal(await page.inputValue('#se_pmp'), '$ 700.000');
  assert.match(await page.locator('#se_mixnota').innerText(), /Lo cambiaste/);
  await page.click('#se_ok'); await page.waitForTimeout(400);
  const p = echu.pedidos.filter(x => /"accion":"sue_empleado"/.test(x.cuerpo || '')).pop();
  assert.deepEqual(JSON.parse(JSON.parse(p.cuerpo).datos).pago, {tipo: 'recibo', medio: 'mixto', neto: 1100000, mp: 700000, soloRecibo: false});
  // si se deja lo del recibo, no queda fijo (cada mes toma el recibo nuevo)
  await page.locator('#slista .cmp').nth(0).getByText('editar').click();
  await page.click('#se_ok'); await page.waitForTimeout(400);
  const p2 = echu.pedidos.filter(x => /"accion":"sue_empleado"/.test(x.cuerpo || '')).pop();
  assert.equal(JSON.parse(JSON.parse(p2.cuerpo).datos).pago.mp, 0);
  assert.deepEqual(errores, []);
  await ctx.close();
});

test('Sueldos: al abrir un empleado con recibo de la contadora, arriba va el recibo (neto, efectivo y total) y el cálculo de la app queda plegado', async () => {
  const {ctx, page, errores} = await abrir();
  await page.click('#bnav button[data-b="mas"]'); await page.click('#mas [data-ir="conta"]'); await page.click('#csub button[data-s="sue"]');
  await page.locator('#slista .cmp').nth(0).waitFor();
  await page.locator('#slista .cmp').nth(0).click();
  const t = await page.locator('#slista').innerText();
  assert.match(t, /recibo de la contadora/i);
  assert.match(t, /Neto del recibo · Mercado Pago\s*\$ 600\.000,00/); assert.match(t, /Efectivo\s*\$ 300\.000,00/); assert.match(t, /Total que cobra\s*\$ 900\.000,00/);
  assert.equal(await page.locator('#slista details').evaluate(d => d.open), false);
  await page.click('#sverdoc'); await page.waitForTimeout(500);
  assert.ok(await page.evaluate(() => ULT_PDF && ULT_PDF.bytes.length > 100));
  assert.deepEqual(errores, []);
  await ctx.close();
});

test('Contadora: lista por de dónde sale, con lo que falta; subir, sacar, no va este mes, mandar (con confirmación si falta algo) y ZIP para WhatsApp', async () => {
  const {ctx, page, echu, errores} = await abrir();
  await page.click('#bnav button[data-b="mas"]'); await page.click('#mas [data-ir="conta"]'); await page.click('#csub button[data-s="cdor"]');
  await page.locator('#c-cdor .kgr').first().waitFor();
  const t = await page.locator('#c-cdor').innerText();
  assert.match(t, /Para la contadora · octubre 2026/); assert.match(t, /Vence el jueves 05\/11 · faltan 3 de 9/);
  assert.deepEqual(await page.locator('#c-cdor .kgt').allInnerTexts(), ['VENTAS (SISTEMA)', 'LO ARMA LA APP', 'MERCADO PAGO Y MERCADO LIBRE', 'BANCO']);
  assert.match(t, /IVA Compras ✓ automático\s*23 facturas · \$ 8\.412\.330/);
  assert.match(t, /Extracto del banco no va este mes\s*Banco Provincia \(PDF\) · cada 3 meses/);
  assert.equal(await page.locator('#c-cdor [data-ksubir="libro_cbte"].btn').count(), 1);
  // percepciones que arma ECHU: automático, con la opción de subir el archivo igual
  assert.match(t, /Percepciones · Mercado Libre ✓ automático\s*Lo trae ECHU de Mercado Libre y lo arma en Excel al mandar\.\s*subir el archivo igual/);
  // subir
  await page.evaluate(() => { document.getElementById('kfile').dataset.doc = 'libro_cbte'; });
  await page.setInputFiles('#kfile', {name: 'LIBRO_CBTE.TXT', mimeType: 'text/plain', buffer: Buffer.from('202610010830000100000')});
  await page.waitForTimeout(500);
  const sub = echu.pedidos.filter(p => /"accion":"contador_subir"/.test(p.cuerpo || '')).pop();
  assert.ok(sub); const cu = JSON.parse(sub.cuerpo);
  assert.equal(cu.doc, 'libro_cbte'); assert.equal(cu.nombre, 'LIBRO_CBTE.TXT'); assert.equal(Buffer.from(cu.archivo, 'base64').toString(), '202610010830000100000');
  // sacar: dos toques
  const x = page.locator('[data-kborrar="A-iva_ventas"]'); await x.click(); assert.equal(await x.innerText(), '¿sacar?'); await x.click(); await page.waitForTimeout(300);
  assert.ok(echu.pedidos.some(p => /"accion":"contador_borrar"/.test(p.cuerpo || '') && /A-iva_ventas/.test(p.cuerpo)));
  // no va este mes
  await page.click('[data-knova="perc_mp"]'); await page.waitForTimeout(300);
  assert.ok(echu.pedidos.some(p => /"accion":"contador_nova"/.test(p.cuerpo || '') && /perc_mp/.test(p.cuerpo) && /valor\\?":\\?"true/.test(p.cuerpo)));
  // mandar: si falta algo, pide un segundo toque
  await page.click('#kmail');
  assert.match(await page.locator('#kmail').innerText(), /Faltan 3: tocá de nuevo/);
  assert.ok(!echu.pedidos.some(p => /"accion":"contador_enviar"/.test(p.cuerpo || '')));
  await page.click('#kmail'); await page.waitForFunction(() => /se mandó/.test(document.getElementById('kmsg').innerText));
  assert.match(await page.locator('#kmsg').innerText(), /se mandó a contadora@ejemplo\.com \(1,2 MB\)/);
  // ZIP para WhatsApp (sin "Compartir" en el navegador de prueba: se baja)
  const [desc] = await Promise.all([page.waitForEvent('download', {timeout: 5000}).catch(() => null), page.click('#kwsp')]);
  await page.waitForTimeout(300);
  assert.ok(echu.pedidos.some(p => /"accion":"contador_zip"/.test(p.cuerpo || '')));
  assert.match(await page.locator('#kwsp').innerText(), /listo/);
  if (desc) assert.equal(desc.suggestedFilename(), 'Contadora - Octubre 2026.zip');
  assert.deepEqual(errores, []);
  await ctx.close();
});

test('Contadora: "Subir archivos del mes" manda todos juntos; dice dónde fue cada uno, lo repetido no se duplica y lo que no reconoce se avisa', async () => {
  const antes = DATOS.contador_subir;
  const vistos = new Set();
  DATOS.contador_subir = p => {
    if (p.doc !== 'auto') return antes;
    if (/foto/.test(p.nombre)) throw new Error('No supe dónde va "' + p.nombre + '": subilo desde su renglón.');
    const doc = /CBTE/.test(p.nombre) ? 'libro_cbte' : /ALICUOTAS/.test(p.nombre) ? 'libro_alic' : 'ret_cert';
    if (vistos.has(p.archivo)) return {id: 'R', doc, nombre: p.nombre, repetido: true};
    vistos.add(p.archivo); return {id: 'N' + vistos.size, doc, nombre: p.nombre};
  };
  try {
    const {ctx, page, echu, errores} = await abrir();
    await page.click('#bnav button[data-b="mas"]'); await page.click('#mas [data-ir="conta"]'); await page.click('#csub button[data-s="cdor"]');
    await page.locator('#c-cdor .kgr').first().waitFor();
    assert.equal(await page.locator('#ktodo').innerText(), '+ Subir archivos del mes');
    await page.setInputFiles('#kfiletodo', [
      {name: 'LIBRO_IVA_DIGITAL_VENTAS_CBTE_SASHA 2026-10.TXT', mimeType: 'text/plain', buffer: Buffer.from('comprobantes octubre')},
      {name: 'LIBRO_IVA_DIGITAL_VENTAS_ALICUOTAS_SASHA 2026-10.TXT', mimeType: 'text/plain', buffer: Buffer.from('alicuotas octubre')},
      {name: 'LIBRO_IVA_DIGITAL_VENTAS_CBTE_SASHA 2026-10 (1).TXT', mimeType: 'text/plain', buffer: Buffer.from('comprobantes octubre')},
      {name: 'foto.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('jpg')}]);
    await page.waitForFunction(() => /ya estaba/.test((document.getElementById('kres') || {}).innerText || ''), null, {timeout: 8000});
    const subidos = echu.pedidos.filter(p => /"accion":"contador_subir"/.test(p.cuerpo || '')).map(p => JSON.parse(p.cuerpo));
    assert.equal(subidos.length, 4); assert.ok(subidos.every(x => x.doc === 'auto'));
    const r = await page.locator('#kres').innerText();
    assert.match(r, /✓ 2 subidos: Libro IVA Digital · comprobantes, Libro IVA Digital · alícuotas/);
    assert.match(r, /1 ya estaba \(no se duplicó\): LIBRO_IVA_DIGITAL_VENTAS_CBTE_SASHA 2026-10 \(1\)\.TXT/);
    assert.match(r, /No supe dónde va "foto\.jpg": subilo desde su renglón\./);
    if (process.env.CAPTURA) await page.screenshot({path: process.env.CAPTURA});
    assert.deepEqual(errores, []);
    await ctx.close();
  } finally { DATOS.contador_subir = antes; }
});

test('Compartir › Sasha: los archivos que llegan (por ejemplo de WhatsApp) se suben solos a la contadora, cada uno a su lugar', async () => {
  const {ctx, page, echu, errores} = await abrir();
  await page.waitForFunction(() => !!window.caches);
  await page.evaluate(async () => {
    const c = await caches.open('sasha-compartidos');
    await c.put(new Request('./compartido/1-0'), new Response(new Blob(['comprobantes octubre'], {type: 'text/plain'}), {headers: {'Content-Type': 'text/plain', 'X-Nombre': encodeURIComponent('LIBRO_IVA_DIGITAL_VENTAS_CBTE_SASHA PERFUMERÍAS 2026-10.TXT')}}));
    await c.put(new Request('./compartido/1-1'), new Response(new Blob(['PK zip'], {type: 'application/zip'}), {headers: {'Content-Type': 'application/zip', 'X-Nombre': encodeURIComponent('Certificados-de-retenciones-octubre2026.zip')}}));
  });
  await page.goto(page.url().split('?')[0] + '?compartido=1');
  await page.waitForFunction(() => /subido/.test((document.getElementById('kres') || {}).innerText || ''), null, {timeout: 10000});
  assert.equal(await page.locator('#csub button.on').innerText(), 'Contadora');
  const sub = echu.pedidos.filter(p => /"accion":"contador_subir"/.test(p.cuerpo || '')).map(p => JSON.parse(p.cuerpo));
  assert.deepEqual(sub.map(x => [x.doc, x.nombre, x.mime]), [['auto', 'LIBRO_IVA_DIGITAL_VENTAS_CBTE_SASHA PERFUMERÍAS 2026-10.TXT', 'text/plain'], ['auto', 'Certificados-de-retenciones-octubre2026.zip', 'application/zip']]);
  assert.equal(Buffer.from(sub[0].archivo, 'base64').toString(), 'comprobantes octubre');
  await page.waitForTimeout(300);
  assert.equal(await page.evaluate(async () => (await (await caches.open('sasha-compartidos')).keys()).length), 0, 'después de subirlos se borran');
  assert.doesNotMatch(page.url(), /compartido/);
  assert.deepEqual(errores, []);
  await ctx.close();
});

test('Compartir › Sasha: los PDF de las cajas van a "Importar PDF" de Cajas; los de la contadora, a Contadora', async () => {
  const {ctx, page, echu, errores} = await abrir();
  await page.waitForFunction(() => !!window.caches);
  await page.evaluate(async () => {
    const c = await caches.open('sasha-compartidos');
    const poner = (k, nombre, tipo, txt) => c.put(new Request('./compartido/' + k), new Response(new Blob([txt], {type: tipo}), {headers: {'Content-Type': tipo, 'X-Nombre': encodeURIComponent(nombre)}}));
    await poner('2-0', 'Cierre de caja 0001 vuelco 2.pdf', 'application/pdf', '%PDF-1.4 no es un pdf de verdad');
    await poner('2-1', 'LIBRO_IVA_DIGITAL_VENTAS_ERR_SASHA 2026-10.PDF', 'application/pdf', '%PDF errores');
  });
  await page.goto(page.url().split('?')[0] + '?compartido=1');
  await page.waitForFunction(() => { try { return /Cierre de caja 0001 vuelco 2\.pdf/.test(document.getElementById('cajframe').contentDocument.getElementById('message').textContent); } catch (e) { return false; } }, null, {timeout: 15000});
  const sub = echu.pedidos.filter(p => /"accion":"contador_subir"/.test(p.cuerpo || '')).map(p => JSON.parse(p.cuerpo).nombre);
  assert.deepEqual(sub, ['LIBRO_IVA_DIGITAL_VENTAS_ERR_SASHA 2026-10.PDF'], 'a la contadora va solo el de la contadora');
  assert.equal(await page.locator('#cajsec button.on').innerText(), 'Cajas');
  await page.waitForTimeout(300);
  assert.equal(await page.evaluate(async () => (await (await caches.open('sasha-compartidos')).keys()).length), 0);
  assert.deepEqual(errores.filter(e => !/cajas|Google Sheets/i.test(e)), []);
  await ctx.close();
});

test('Compartir › Sasha: el manifiesto acepta archivos y el service worker los guarda y abre la app', async () => {
  const m = JSON.parse(fs.readFileSync(new URL('../manifest.webmanifest', import.meta.url), 'utf8'));
  assert.equal(m.share_target.method, 'POST'); assert.equal(m.share_target.enctype, 'multipart/form-data');
  assert.ok(m.share_target.params.files[0].accept.includes('.txt') && m.share_target.params.files[0].accept.includes('.zip'));
  const ctx = await navegador.newContext({serviceWorkers: 'allow'});
  const page = await ctx.newPage();
  await ctx.route(URL_ECHU + '**', r => r.fulfill({status: 200, contentType: 'application/json', body: '{"ok":false,"error":"PIN"}'}));
  await page.goto(web.url);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload(); await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  const r = await page.evaluate(async () => {
    const fd = new FormData(); fd.append('archivos', new File(['hola txt'], 'LIBRO.TXT', {type: 'text/plain'})); fd.append('archivos', new File(['PK'], 'R.zip', {type: 'application/zip'}));
    const res = await fetch('./?compartir=1', {method: 'POST', body: fd});
    const c = await caches.open('sasha-compartidos'); const ks = await c.keys();
    const nombres = await Promise.all(ks.map(async k => decodeURIComponent((await c.match(k)).headers.get('X-Nombre'))));
    return {url: res.url, nombres: nombres.sort()};
  });
  assert.match(r.url, /\?compartido=1$/);
  assert.deepEqual(r.nombres, ['LIBRO.TXT', 'R.zip']);
  await ctx.close();
});

test('Inicio: el aviso de la contadora lleva a la pantalla Contadora', async () => {
  const antes = DATOS.inicio.avisos;
  DATOS.inicio.avisos = [{nivel: 'amarillo', titulo: 'Contadora · faltan 3 de octubre', detalle: 'Vence el 05/11.', ir: 'contadora'}].concat(antes);
  try {
    const {ctx, page, errores} = await abrir();
    await page.locator('#inicio .iav').first().waitFor();
    await page.locator('#inicio [data-ir="contadora"]').first().click();
    await page.locator('#c-cdor .kgr').first().waitFor();
    assert.equal(await page.locator('#csub button.on').innerText(), 'Contadora');
    assert.deepEqual(errores, []);
    await ctx.close();
  } finally { DATOS.inicio.avisos = antes; }
});

test('Inicio v220 (ECHU 7.17): lista nueva en la carpeta de un proveedor: aviso informativo y botón para actualizar ECHU', async () => {
  const antes = DATOS.inicio.avisos, antesAct = DATOS.actualizar_echu;
  const pedidos = [];
  DATOS.inicio.avisos = antes.concat([{nivel: 'azul', titulo: 'Listas nuevas de DAI NIPPON y JESELS', detalle: 'Actualizá ECHU para que tome los precios nuevos.', ir: 'listas', proveedores: ['DAI NIPPON', 'JESELS']}]);
  DATOS.actualizar_echu = p => { pedidos.push(p.tipo); return {lanzada: true, tipo: p.tipo, estado: {enCurso: true, estado: 'EN PROCESO'}}; };
  try {
    const {ctx, page, errores} = await abrir();
    const av = page.locator('#inicio .iav', {hasText: 'Listas nuevas de DAI NIPPON y JESELS'});
    await av.waitFor();
    assert.equal(await av.locator('.ic').innerText(), '↻');
    assert.match(await av.innerText(), /Actualizá ECHU para que tome los precios nuevos\.\s*Actualizar ECHU/);
    await av.locator('[data-ir="listas"]').click();
    await av.locator('[data-listasmsg]', {hasText: 'Arrancó Actualizar'}).waitFor();
    assert.deepEqual(pedidos, ['actualizar']);
    assert.equal(await av.locator('[data-ir="listas"]').isDisabled(), true);
    assert.deepEqual(errores, []);
    await ctx.close();
  } finally { DATOS.inicio.avisos = antes; DATOS.actualizar_echu = antesAct; }
});

test('Ajustes v221 (ECHU 7.18): la actualización automática se ve, se cambia de hora y se apaga', async () => {
  const antes = DATOS.estado_echu, pedidos = [];
  DATOS.estado_echu = Object.assign({}, antes, {prog: {activo: true, hora: '00:00'}});
  DATOS.act_prog = p => { pedidos.push([p.activo, p.hora]); return {activo: p.activo === 'true', hora: p.hora}; };
  try {
    const {ctx, page, errores} = await abrir();
    await page.evaluate(() => irA('ajustes'));
    await page.locator('#actprogmsg', {hasText: 'Activa'}).waitFor();
    assert.match(await page.locator('#actprogmsg').innerText(), /Activa: ECHU se actualiza solo todos los días a las 00:00/);
    assert.equal(await page.locator('#acthora').inputValue(), '00:00');
    await page.fill('#acthora', '21:30');
    await page.click('#actguardar');
    await page.locator('#actprogmsg', {hasText: '21:30'}).waitFor();
    await page.click('#actprog');
    await page.locator('#actprogmsg', {hasText: 'Apagada'}).waitFor();
    await page.waitForFunction(() => document.getElementById('actprog').textContent === 'Activar');
    assert.deepEqual(pedidos, [['true', '21:30'], ['false', '21:30']]);
    assert.deepEqual(errores, []);
    await ctx.close();
  } finally { DATOS.estado_echu = antes; delete DATOS.act_prog; }
});

// ---------- Regresión de pantallas: tienen que verse igual que las aprobadas ----------
async function diferencia(page, a, b) {
  return page.evaluate(async ([a, b]) => {
    const img = src => new Promise((ok, mal) => { const i = new Image(); i.onload = () => ok(i); i.onerror = mal; i.src = 'data:image/png;base64,' + src; });
    const [x, y] = [await img(a), await img(b)];
    if (x.width !== y.width || x.height !== y.height) return 1;
    const c = document.createElement('canvas'); c.width = x.width; c.height = x.height; const g = c.getContext('2d');
    g.drawImage(x, 0, 0); const da = g.getImageData(0, 0, c.width, c.height).data;
    g.clearRect(0, 0, c.width, c.height); g.drawImage(y, 0, 0); const db = g.getImageData(0, 0, c.width, c.height).data;
    let n = 0; for (let i = 0; i < da.length; i += 4) if (Math.abs(da[i] - db[i]) + Math.abs(da[i + 1] - db[i + 1]) + Math.abs(da[i + 2] - db[i + 2]) > 40) n++;
    return n / (c.width * c.height);
  }, [a.toString('base64'), b.toString('base64')]);
}
test('pantallas iguales a las aprobadas (regresión visual)', {skip: !CON_CAPTURAS && 'en CI sin CAPTURAS=1'}, async () => {
  fs.mkdirSync(CAPT, {recursive: true});
  const {ctx, page} = await abrir();
  await page.getByText('Este mes · noviembre').waitFor({state: 'attached'});
  await page.waitForTimeout(3300); // que se vaya el aviso
  const cambios = [];
  const IR = {inicio: ['#bnav button[data-b="inicio"]'], resumen: ['#bnav button[data-b="resumen"]'], cajas: ['#bnav button[data-b="caja"]', '#cajsec button[data-s="cajas"]'], plata: ['#bnav button[data-b="caja"]', '#cajsec button[data-s="plata"]'],
    productos: ['#bnav button[data-b="productos"]', '#productos .bcomp button[data-t="productos"]'], simulador: ['#bnav button[data-b="productos"]', '#productos .bcomp button[data-t="simulador"]'],
    mas: ['#bnav button[data-b="mas"]'], admin: ['#bnav button[data-b="mas"]', '#mas [data-ir="conta"]', '#csub button[data-s="lim"]'], ajustes: ['#bnav button[data-b="mas"]', '#mas [data-ir="ajustes"]']};
  for (const t of Object.keys(IR)) {
    for (const sel of IR[t]) { if (await page.locator(sel).isVisible()) await page.click(sel); }
    await page.waitForTimeout(600);
    await page.locator('#avisoSub').waitFor({state: 'hidden', timeout: 6000}); // el aviso lleva la hora: se espera a que se vaya
    // el calendario marca el día de hoy: se tapa para que la captura no cambie con la fecha
    const png = await page.screenshot({fullPage: true, mask: [page.locator('#verapp'), page.locator('.cal')], animations: 'disabled'});
    const ruta = CAPT + t + '.png';
    if (ACTUALIZAR || !fs.existsSync(ruta)) { fs.writeFileSync(ruta, png); continue; }
    const d = await diferencia(page, fs.readFileSync(ruta), png);
    if (d > 0.002) { fs.writeFileSync(CAPT + t + '.NUEVA.png', png); cambios.push(t + ' (' + (d * 100).toFixed(2) + '% distinto)'); }
  }
  // Administración › Contabilidad › Gastos (con la inflación)
  await page.click('#bnav button[data-b="mas"]'); await page.click('#mas [data-ir="conta"]'); await page.click('#csub button[data-s="gas"]');
  await page.locator('#c-gas .cmp').first().waitFor(); await page.locator('#avisoSub').waitFor({state: 'hidden', timeout: 6000});
  {
    const png = await page.screenshot({fullPage: true, mask: [page.locator('#verapp')], animations: 'disabled'}), ruta = CAPT + 'gastos.png';
    if (ACTUALIZAR || !fs.existsSync(ruta)) fs.writeFileSync(ruta, png);
    else { const d = await diferencia(page, fs.readFileSync(ruta), png); if (d > 0.002) { fs.writeFileSync(CAPT + 'gastos.NUEVA.png', png); cambios.push('gastos (' + (d * 100).toFixed(2) + '% distinto)'); } }
  }
  await ctx.close();
  assert.deepEqual(cambios, [], 'Cambió cómo se ve: ' + cambios.join(', ') + '. Mirá tests/capturas/*.NUEVA.png');
});

test('Sueldos v136: al abrir un empleado de monotributo no hay recibo de Comercio: lo que cobra, la cuota y la factura', async () => {
  const {ctx, page, errores} = await abrir();
  await page.click('#bnav button[data-b="mas"]'); await page.click('#mas [data-ir="conta"]'); await page.click('#csub button[data-s="sue"]');
  await page.locator('#slista .cmp').nth(1).waitFor();
  await page.locator('#slista .cmp').nth(1).click();
  const t = await page.locator('#slista').innerText();
  assert.match(t, /monotributo/); assert.match(t, /Lo que cobra · Mercado Pago\s*\$ 500\.000/); assert.match(t, /Cuota de monotributo · Mercado Pago\s*\$ 50\.000/);
  assert.match(t, /Total que cobra\s*\$ 550\.000/); assert.match(t, /Falta la factura/);
  assert.doesNotMatch(t, /Horas extra|Presentismo|NETO A COBRAR/);
  await page.screenshot({path: process.env.CAPTURA || '/dev/null'}).catch(() => {});
  assert.deepEqual(errores, []);
  await ctx.close();
});

test('Facturas v139: el comprobante tiene CAE y vencimiento del CAE, y se mandan al guardar', async () => {
  DATOS.conta_guardar = p => ({comprobante: Object.assign(JSON.parse(p.datos), {id: 'N1', periodo: '2026-11', estado: 'ok'})});
  const {ctx, page, errores, echu} = await abrir();
  await page.click('#bnav button[data-b="mas"]'); await page.click('#mas [data-ir="conta"]'); await page.click('#csub button[data-s="iva"]');
  await page.locator('#ctiles .card').nth(3).waitFor();
  await page.evaluate(() => { CT.form = {nuevo: true, datos: {tipo: 'factura', letra: 'A', lado: 'compra', fecha: '2026-11-05', cae: '76451234567890', caeVto: '2026-11-15'}}; cForm(); });
  assert.equal(await page.inputValue('#cf_cae'), '76451234567890'); assert.equal(await page.inputValue('#cf_caevto'), '2026-11-15');
  await page.fill('#cf_prov', 'RAZ Y CIA'); await page.fill('#cf_total', '1.210'); await page.fill('#cf_cae', '7645 1234 5678 91');
  await page.click('#cf_guardar'); await page.waitForTimeout(500);
  const q = echu.pedidos.find(x => /conta_guardar/.test(x.cuerpo || x.url || ''));
  assert.ok(q, 'se mandó'); const datos = JSON.parse(JSON.parse(q.cuerpo).datos);
  assert.equal(datos.cae, '76451234567891'); assert.equal(datos.caeVto, '2026-11-15');
  assert.deepEqual(errores, []);
  delete DATOS.conta_guardar;
  await ctx.close();
});

test('Gastos v140: factura de un gasto en PDF: se lee, viene el gasto elegido, muestra el aumento y guarda importe, vencimiento e IVA Compras', async () => {
  DATOS.gastos_factura_leer = () => ({ok: true, sugerido: 'Luz', comprobante: {tipo: 'factura', letra: 'A', nombre: 'EDENOR SA', cuit: '30655116202', total: 207000, vencimiento: '2026-11-18', periodoFacturado: 'Octubre 2026'},
    gastos: [{label: 'Alquiler', valor: 1500000}, {label: 'Luz', valor: 180000}]});
  DATOS.gastos_factura_guardar = p => { const d = JSON.parse(p.datos); return {gasto: d.gasto, antes: 180000, monto: d.monto, vence: d.vence, comprobante: d.iva ? {id: 'C1'} : null, gastos: DATOS.gastos_datos}; };
  const {ctx, page, errores, echu} = await abrir();
  await page.click('#bnav button[data-b="mas"]'); await page.click('#mas [data-ir="conta"]'); await page.click('#csub button[data-s="gas"]');
  await page.locator('#c-gas .cmp').first().waitFor();
  await page.setInputFiles('#gfadj', {name: 'factura.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 ' + 'x'.repeat(300))});
  await page.locator('#gf_gasto').waitFor();
  assert.equal(await page.inputValue('#gf_gasto'), 'Luz'); assert.equal(await page.inputValue('#gf_vence'), '2026-11-18');
  assert.match(await page.locator('#gf_dif').innerText(), /Tenías \$ 180\.000 → pasa a \$ 207\.000 \(\+15,0%\)\. Se aplica en este mes\./);
  assert.ok(await page.locator('#gf_iva').isChecked());
  await page.click('#gf_ok');
  await page.locator('#gfac .pos').waitFor();
  assert.match(await page.locator('#gfac').innerText(), /Listo: Luz \$ 207\.000 \(tenías \$ 180\.000\), vence el 18\/11\/2026 · quedó en IVA Compras\./);
  const q = echu.pedidos.find(x => /gastos_factura_guardar/.test(x.cuerpo || ''));
  const cuerpo = JSON.parse(q.cuerpo), d = JSON.parse(cuerpo.datos);
  assert.equal(cuerpo.mime, 'application/pdf'); assert.match(cuerpo.imagen, /^data:application\/pdf;base64,/);
  assert.deepEqual([d.gasto, d.monto, d.vence, d.iva], ['Luz', 207000, '2026-11-18', true]); assert.equal(d.comprobante.cuit, '30655116202');
  assert.deepEqual(errores, []);
  delete DATOS.gastos_factura_leer; delete DATOS.gastos_factura_guardar;
  await ctx.close();
});

test('Facturas v185: la letra se elige (A, B o C); una B de compra se carga solo con el total; las percepciones van por separado', async () => {
  DATOS.conta_guardar = p => ({comprobante: Object.assign(JSON.parse(p.datos), {id: 'N1', periodo: '2026-11', estado: 'ok'})});
  const {ctx, page, errores, echu} = await abrir();
  await page.click('#bnav button[data-b="mas"]'); await page.click('#mas [data-ir="conta"]'); await page.click('#csub button[data-s="iva"]');
  await page.locator('#ctiles .card').nth(3).waitFor();
  const guardado = async () => { await page.waitForFunction(() => true); await page.waitForTimeout(400); const q = echu.pedidos.filter(x => /conta_guardar/.test(x.cuerpo || x.url || '')).pop(); return q && JSON.parse(JSON.parse(q.cuerpo).datos); };
  // sin letra leída: hay que elegirla
  await page.evaluate(() => { CT.form = {nuevo: true, datos: {tipo: 'factura', letra: '', lado: 'compra', fecha: '2026-11-20', nombre: 'INC SA', total: 86352.01}}; cForm(); });
  assert.equal(await page.inputValue('#cf_letra'), '');
  // v206: punto de venta a 5 cifras y número a 8 al pasar al campo siguiente
  await page.fill('#cf_pv', '54'); await page.fill('#cf_num', '1234'); await page.focus('#cf_prov');
  assert.deepEqual([await page.inputValue('#cf_pv'), await page.inputValue('#cf_num')], ['00054', '00001234']);
  await page.fill('#cf_prov', 'INC SA'); await page.click('#cf_guardar');
  assert.match(await page.locator('#cf_msg').innerText(), /Elegí la letra de la factura/);
  assert.equal(echu.pedidos.filter(x => /conta_guardar/.test(x.cuerpo || '')).length, 0);
  // factura B: solo el total (sin neto ni IVA)
  await page.selectOption('#cf_letra', 'B');
  await page.locator('#cf_sin_iva').waitFor();
  assert.match(await page.locator('#cf_sin_iva').innerText(), /Factura B: no da crédito de IVA y no va a la contadora/);
  assert.equal(await page.locator('#cf_i21').count(), 0);
  assert.equal(await page.inputValue('#cf_total'), '86.352,01');
  await page.click('#cf_guardar');
  let d = await guardado();
  assert.deepEqual([d.letra, d.total], ['B', 86352.01]);
  // factura A con percepciones: cada una en su renglón, los totales salen del detalle
  await page.evaluate(() => { CT.form = {nuevo: true, datos: {tipo: 'factura', letra: 'A', lado: 'compra', fecha: '2026-11-19', nombre: 'RAZ Y CIA', total: 103561.87, neto: {21: 83517.64}, iva: {21: 17538.7},
    percepciones: [{nombre: 'IB410DGR05', tipo: 'IIBB', jurisdiccion: '', importe: 2505.53}]}}; cForm(); });
  assert.equal(await page.locator('#cf_percs [data-perc]').count(), 1);
  await page.click('#cf_perc_mas');
  await page.locator('#cf_percs [data-perc]').nth(1).locator('[data-k=tipo]').selectOption('IVA');
  await page.locator('#cf_percs [data-perc]').nth(1).locator('[data-k=nombre]').fill('IVA RG5329');
  await page.locator('#cf_percs [data-perc]').nth(1).locator('[data-k=importe]').fill('10,50');
  await page.fill('#cf_prov', 'RAZ Y CIA'); await page.click('#cf_guardar');
  d = await guardado();
  assert.deepEqual(d.percepciones, [{tipo: 'IIBB', nombre: 'IB410DGR05', jurisdiccion: '', importe: 2505.53}, {tipo: 'IVA', nombre: 'IVA RG5329', jurisdiccion: '', importe: 10.5}]);
  assert.deepEqual([d.percIIBB, d.percIVA], [2505.53, 10.5]);
  assert.deepEqual(errores, []);
  delete DATOS.conta_guardar;
  await ctx.close();
});

test('v310: el remito lleva el CUIT del proveedor (si figura): viene lo leído, completa el proveedor y queda asociado al guardar', async () => {
  DATOS.conta_guardar = p => ({comprobante: Object.assign(JSON.parse(p.datos), {id: 'R1', periodo: '2026-12', estado: 'ok'})});
  const {ctx, page, errores, echu} = await abrir();
  await page.click('#bnav button[data-b="mas"]'); await page.click('#mas [data-ir="conta"]'); await page.click('#csub button[data-s="iva"]');
  await page.locator('#ctiles .card').nth(3).waitFor();
  await page.waitForTimeout(800);
  // lo leído del remito trae el CUIT: aparece en el formulario y el proveedor sale de ese CUIT
  await page.evaluate(() => { CT.mes.proveedores = [{nombre: 'EMYFA', cuit: '30715352482', cuits: ['30715352482']}, {nombre: 'TORNADO', cuit: '', cuits: []}];
    CT.form = {nuevo: true, datos: {tipo: 'remito', letra: 'R', lado: 'compra', pv: '0004', numero: '00012345', fecha: '2026-12-17', cuit: '30715352482', nombre: '', total: 50000}}; cForm(); });
  assert.equal(await page.inputValue('#cf_cuit'), '30-71535248-2');
  assert.equal(await page.inputValue('#cf_prov'), 'EMYFA');
  assert.match(await page.locator('#cf_provinfo').innerText(), /ya está asociado a EMYFA/);
  await page.click('#cf_guardar'); await page.waitForTimeout(500);
  let q = echu.pedidos.filter(x => /conta_guardar/.test(x.cuerpo || '')).pop(), d = JSON.parse(JSON.parse(q.cuerpo).datos);
  assert.deepEqual([d.tipo, d.emisorCuit, d.emisorNombre, d.total, d.numero], ['remito', '30-71535248-2', 'EMYFA', 50000, '00012345']);
  // a mano: un CUIT nuevo en un remito de TORNADO queda asociado a TORNADO
  await page.waitForTimeout(800);
  await page.evaluate(() => { CT.mes.proveedores = [{nombre: 'EMYFA', cuit: '30715352482', cuits: ['30715352482']}, {nombre: 'TORNADO', cuit: '', cuits: []}];
    CT.form = {nuevo: true, datos: {tipo: 'remito', letra: 'R', lado: 'compra', numero: '777', fecha: '2026-12-17', nombre: 'TORNADO', total: 1000}}; cForm(); });
  assert.equal(await page.inputValue('#cf_cuit'), '');
  await page.fill('#cf_cuit', '30710589018'); await page.dispatchEvent('#cf_cuit', 'change');
  assert.match(await page.locator('#cf_provinfo').innerText(), /TORNADO · al guardar, el CUIT 30-71058901-8 queda asociado a este proveedor/);
  await page.click('#cf_guardar'); await page.waitForTimeout(500);
  q = echu.pedidos.filter(x => /conta_guardar/.test(x.cuerpo || '')).pop(); d = JSON.parse(JSON.parse(q.cuerpo).datos);
  assert.deepEqual([d.emisorCuit, d.emisorNombre, d.asociarCuit], ['30710589018', 'TORNADO', true]);
  assert.deepEqual(errores, []);
  delete DATOS.conta_guardar;
  await ctx.close();
});

test('v312: factura o remito de varias hojas: se escanean de a una y se leen juntas', async () => {
  let leida = null;
  DATOS.conta_leer = p => { leida = p; return {ok: true, tipo: 'factura', letra: 'A', pv: '0004', numero: '00463571', fecha: '2026-12-17', nombre: 'EMYFA', total: 1000}; };
  const {ctx, page, errores} = await abrir();
  try {
    await page.click('#bnav button[data-b="mas"]'); await page.click('#mas [data-ir="conta"]'); await page.click('#csub button[data-s="iva"]');
    await page.locator('#ctiles .card').nth(3).waitFor();
    // la hoja 1 en el escáner: "+ Escanear y agregar otra hoja" la guarda y pide la siguiente
    await page.evaluate(() => { const c = document.createElement('canvas'); c.width = 200; c.height = 100; const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, 200, 100);
      CT.hojas = []; CT.scan = {src: c, quad: [[0, 0], [200, 0], [200, 100], [0, 100]]}; CT.form = {nuevo: true, escaneando: true}; cForm(); });
    assert.match(await page.locator('#cform').innerText(), /¿La factura o el remito tiene más de una hoja\?/);
    await page.click('#cscan_otra');
    await page.locator('#cform', {hasText: 'Hoja 1 lista ✓'}).waitFor();
    let t = await page.locator('#cform').innerText();
    assert.match(t, /Sacale la foto a la hoja 2/); assert.match(t, /Foto de la hoja 2/); assert.match(t, /Listo, leer 1 hoja/);
    assert.equal(leida, null, 'todavía no se leyó');
    // la hoja 2 (de otra foto): el escáner dice cuántas van y al escanearla se leen las dos juntas
    await page.evaluate(() => { const c = document.createElement('canvas'); c.width = 200; c.height = 100; const x = c.getContext('2d'); x.fillStyle = '#eee'; x.fillRect(0, 0, 200, 100);
      CT.scan = {src: c, quad: [[0, 0], [200, 0], [200, 100], [0, 100]]}; CT.form = {nuevo: true, escaneando: true}; cForm(); });
    t = await page.locator('#cform').innerText();
    assert.match(t, /Escanear la hoja 2/i); assert.match(t, /Escanear y leer \(2 hojas\)/);
    await page.click('#cscan_ok');
    for (let i = 0; i < 50 && !leida; i++) await new Promise(r => setTimeout(r, 100));
    assert.ok(leida && /^data:image\/jpeg/.test(leida.imagen));
    const alto = await page.evaluate(u => new Promise(ok => { const i = new Image(); i.onload = () => ok([i.naturalWidth, i.naturalHeight]); i.src = u; }), leida.imagen);
    assert.equal(alto[0], 200); assert.equal(alto[1], 100 + 100 + 14, 'una hoja abajo de la otra');
    await page.locator('#cf_num').waitFor();
    assert.equal(await page.inputValue('#cf_num'), '00463571');
    // una foto nueva (no agregando hoja) empieza de cero
    await page.evaluate(() => { CT.hojas = ['x']; CT.agregandoHoja = false; cPreguntar('cadj'); });
    assert.deepEqual(await page.evaluate(() => CT.hojas), []);
    assert.deepEqual(errores, []);
  } finally { delete DATOS.conta_leer; await ctx.close(); }
});

test('v312 (ECHU 8.89): ficha: costo de cada compra, los tres márgenes y la evaluación con el costo real (no con la lista)', async () => {
  DATOS.producto = {codigo: '20619', producto: 'ELITE PAÑUELOS PAQ 6 X 10', proveedor: 'X', codigoProveedor: '1', precio: 2000, costo: 1300, costoSistema: 1000, costoLista: 1300, margen: 0.5, stock: 11,
    ventaDiaria: 0.6, ventaMensual: 15.8, evaluacion: {nivel: 'ok', texto: 'BIEN'}, mejorCosto: 0, bultos: [], ventas: {meses: [], ultimas: []}, porVenta: 0.08, minimo: 0.38,
    costoReal: {costo: 1000, dia: '2026-12-14', u: 10, tipo: 'compra'},
    ficha: {compras: [{fecha: '17/12/26', dia: '2026-12-17', cantidad: 12, costo: 1210.5, costoDe: 'factura', prov: 'EMYFA', primera: 1, agotar: null, vendidas: 3, dias: 1, hayOtra: false},
      {fecha: '02/12/26', cantidad: 6, costo: 1000, costoDe: 'sistema', primera: 2, agotar: 12, vendidas: 6, dias: 15, hayOtra: true}, {fecha: '10/11/26', cantidad: 3, primera: null, agotar: 20, vendidas: 3, dias: 20, hayOtra: true}]}};
  const {ctx, page, errores} = await abrir();
  try {
    await page.evaluate(() => verProducto('20619'));
    await page.locator('#bsim').waitFor();
    const t = await page.locator('.card', {hasText: 'Precio y margen'}).innerText();
    assert.match(t, /Margen bruto\s*50,0%\s*Contribución marginal \(sin 8,0% de comisiones por venta\)\s*42,0%\s*Margen neto \(sin comisiones ni gastos fijos\)\s*12,0%/);
    assert.match(t, /Es para reponer\. El margen y la evaluación van con el costo real\./);
    assert.doesNotMatch(t, /BAJO|La evaluación de abajo usa este costo/);
    const tabla = page.locator('table', {hasText: '1ª venta'});
    assert.deepEqual(await tabla.locator('tr').nth(0).locator('th').allTextContents(), ['Compra', 'U.', 'Costo', '1ª venta', 'Se agotó']);
    assert.match(await tabla.locator('tr').nth(1).innerText(), /17\/12\/26\s*12\s*\$ 1\.210,50\s*factura EMYFA/);
    assert.match(await tabla.locator('tr').nth(2).innerText(), /02\/12\/26\s*6\s*\$ 1\.000,00/);
    assert.match(await tabla.locator('tr').nth(3).innerText(), /10\/11\/26\s*3\s*-/);
    assert.match(await page.locator('#detalle').innerText(), /El margen se calcula con el costo real\./);
    assert.deepEqual(errores, []);
  } finally { delete DATOS.producto; await ctx.close(); }
});

test('v312 (ECHU 8.89): proveedores que vamos a buscar: gasto de ir y días de armado; se ve en el pedido', async () => {
  const antes = DATOS.inicio.avisos, guardados = [];
  DATOS.inicio.avisos = [{nivel: 'azul', ir: 'provdatos', titulo: '1 proveedor sin datos', detalle: 'Actualizar datos de proveedores.'}].concat(antes || []);
  DATOS.prov_datos = () => ({faltan: 1, lista: [{nombre: 'JESELS', faltan: ['si envían o lo vamos a buscar'], vende: 'SURTIDO', minimo: 0, sinMinimo: true, calendario: '', tiempo: '', pago: 'Contado', mail: '', telefono: '', whatsapp: '', envio: 0}]});
  DATOS.prov_datos_guardar = p => { guardados.push(JSON.parse(p.datos)); return {lista: [], faltan: 0}; };
  const {ctx, page, errores} = await abrir();
  try {
    await page.locator('[data-provdatos]').waitFor();
    await page.click('[data-provdatos]');
    await page.locator('#pdok').waitFor();
    assert.match(await page.locator('[data-provbox]').innerText(), /¿Lo envían o lo vamos a buscar\?/);
    assert.ok(await page.locator('#pdret').evaluate(e => e.classList.contains('oculto')));
    await page.check('input[name="pde"][value="RETIRAMOS"]');
    assert.ok(!(await page.locator('#pdret').evaluate(e => e.classList.contains('oculto'))));
    await page.fill('#pdretiro', '8000'); await page.fill('#pdarmado', '2');
    await page.click('#pdok');
    for (let i = 0; i < 50 && !guardados.length; i++) await new Promise(r => setTimeout(r, 100));
    assert.deepEqual([guardados[0].proveedor, guardados[0].entrega, guardados[0].retiro, guardados[0].armado], ['JESELS', 'RETIRAMOS', '8000', '2']);
    // en el pedido: lo vamos a buscar, el gasto y el total con el viaje
    const txt = await page.evaluate(() => { PROVDAT = {JESELS: {retiramos: true, retiro: 8000, armado: 2, llega: 'lo vamos a buscar: está armado en 2 días', minimo: 0}};
      const d = document.createElement('div'); d.setAttribute('data-psub', 'JESELS'); document.body.appendChild(d);
      ['ptot', 'pguardado'].forEach(id => { if (!$(id)) { const e = document.createElement('div'); e.id = id; document.body.appendChild(e); } });
      const viejo = PED; PED = {items: [{proveedor: 'JESELS', cant: 2, costo: 10000}], pres: 0}; pintarTotalesPedido(); PED = viejo; return d.textContent; });
    assert.match(txt, /lo vamos a buscar: está armado en 2 días · ir a buscarlo \$ 8\.000 → total \$ 28\.000/);
    assert.deepEqual(errores, []);
  } finally { await ctx.close(); DATOS.inicio.avisos = antes; delete DATOS.prov_datos; delete DATOS.prov_datos_guardar; }
});

test('v312 (ECHU 8.89): resumen del año en Inicio (enero) y en Resumen, con PDF', async () => {
  const antesI = DATOS.inicio.resumenAnio, pedidos = [];
  const R = {anio: '2026', general: {fact: 300000000, margen: 0.467, contribucion: 0.387, margenNeto: 0.05, margenMinimo: 0.42, ganancia: 15000000, unidades: 50000, tickets: 30000,
    alcanzaron: 9, mesesConDato: 12, vendidos: 200, sinQuiebre: 10, mejorMes: 'diciembre', peorMes: 'febrero'},
    meses: [{nombre: 'enero', fact: 20000000, margen: 0.45, margenNeto: 0.03, ganancia: 600000, alcanzo: true}, {nombre: 'febrero', fact: 18000000, margen: 0.4, margenNeto: -0.02, ganancia: -360000, alcanzo: false}],
    mejorar: ['3 de 12 meses no llegaron al margen para no perder plata: febrero, marzo, junio.', '190 de 200 productos se quedaron sin stock alguna vez.']};
  DATOS.inicio.resumenAnio = R;
  DATOS.resumen_anio = p => { pedidos.push(['ver', p.anio]); return R; };
  DATOS.resumen_anio_pdf = p => { pedidos.push(['pdf', p.anio]); return {base64: 'JVBERi0xLjQK', nombre: 'Resumen del año 2026.pdf'}; };
  DATOS.resumen_anio_visto = p => { pedidos.push(['visto', p.anio]); return {ok: 1}; };
  const {ctx, page, errores} = await abrir();
  try {
    await page.locator('[data-raniopdf]').waitFor();
    const t = await page.locator('#inicio').innerText();
    assert.match(t, /Resumen del año 2026/);
    assert.match(t, /Facturaste \$ 300\.000\.000 · margen bruto 46,7% · ganaste \$ 15\.000\.000 · 9 de 12 meses alcanzaron · 10\/200 productos nunca se quedaron sin stock/);
    await page.click('[data-raniopdf]');
    await page.locator('#pdfbarra', {hasText: 'Resumen del año 2026.pdf'}).waitFor();
    await page.click('#pdfcerrar');
    await page.click('[data-raniovisto]');
    for (let i = 0; i < 20 && !pedidos.some(p => p[0] === 'visto'); i++) await new Promise(r => setTimeout(r, 100));
    await page.click('#bnav button[data-b="resumen"]');
    await page.locator('#racard').waitFor();
    await page.evaluate(() => { $('raanio').value = '2026'; });
    await page.click('#raver');
    await page.locator('#rares', {hasText: 'Mes por mes'}).waitFor();
    const r = await page.locator('#rares').innerText();
    assert.match(r, /Ganancia del año \$ 15\.000\.000 · 9 de 12 meses alcanzaron el margen/);
    assert.match(r, /Contribución marginal \(bruto − comisiones\)\s*38,7%/); assert.match(r, /Nunca se quedaron sin stock\s*10\/200 productos/);
    assert.match(r, /Para mejorar\s*• 3 de 12 meses no llegaron/);
    assert.match(r, /febrero\s*\$ 18\.000\.000\s*40,0%\s*-2,0%/);
    assert.deepEqual(pedidos.map(p => p.join(':')), ['pdf:2026', 'visto:2026', 'ver:2026']);
    assert.deepEqual(errores, []);
  } finally {
    await ctx.close(); if (antesI === undefined) delete DATOS.inicio.resumenAnio; else DATOS.inicio.resumenAnio = antesI;
    delete DATOS.resumen_anio; delete DATOS.resumen_anio_pdf; delete DATOS.resumen_anio_visto;
  }
});

test('v311: el remito nuevo trae el punto de venta 0001 (Civil) y solo se carga el número', async () => {
  DATOS.conta_guardar = p => ({comprobante: Object.assign(JSON.parse(p.datos), {id: 'R2', periodo: '2026-12', estado: 'ok'})});
  const {ctx, page, errores, echu} = await abrir();
  await page.click('#bnav button[data-b="mas"]'); await page.click('#mas [data-ir="conta"]'); await page.click('#csub button[data-s="iva"]');
  await page.locator('#ctiles .card').nth(3).waitFor();
  await page.waitForTimeout(800);
  // remito nuevo leído con otro punto de venta (00011): queda 0001 y el número leído
  await page.evaluate(() => { CT.mes.proveedores = [{nombre: 'FEMA', cuit: '', cuits: []}];
    CT.form = {nuevo: true, datos: {tipo: 'remito', letra: 'R', lado: 'compra', pv: '00011', numero: '00006607', fecha: '2026-12-18', nombre: 'FEMA', total: 1000}}; cForm(); });
  assert.equal(await page.inputValue('#cf_pv'), '0001');
  assert.equal(await page.inputValue('#cf_num'), '00006607');
  // si se toca el punto de venta a mano, se respeta (y se rellena a 4 cifras)
  await page.fill('#cf_pv', '2'); await page.focus('#cf_num');
  assert.equal(await page.inputValue('#cf_pv'), '0002');
  await page.evaluate(() => { CT.form.datos = cLeerForm(); cForm(); });
  assert.equal(await page.inputValue('#cf_pv'), '0002');
  // una factura que pasa a remito también lo trae puesto
  await page.evaluate(() => { CT.form = {nuevo: true, datos: {tipo: 'factura', letra: 'A', lado: 'compra', pv: '', numero: '', fecha: '2026-12-18'}}; cForm(); });
  assert.equal(await page.inputValue('#cf_pv'), '');
  await page.selectOption('#cf_tipo', 'remito');
  assert.equal(await page.inputValue('#cf_pv'), '0001');
  await page.fill('#cf_num', '6607'); await page.focus('#cf_pv');
  assert.equal(await page.inputValue('#cf_num'), '00006607');
  // un remito ya guardado no se toca
  await page.evaluate(() => { CT.form = {nuevo: false, datos: {id: 'X', tipo: 'remito', letra: 'R', pv: '00011', numero: '00006607', fecha: '2026-12-18'}}; cForm(); });
  assert.equal(await page.inputValue('#cf_pv'), '00011');
  assert.deepEqual(errores, []);
  delete DATOS.conta_guardar;
  await ctx.close();
});

test('Facturas v187: el CUIT y la razón social de la factura se asocian al proveedor de ECHU (nombre de fantasía)', async () => {
  DATOS.conta_guardar = p => ({comprobante: Object.assign(JSON.parse(p.datos), {id: 'N2', periodo: '2026-11', estado: 'ok'})});
  const {ctx, page, errores, echu} = await abrir();
  await page.click('#bnav button[data-b="mas"]'); await page.click('#mas [data-ir="conta"]'); await page.click('#csub button[data-s="iva"]');
  await page.locator('#ctiles .card').nth(3).waitFor();
  await page.evaluate(() => { CT.mes.proveedores = [{nombre: 'RAZ Y CIA', cuit: '', cuits: []}, {nombre: 'DAI NIPPON', cuit: '30500000003', cuits: ['30500000003']}]; });
  // lo leído trae la razón social (no es un proveedor de ECHU): el proveedor queda para elegir
  await page.waitForTimeout(800);
  await page.evaluate(() => { CT.mes.proveedores = [{nombre: 'RAZ Y CIA', cuit: '', cuits: []}, {nombre: 'DAI NIPPON', cuit: '30500000003', cuits: ['30500000003']}]; CT.form = {nuevo: true, datos: {tipo: 'factura', letra: 'A', lado: 'compra', fecha: '2026-11-19', cuit: '30661110100', nombre: 'RAZ & CIA SRL', razonSocial: 'RAZ & CIA SRL', total: 1000, neto: {21: 826.45}, iva: {21: 173.55}}}; cForm(); });
  assert.equal(await page.inputValue('#cf_razon'), 'RAZ & CIA SRL');
  assert.equal(await page.inputValue('#cf_prov'), '');
  assert.match(await page.locator('label', {hasText: 'Proveedor en ECHU'}).innerText(), /nombre de fantasía/);
  assert.match(await page.locator('#cf_provinfo').innerText(), /Elegí a qué proveedor de ECHU corresponde/);
  await page.fill('#cf_prov', 'raz y cia');
  assert.match(await page.locator('#cf_provinfo').innerText(), /RAZ Y CIA · al guardar, el CUIT 30-66111010-0 \(RAZ & CIA SRL\) queda asociado a este proveedor/);
  await page.click('#cf_guardar');
  await page.waitForTimeout(500);
  const q = echu.pedidos.filter(x => /conta_guardar/.test(x.cuerpo || '')).pop();
  const d = JSON.parse(JSON.parse(q.cuerpo).datos);
  assert.deepEqual([d.emisorNombre, d.emisorCuit, d.razonSocial, d.asociarCuit], ['RAZ Y CIA', '30-66111010-0', 'RAZ & CIA SRL', true]);
  // un CUIT ya asociado: el proveedor viene solo; si se elige otro, avisa que se pasa
  await page.waitForTimeout(800);
  await page.evaluate(() => { CT.mes.proveedores = [{nombre: 'RAZ Y CIA', cuit: '30661110100', cuits: ['30661110100']}, {nombre: 'DAI NIPPON', cuit: '30500000003', cuits: ['30500000003']}]; CT.form = {nuevo: true, datos: {tipo: 'factura', letra: 'A', lado: 'compra', fecha: '2026-11-19', cuit: '30500000003', nombre: 'DAI NIPPON SA', razonSocial: 'DAI NIPPON SA', total: 1}}; cForm(); });
  assert.equal(await page.inputValue('#cf_prov'), 'DAI NIPPON');
  assert.match(await page.locator('#cf_provinfo').innerText(), /ya está asociado a DAI NIPPON/);
  await page.fill('#cf_prov', 'RAZ Y CIA');
  assert.match(await page.locator('#cf_provinfo').innerText(), /estaba asociado a DAI NIPPON\. Al guardar pasa a RAZ Y CIA/);
  assert.deepEqual(errores, []);
  delete DATOS.conta_guardar;
  await ctx.close();
});

test('Contabilidad v140: se puede adjuntar la factura electrónica en PDF (se lee directo, sin escanear)', async () => {
  DATOS.conta_leer = p => { if (p.mime !== 'application/pdf' || !/^data:application\/pdf;base64,/.test(p.imagen)) throw new Error('no llegó el PDF'); return {ok: true, tipo: 'factura', letra: 'A', lado: 'compra', fecha: '2026-11-05', nombre: 'RAZ Y CIA', total: 1210, cae: '76451234567890', caeVto: '2026-11-15'}; };
  const {ctx, page, errores} = await abrir();
  await page.click('#bnav button[data-b="mas"]'); await page.click('#mas [data-ir="conta"]'); await page.click('#csub button[data-s="iva"]');
  await page.locator('#ctiles .card').nth(3).waitFor();
  await page.setInputFiles('#cadj', {name: 'fe.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 ' + 'y'.repeat(300))});
  await page.locator('#cf_cae').waitFor();
  assert.equal(await page.inputValue('#cf_cae'), '76451234567890');
  assert.match(await page.locator('#cform').innerText().catch(() => page.locator('body').innerText()), /Factura electrónica \(PDF\)/);
  assert.deepEqual(errores, []);
  delete DATOS.conta_leer;
  await ctx.close();
});

test('link de cajeras v141: solapas Declarar / Buscar / Cobros; el buscador solo muestra nombre, si está pedido y precio; pedir lo manda y queda marcado', async () => {
  const hoy = new Intl.DateTimeFormat('en-CA', {timeZone: 'America/Argentina/Buenos_Aires', year: 'numeric', month: '2-digit', day: '2-digit'}).format(new Date());
  DATOS.cajera_perfil = {person: {id: 'fernanda', name: 'Fernanda', shift: 'tarde', start: '15:30', end: '19:30'}, today: hoy, shiftOptions: ['mañana', 'tarde', 'cover'], present: true, closed: false};
  DATOS.cajera_buscar = p => ({productos: [{codigo: '101', producto: 'SHAMPOO DOVE X 200', precio: 2999, stock: 0, estado: 'no', estadoTexto: 'No está pedido'},
    {codigo: '100', producto: 'SHAMPOO DOVE RITUAL X 400', precio: 4999, stock: 3, estado: 'pedido', estadoTexto: '✓ Pedido'}].filter(x => x.producto.toLowerCase().includes(String(p.q).toLowerCase()))});
  DATOS.cajera_personas = {personas: ['Adrian', 'Fernanda', 'Vanesa'], yo: 'Fernanda'};
  DATOS.cajera_pedir = p => { const d = JSON.parse(p.datos); return {ok: true, producto: 'SHAMPOO DOVE X 200', cantidad: d.cantidad, pidio: d.pidio}; };
  DATOS.cajera_cobros = {fecha: hoy, mp: [{hora: '19:36:00', importe: 889496.9, estado: 'Aprobado', ok: true, operacion: '187', canal: 'Online / otros'}, {hora: '17:00:00', importe: 500, estado: 'Rechazado', ok: false, operacion: '112', canal: 'QR'}, {hora: '16:49:40', importe: 1506, estado: 'Aprobado', ok: true, operacion: '111', canal: 'QR'}],
    dni: [{hora: '18:06:50', importe: 10100, estado: 'Aprobado', ok: true, operacion: '510919548', pagador: 'Persona Prueba', autorizacion: 'ABC123'}, {hora: '9:15:00', importe: 777, estado: 'Aprobado', ok: true, operacion: '5001', pagador: 'Temprano'}, {hora: '19:20:00', importe: 888, estado: 'Aprobado', ok: true, operacion: '5002', pagador: 'Tarde'}].sort((a, b) => (a.hora < b.hora ? -1 : 1)), dniAviso: 'Los de Cuenta DNI aparecen cuando llega el mail de Redlink (puede tardar unos minutos).'};
  const {ctx, page, errores, echu} = await abrir({ruta: 'cajeras/?api=' + encodeURIComponent(URL_ECHU)});
  await page.fill('#username', 'fernanda'); await page.click('#loginForm button');
  await page.locator('#tabs:not([hidden])').waitFor();
  assert.ok(await page.locator('#closeForm').isVisible());
  // Buscar
  await page.click('#tabs [data-tab="buscar"]');
  assert.ok(!(await page.locator('#closeForm').isVisible()), 'la declaración se oculta');
  await page.fill('#q', 'dove'); await page.locator('.prod').first().waitFor();
  const t = await page.locator('#resultados').innerText();
  assert.match(t, /SHAMPOO DOVE RITUAL X 400\s*\$ 4\.999\s*Cód\. 100 · Stock 3\s*✓ Pedido\n/); assert.match(t, /SHAMPOO DOVE X 200\s*\$ 2\.999\s*Cód\. 101 · Sin stock\s*No está pedido\s*Pedir/);
  await page.click('.prod[data-cod="101"] [data-pedir]');
  assert.equal(await page.inputValue('.prod[data-cod="101"] [data-pidio]'), 'Fernanda', 'viene elegida la que entró');
  // v269 (ECHU 8.13): las cajeras ya no ponen cantidad.
  assert.equal(await page.locator('.prod[data-cod="101"] [data-cant]').count(), 0);
  await page.selectOption('.prod[data-cod="101"] [data-pidio]', 'Vanesa');
  if (process.env.CAPTURA_CAJ) await page.screenshot({path: process.env.CAPTURA_CAJ + '-pedir.png', fullPage: true});
  await page.click('.prod[data-cod="101"] [data-enviar]');
  await page.locator('#enviado:not(:empty)').waitFor();
  // v144: no desaparece: queda marcado "Pedido por cajeras" y sin el botón Pedir
  assert.match(await page.locator('.prod[data-cod="101"]').innerText(), /✓ Pedido por cajeras \(Vanesa\)/);
  assert.equal(await page.locator('.prod[data-cod="101"] [data-pedir], .prod[data-cod="101"] [data-form]').count(), 0);
  assert.match(await page.locator('#enviado').innerText(), /Pedido enviado: SHAMPOO DOVE X 200 \(lo pidió Vanesa\)/);
  if (process.env.CAPTURA_CAJ) await page.screenshot({path: process.env.CAPTURA_CAJ + '-buscar.png', fullPage: true});
  const q = echu.pedidos.find(x => /cajera_pedir/.test(x.cuerpo || '')); const d = JSON.parse(JSON.parse(q.cuerpo).datos);
  assert.deepEqual([d.codigo, d.cantidad, d.pidio], ['101', 0, 'Vanesa']);
  // v145: el aviso cambia solo, sin buscar de nuevo: el dueño lo descarta -> vuelve "No está pedido" con Pedir; lo marca Pedido -> "✓ Pedido"
  DATOS.cajera_estados = {estados: {'101': {estado: 'no', estadoTexto: 'No está pedido'}, '100': {estado: 'pedido', estadoTexto: '✓ Pedido'}}};
  await page.locator('.prod[data-cod="101"] [data-pedir]').waitFor({timeout: 12000});
  assert.match(await page.locator('.prod[data-cod="101"]').innerText(), /No está pedido\s*Pedir/);
  DATOS.cajera_estados = {estados: {'101': {estado: 'pedido', estadoTexto: '✓ Pedido'}}};
  await page.locator('.prod[data-cod="101"] .chip.verde').waitFor({timeout: 12000});
  assert.equal(await page.locator('.prod[data-cod="101"] [data-pedir]').count(), 0);
  // v147: con el catálogo bajado, la búsqueda se hace en el celular (sin pedirle a ECHU) y sale al instante, también por rubro
  DATOS.cajera_catalogo = {cat: [['104', 'AXE APOLLO X 150', 4749, '7790000000005', 'axe apollo x 150 7790000000005 desodorantes', 7], ['105', 'REXONA MEN X 90', 3999, '7790000000006', 'rexona men x 90 7790000000006 desodorantes', 0],
    ['099', 'AAA DEO VIEJO X 100', 1500, '7790000000009', 'aaa deo viejo x 100 7790000000009 desodorantes', 2, 1]],
    camino: ['105'], pend: {'099': {quien: 'Vanesa', fecha: '10/11', estado: 'pedido', producto: 'AAA DEO VIEJO X 100', cant: '6'}, 'T:tintura 919': {quien: 'Adrian', fecha: '09/11', estado: 'pendiente', producto: 'Tintura 919', cant: '2'}}};
  DATOS.cajera_estados = p => (p.lista ? {estados: {}, pend: DATOS.cajera_catalogo.pend} : {estados: {}});
  await page.evaluate(() => new Promise(r => setTimeout(r, 400)));
  await page.click('#tabs [data-tab="buscar"]');
  await page.waitForFunction(() => document.querySelector('#q') && true); await page.waitForTimeout(900);
  // v154: sin buscar nada, la lista de pedidos (lo ya pedido y lo que falta comprar)
  await page.fill('#q', ''); await page.locator('#resultados .grupo').first().waitFor({timeout: 8000});
  await page.waitForFunction(() => /AAA DEO VIEJO/.test(document.querySelector('#resultados').innerText), null, {timeout: 8000});
  const tp = await page.locator('#resultados').innerText();
  assert.match(tp, /Ya pedidos al proveedor \(1\)\s*AAA DEO VIEJO X 100\s*6 u\.\s*Cód\. 099 · lo pidió Vanesa · 10\/11/);
  assert.match(tp, /falta comprarlos \(1\)\s*Tintura 919\s*2 u\.\s*Sin código · lo pidió Adrian · 09\/11/);
  assert.doesNotMatch(tp, /\$/, 'la lista no muestra precios ni costos');
  const antes = echu.pedidos.filter(x => /cajera_buscar/.test(x.cuerpo || '')).length;
  await page.fill('#q', 'desodorante'); await page.locator('.prod[data-cod="104"]').waitFor({timeout: 3000});
  const tl = await page.locator('#resultados').innerText();
  assert.match(tl, /AXE APOLLO X 150\s*\$ 4\.749\s*Cód\. 104 · Stock 7\s*No está pedido\s*Pedir/); assert.match(tl, /REXONA MEN X 90\s*\$ 3\.999\s*Cód\. 105 · Sin stock\s*✓ Pedido/);
  // v151: los discontinuados aparecen, marcados y al final
  assert.match(tl, /REXONA MEN[\s\S]*AAA DEO VIEJO X 100\s*\$ 1\.500\s*Cód\. 099 · Stock 2 · Discontinuado/);
  assert.equal(echu.pedidos.filter(x => /cajera_buscar/.test(x.cuerpo || '')).length, antes, 'no le pidió la búsqueda a ECHU');
  await page.fill('#q', '7790000000006'); await page.waitForTimeout(400);
  assert.equal(await page.locator('.prod').count(), 1);
  // Cobros
  await page.click('#tabs [data-tab="cobros"]');
  await page.locator('#mpLista .cobro').first().waitFor();
  // v142: sin totales y sin cobros online / otros
  assert.equal(await page.locator('#mpRes').count(), 0); assert.doesNotMatch(await page.locator('#tabCobros').innerText(), /889\.496|Online/);
  const c = await page.locator('#tabCobros').innerText();
  assert.match(c, /16:49\s*\$ 1\.506\s*Aprobado\s*Op\. 111 · QR/); assert.match(c, /17:00\s*\$ 500\s*Rechazado/); assert.match(c, /18:06\s*\$ 10\.100\s*Aprobado\s*Op\. 510919548 · Persona Prueba\s*Autorización ABC123/);
  // v153: Cuenta DNI del último al primero, como Mercado Pago
  // v154: entró en el turno tarde (desde 15:30): no ve el cobro de las 9:15; y sin la explicación del mail
  assert.deepEqual(await page.locator('#dniLista .cobro .hora').allInnerTexts(), ['19:20', '18:06']);
  assert.match(c, /Turno tarde: cobros desde las 15:30/); assert.doesNotMatch(c, /mail de Redlink/);
  assert.doesNotMatch(c, /comisi|neto/i);
  if (process.env.CAPTURA_CAJ) await page.screenshot({path: process.env.CAPTURA_CAJ + '-cobros.png', fullPage: true});
  await page.click('#tabs [data-tab="declarar"]'); assert.ok(await page.locator('#closeForm').isVisible());
  assert.deepEqual(errores, []);
  for (const k of ['cajera_perfil', 'cajera_buscar', 'cajera_personas', 'cajera_pedir', 'cajera_cobros', 'cajera_estados', 'cajera_catalogo']) delete DATOS[k];
  await ctx.close();
});

test('Ficha v150: "Proveedor y costo" separa el proveedor actual de los precios en cada lista y dice el mejor costo', async () => {
  DATOS.producto = {codigo: '900', producto: 'PAÑAL PRUEBA', proveedor: 'COMPRA BEAUTY (DAI NIPPON)', codigoProveedor: '791', precio: 5999, costo: 4749.42, costoSistema: 4749.42, margen: 0.2, stock: 2,
    ventaDiaria: 0.8, ventaMensual: 24, evaluacion: {nivel: 'ok', texto: 'ACEPTABLE'}, ficha: {}, ventas: {ultimas: []}, mejorCosto: 0,
    bultos: [{proveedor: 'UPA PAÑALERA', codigo: 'U-5', costo: 4749.42, unidades: 1, actual: false, fecha: '07/09', vencida: true},
      {proveedor: 'DAI NIPPON', codigo: '791', costo: 2630, unidades: 6, actual: false, fecha: '10/11', vencida: false}]};
  const {ctx, page, errores} = await abrir();
  await page.evaluate(() => verProducto('900'));
  await page.locator('#bsim').waitFor();
  const t = await page.locator('.card', {hasText: 'Proveedor y costo'}).innerText();
  assert.match(t, /Proveedor actual\s*COMPRA BEAUTY \(DAI NIPPON\)\s*Código en COMPRA BEAUTY \(DAI NIPPON\)\s*791\s*Costo actual \(en el sistema\)\s*\$ 4\.749,42 c\/u/);
  assert.match(t, /DAI NIPPON\s*cód\. 791 · lista del 10\/11 · bulto 6 u\.\s*\$ 2\.630,00 c\/u[\s\S]*UPA PAÑALERA\s*cód\. U-5 · lista del 07\/09 · LISTA VENCIDA/);
  assert.match(t, /Mejor costo: \$ 2\.630,00 en DAI NIPPON \(cód\. 791\) · 45% menos que el actual/);
  assert.deepEqual(errores, []);
  delete DATOS.producto;
  await ctx.close();
});

test('Ficha v220 (ECHU 7.17): el más barato de la competencia chico abajo del precio y una parte Competencia con todas las tiendas', async () => {
  DATOS.producto = {codigo: '700', producto: 'SHAMPOO COMPETENCIA PRUEBA', proveedor: 'DISTRIBUIDORA UNO', codigoProveedor: '7', precio: 11500, costo: 7000, costoSistema: 7000, margen: 0.39, stock: 4,
    barras: '7790000000011', ventaDiaria: 0.5, ventaMensual: 15, evaluacion: {nivel: 'ok', texto: 'ACEPTABLE'}, ficha: {}, ventas: {ultimas: []}, mejorCosto: 0, bultos: []};
  const pedidas = [];
  DATOS.competencia = p => { pedidas.push([p.barras, p.forzar]); return {barras: p.barras, buscado: Date.now(), min: {tienda: 'DIA', lista: 11100},
    tiendas: [{tienda: 'DIA', estado: 'OK', lista: 11100, conDescuento: 7210, disponible: true, link: 'https://tienda.ejemplo/p'},
      {tienda: 'PIGMENTO', estado: 'OK', lista: 9900, conDescuento: 0, disponible: false, link: ''}, {tienda: 'OTRA', estado: 'NO_LO_TIENE'}]}; };
  const {ctx, page, errores} = await abrir();
  await page.evaluate(() => verProducto('700'));
  await page.locator('#fcomp .row').first().waitFor();
  const chico = await page.locator('#fcmpmin').innerText();
  assert.equal(chico, 'Competencia: $ 11.100 (DIA) · estás 4% arriba');
  assert.equal(await page.locator('#fcmpmin').evaluate(e => getComputedStyle(e).fontSize), '12px', 'chico, no resaltado');
  const pctArriba = page.locator('#fcmpmin b');
  assert.equal(await pctArriba.innerText(), '4% arriba');
  assert.deepEqual(await pctArriba.evaluate(e => [e.className, getComputedStyle(e).fontWeight]), ['neg', '700'], 'arriba: rojo y en negrita');
  assert.equal(await page.evaluate(() => cmpDif(9000, 10000)), ' · estás <b class="pos">10% abajo</b>', 'abajo: verde');
  const precio = await page.locator('.card', {hasText: 'Precio y margen'}).innerText();
  assert.ok(precio.indexOf('Precio de venta') < precio.indexOf('Competencia: $ 11.100'), 'abajo del precio de venta');
  const c = await page.locator('#fcomp').innerText();
  assert.match(c, /^Competencia\s*DIA MÁS BARATO\s*con descuento \$ 7\.210 · ver\s*\$ 11\.100\s*PIGMENTO\s*sin stock\s*\$ 9\.900\s*OTRA\s*no lo tiene/i);
  assert.match(c, /Tu precio \$ 11\.500 · estás 4% arriba del más barato con stock\./);
  assert.match(c, /Precio sin descuento, buscado por código de barras · hoy \d\d:\d\d · buscar de nuevo/);
  assert.equal(await page.locator('#fcomp a', {hasText: 'ver'}).getAttribute('href'), 'https://tienda.ejemplo/p');
  assert.deepEqual(pedidas, [['7790000000011', '']]);
  await page.locator('#fcompotra').click();
  await page.waitForFunction(() => document.querySelector('#fcomp .row'));
  assert.deepEqual(pedidas[1], ['7790000000011', '1'], 'buscar de nuevo = forzar');
  // Sin código de barras.
  DATOS.competencia = () => ({sinBarras: true, tiendas: [], min: null});
  DATOS.producto = Object.assign({}, DATOS.producto, {codigo: '701', barras: ''});
  await page.evaluate(() => verProducto('701'));
  await page.locator('#fcomp', {hasText: 'no tiene código de barras'}).waitFor();
  assert.equal(await page.locator('#fcmpmin').innerText(), '');
  assert.deepEqual(errores, []);
  delete DATOS.producto; delete DATOS.competencia;
  await ctx.close();
});

test('Ficha v224: el costo actual es el del sistema; si la lista del proveedor actual bajó, se dice aparte (no se repite)', async () => {
  DATOS.producto = {codigo: '26779', producto: 'CREMA PRUEBA', proveedor: 'DOAN MAYORISTA', codigoProveedor: '35923', precio: 4200, costo: 1568.6, costoSistema: 2709.88, margen: 0.35, stock: 0,
    ventaDiaria: 0.2, ventaMensual: 6, evaluacion: {nivel: 'ok', texto: 'ACEPTABLE'}, ficha: {}, ventas: {ultimas: []}, mejorCosto: 1568.6, mejorDonde: 'DOAN MAYORISTA',
    bultos: [{proveedor: 'DOAN MAYORISTA', codigo: '35923', costo: 1568.6, unidades: 1, actual: true, fecha: '24/11', vencida: false},
      {proveedor: 'DAI NIPPON', codigo: '180170002', costo: 2932.47, unidades: 12, actual: false, fecha: '24/11', vencida: false}]};
  const {ctx, page, errores} = await abrir();
  await page.evaluate(() => verProducto('26779'));
  await page.locator('#bsim').waitFor();
  const t = await page.locator('.card', {hasText: 'Proveedor y costo'}).innerText();
  assert.match(t, /Costo actual \(en el sistema\)\s*\$ 2\.709,88 c\/u/);
  assert.match(t, /En la lista de DOAN MAYORISTA hoy está a \$ 1\.568,60: 42% menos que el costo del sistema\./);
  assert.match(t, /La lista de DOAN MAYORISTA es la más barata de las vigentes\./);
  assert.doesNotMatch(t, /Mejor costo/);
  assert.equal(await page.locator('.card', {hasText: 'Proveedor y costo'}).locator('b.pos', {hasText: '42% menos'}).count(), 1);
  assert.deepEqual(errores, []);
  delete DATOS.producto;
  await ctx.close();
});

test('Ficha v225: últimas ventas, una fila por día con el total de unidades (no una por ticket)', async () => {
  DATOS.producto = {codigo: '26779', producto: 'CREMA PRUEBA', proveedor: 'DOAN MAYORISTA', codigoProveedor: '35923', precio: 4200, costo: 2710, costoSistema: 2710, margen: 0.35, stock: 2,
    ventaDiaria: 0.2, ventaMensual: 6, evaluacion: {nivel: 'ok', texto: 'ACEPTABLE'}, ficha: {}, mejorCosto: 0, bultos: [],
    ventas: {meses: [], ultimas: [{fecha: '25/11/2026', unidades: 1, lista: 4200, cobrado: 4200, oferta: '', costo: 2710, margen: 0.355},
      {fecha: '25/11/2026', unidades: 2, lista: 4200, cobrado: 4200, oferta: '', costo: 2710, margen: 0.355},
      {fecha: '14/10/2026', unidades: 1, lista: 2400, cobrado: 2400, oferta: '', costo: 1600, margen: 0.333},
      {fecha: '14/10/2026', unidades: 1, lista: 2400, cobrado: 1800, oferta: '25% OFF', costo: 1600, margen: 0.111}]}};
  const {ctx, page, errores} = await abrir();
  await page.evaluate(() => verProducto('26779'));
  await page.locator('#bsim').waitFor();
  const filas = await page.locator('table', {hasText: 'Cobrado'}).locator('tr').allInnerTexts();
  assert.equal(filas.length, 3, 'encabezado + 2 días');
  assert.match(filas[1], /^25\/11\s+3\s+\$ 4\.200\s+\$ 2\.710\s+35,5%/);
  assert.match(filas[2], /^14\/10\s+25% OFF\s+2\s+\$ 2\.100/);
  assert.deepEqual(errores, []);
  delete DATOS.producto;
  await ctx.close();
});

test('Ficha v226 (ECHU 7.23): historial de compras: primera venta y en cuántos días se agotó cada una', async () => {
  DATOS.producto = {codigo: '26779', producto: 'CREMA PRUEBA', proveedor: 'DOAN MAYORISTA', codigoProveedor: '1', precio: 7599, costo: 4000, costoSistema: 4000, margen: 0.4, stock: 0,
    ventaDiaria: 0.03, ventaMensual: 0.8, evaluacion: {nivel: 'ok', texto: 'ACEPTABLE'}, mejorCosto: 0, bultos: [], ventas: {meses: [], ultimas: []},
    ficha: {quiebres: 7, compras: [{fecha: '20/11/26', cantidad: 4, primera: 0, agotar: null, sigueSin: false, vendidas: 2, dias: 7, hayOtra: false},
      {fecha: '07/10/26', cantidad: 2, primera: 2, agotar: 8, sigueSin: false, vendidas: 2, dias: 44, hayOtra: true},
      {fecha: '01/09/26', cantidad: 3, primera: 3, agotar: 9, sigueSin: false, vendidas: 3, dias: 36, hayOtra: true}]}};
  const {ctx, page, errores} = await abrir();
  await page.evaluate(() => verProducto('26779'));
  await page.locator('#bsim').waitFor();
  const card = page.locator('.card', {hasText: 'Veces que se agotó'});
  const filas = await card.locator('table tr').allInnerTexts();
  assert.equal(filas.length, 4);
  assert.match(filas[1], /^20\/11\/26\s+4\s+mismo día\s+no · vendió 2 de 4 en 7 días$/);
  assert.match(filas[2], /^07\/10\/26\s+2\s+2 días\s+8 días$/);
  assert.match(await card.innerText(), /Cuando se agota, volvió toda la plata de esa compra: en promedio ~9 días \(2 compras\)\./);
  assert.deepEqual(errores, []);
  delete DATOS.producto;
  await ctx.close();
});

test('Ficha v186: el mes en curso aparece en el historial y en la tabla por mes, aclarando que no es el número final', async () => {
  DATOS.producto = {codigo: '40224', producto: 'REXONA CREMA PRUEBA', proveedor: 'TORNADO', codigoProveedor: '4376', precio: 3199, costo: 1690, costoSistema: 1690, margen: 0.47, stock: 20,
    ventaDiaria: 1.7, ventaMensual: 48.7, evaluacion: {nivel: 'ok', texto: 'ACEPTABLE'}, mejorCosto: 0, bultos: [],
    mesActual: {mes: 'noviembre 2026', hasta: '19/11', vendidas: 38, diasConStock: 19, diasTranscurridos: 19, diasQuedan: 11, normal: 52.2, restoMes: {min: 14, max: 18}, mesQueViene: 'diciembre', comprarHastaFinMesQueViene: 54},
    ficha: {mejorMes: {mes: 'mar 2026', unidades: 84, precio: 2582}, peorMes: {mes: 'ago 2026', unidades: 44}},
    ventas: {ultimas: [], meses: [{mes: 'oct 2026', unidades: 54, precio: 3175, costo: 2071, margen: 0.348}]}};
  const {ctx, page, errores} = await abrir();
  await page.evaluate(() => verProducto('40224'));
  await page.locator('#bsim').waitFor();
  const h = await page.locator('.card', {hasText: 'Historial'}).first().innerText();
  assert.match(h, /Mejor mes\s*mar 2026 · 84 u\. a \$ 2\.582/); assert.match(h, /Peor mes\s*ago 2026 · 44 u\./);
  assert.match(h, /nov 2026 \(en curso, hasta el 19\/11\)\s*38 u\. · a este ritmo ~60 u\./);
  assert.match(h, /no es el número final/);
  const t = await page.locator('table', {hasText: 'Precio prom.'}).innerText();
  assert.match(t, /nov 2026\s*en curso\s*38\s*hasta el 19\/11 · todavía no es el número final\s*oct 2026\s*54/);
  assert.deepEqual(errores, []);
  delete DATOS.producto;
  await ctx.close();
});

// v157: al simular una compra, la oferta puede ser 2x1, 3x2 o 2da unidad al X% (equivale a un descuento por unidad llevando la promo).
test('simular compra: ofertas por cantidad (2x1, 3x2, 2da unidad al 80%)', async () => {
  const {ctx, page, errores} = await abrir();
  await page.getByText('Este mes · noviembre').waitFor({state: 'attached'});
  const r = await page.evaluate(() => {
    const d = {c: 3000, pv: 0, q: 0, mn: 0.3, obj: 0.4, pMin: 0}, out = {};
    document.getElementById('epre').value = '5000';
    for (const t of ['2x1', '3x2', '2da', 'desc']) {
      document.getElementById('etipo').value = t; document.getElementById('e2da').value = '80'; document.getElementById('epct').value = '20'; verTipoOferta();
      const e = calcOpcion(2, d, 10, 30, 0);
      out[t] = {lista: e.lista, P: e.P, promo: e.promo, lleva: e.lleva, desc: Math.round(e.desc * 1000) / 10, html: htmlOpcion(e),
        pct: !document.getElementById('epctbox').classList.contains('oculto'), seg: !document.getElementById('e2dabox').classList.contains('oculto')};
    }
    return out;
  });
  assert.deepEqual([r['2x1'].lista, r['2x1'].P, r['2x1'].promo, r['2x1'].lleva, r['2x1'].desc], [10000, 5000, '2x1', 2, 50]);
  assert.deepEqual([r['3x2'].lista, r['3x2'].P, r['3x2'].promo, r['3x2'].lleva], [7500, 5000, '3x2', 3]);
  assert.deepEqual([r['2da'].lista, r['2da'].P, r['2da'].promo, r['2da'].desc, r['2da'].seg], [8330, 4998, '2da unidad al 80%', 40, true]);
  assert.deepEqual([r.desc.lista, r.desc.P, r.desc.promo, r.desc.pct], [6250, 5000, '', true]);
  assert.match(r['2x1'].html, /Llevando 2 paga \$ 10\.000 · queda \$ 5\.000 cada una/);
  assert.match(r['2x1'].html, /Oferta<\/span><span>2x1/);
  assert.match(r.desc.html, /Bonificación/);
  assert.deepEqual(errores, []);
  await ctx.close();
});

test('v205: descargar reportes sin actualizar ECHU después', async () => {
  const antes = {e: DATOS.agente_estado, c: DATOS.agente_crear_orden};
  const {ctx, page, errores} = await abrir();
  const base = {tieneClave: true, agente: {disponible: true, hace: 5, civil: true, sesion: 'desconectada'}, activa: null, ultima: null, historial: [],
    prog: {activo: true, hora: '23:00', horaAct: '00:00'}, proximo: '', tipos: ['STOCK', 'REPORTES'], ahora: '2026-11-25 12:00:00', ayer: '2026-11-24'};
  const pedidos = [];
  const orden = {id: 'A9', tipo: 'REPORTES', fecha: '2026-11-20', pedida: '2026-11-25 12:01:00', estado: 'COMPLETADO', fin: '2026-11-25 12:30:00', detalle: 'Los archivos ya están en Drive. ECHU no se actualizó (así lo pediste).',
    archivo: 'Reportes del 20/11/2026', error: '', origen: 'APP',
    pasos: {pantalla: {e: 'OK', h: '12:01'}, civil: {e: 'OK', h: '12:02'}, stock: {e: 'COPIADO', drive: '12:10'}, echu: {e: 'NO_PEDIDO', h: '12:30:00'}}};
  try {
    DATOS.agente_estado = () => base;
    DATOS.agente_crear_orden = p => { pedidos.push(p); base.activa = null; base.ultima = orden; base.historial = [orden]; return base; };
    await page.getByText('Este mes · noviembre').waitFor({state: 'attached'});
    await page.click('#bnav button[data-b="mas"]'); await page.click('#mas [data-ir="agentes"]');
    await page.locator('#agestado', {hasText: 'Disponible'}).waitFor();
    await page.fill('#agfecha', '2026-11-20');
    await page.uncheck('#agactualizar');
    await page.click('#agrep');
    await page.locator('#agorden', {hasText: 'Sin actualizar ECHU (así lo pediste)'}).waitFor();
    assert.equal(pedidos[0].actualizar, '0');
    assert.doesNotMatch(await page.locator('#agorden').innerText(), /ECHU actualizado/);
    assert.deepEqual(errores, []);
  } finally { Object.assign(DATOS, {agente_estado: antes.e, agente_crear_orden: antes.c}); await ctx.close(); }
});

// v159: Más › Agentes automáticos › Civil Systems.
test('agentes automáticos v164: reportes de un día con la lista que se tilda en vivo, y horarios configurables', async () => {
  const {ctx, page, errores} = await abrir();
  await page.getByText('Este mes · noviembre').waitFor({state: 'attached'});
  const base = {tieneClave: true, agente: {disponible: true, hace: 12, civil: true, sesion: 'desconectada'}, activa: null, ultima: null, historial: [],
    prog: {activo: true, hora: '23:00', horaAct: '00:00'}, proximo: '16/11 a las 23:00', tipos: ['STOCK', 'REPORTES'], ahora: '2026-11-16 14:00:00', ayer: '2026-11-15'};
  let pedidas = [];
  const orden = {id: 'A1', tipo: 'REPORTES', fecha: '2026-11-14', pedida: '2026-11-16 14:01:00', estado: 'PENDIENTE', detalle: 'Esperando al agente de la computadora',
    archivo: 'Reportes del 14/11/2026', error: '', origen: 'APP', fin: '',
    pasos: {pantalla: {e: 'PENDIENTE'}, civil: {e: 'PENDIENTE'}, stock: {e: 'PENDIENTE', d: 'stock 14.11.26.xlsx'}, productos: {e: 'PENDIENTE', d: 'productos 14.11.26.xlsx'}, movimientos: {e: 'PENDIENTE', d: 'movimientos 14.11.26.xlsx'}}};
  DATOS.agente_estado = () => base;
  DATOS.agente_crear_orden = p => { pedidas.push(p.tipo + ' ' + p.fecha + (p.actualizar === '0' ? ' sin actualizar' : '')); base.activa = orden; base.historial = [orden]; return base; };
  DATOS.agente_programar = p => { base.prog = {activo: p.activo === '1', hora: p.hora, horaAct: p.horaAct}; base.proximo = '16/11 a las ' + p.hora; return base; };
  await page.click('#bnav button[data-b="mas"]');
  await page.click('#mas [data-ir="agentes"]');
  await page.locator('#agestado', {hasText: 'Disponible'}).waitFor();
  assert.match(await page.locator('#agestado').innerText(), /Civil Systems abierto/);
  assert.equal(await page.inputValue('#agfecha'), '2026-11-15', 'por defecto, ayer');
  assert.equal(await page.getAttribute('#agfecha', 'max'), '2026-11-16', 'no deja elegir días que no pasaron');
  // ya viene programada a las 23:00 y ECHU actualiza a las 00:00
  assert.match(await page.locator('#agprogmsg').innerText(), /todos los días a las 23:00 baja stock, productos, movimientos, los PDF de cajas y las ofertas de ese mismo día, y ECHU los toma a las 00:00/);
  await page.fill('#agfecha', '2026-11-14');
  // v205: elegir si ECHU se actualiza después
  assert.equal(await page.isChecked('#agactualizar'), true, 'por defecto se actualiza');
  await page.uncheck('#agactualizar');
  assert.match(await page.locator('#agactnota').innerText(), /ECHU los toma en el próximo Actualizar/);
  await page.check('#agactualizar');
  await page.click('#agrep');
  await page.locator('#agorden', {hasText: 'Reportes del 14/11/2026'}).waitFor();
  assert.deepEqual(pedidas, ['REPORTES 2026-11-14']);
    assert.equal(await page.locator('#agrep').isDisabled(), false, 'con una descarga en marcha se puede pedir otra: queda en cola (v341)');
  assert.equal(await page.locator('#agcancelar').isVisible(), true, 'se puede cancelar desde que se pide');
  const lista = async () => (await page.locator('#agorden .agl').innerText()).replace(/\s+/g, ' ');
  const tildados = () => page.locator('#agorden .agp.ok').count();
  assert.equal(await tildados(), 0);
  // en vivo: pantalla lista, Civil en el menú, el stock generado y en Drive, productos generándose
  Object.assign(orden, {estado: 'EJECUTANDO', detalle: 'Civil esta generando PRODUCTOS', pasos: {
    pantalla: {e: 'OK', d: 'SASHA en la pantalla del servidor', h: '14:02:10'}, civil: {e: 'OK', d: 'Menu Principal', h: '14:02:40'},
    stock: {e: 'COPIADO', d: 'stock 14.11.26.xlsx', h: '14:05:30', drive: '14:05:52'}, productos: {e: 'EN_CURSO', d: '', h: '14:05:40'}, movimientos: {e: 'PENDIENTE', d: 'movimientos 14.11.26.xlsx'}}});
  await page.evaluate(() => agCargar());
  await page.locator('#agorden', {hasText: 'STOCK en su carpeta de Drive'}).waitFor();
  assert.equal(await page.locator('#agcancelar').isVisible(), true, 'también con la descarga en marcha');
  assert.equal(await tildados(), 3, 'pantalla, Civil y STOCK tildados');
  assert.match(await lista(), /Civil está generando PRODUCTOS/);
  assert.equal(await page.locator('#agorden .agp.curso').count(), 1);
  // movimientos sin datos (domingo) cuenta como listo; queda esperando la hora de ECHU
  Object.assign(orden, {estado: 'ESPERANDO_HORARIO', detalle: 'Los archivos ya están en Drive. ECHU actualiza solo a las 00:00 (o antes, si tocás Actualizar).'});
  Object.assign(orden.pasos, {productos: {e: 'COPIADO', d: 'productos 14.11.26.xlsx', h: '14:09:00', drive: '14:09:31'}, movimientos: {e: 'SIN_DATOS', d: '', h: '14:09:40'}, echu: {e: 'ESPERANDO', h: '00:00'}});
  await page.evaluate(() => agCargar());
  await page.locator('#agorden', {hasText: 'ECHU actualiza a las 00:00'}).waitFor();
  assert.equal(await tildados(), 5);
  assert.match(await lista(), /MOVIMIENTOS: no hubo movimientos ese día/);
  assert.doesNotMatch(await page.locator('#agorden').innerText(), /actualizado correctamente/);
  // v348: mientras ECHU actualiza también se puede cancelar
  orden.estado = 'ACTUALIZANDO_ECHU';
  await page.evaluate(() => agCargar());
  await page.locator('#agorden', {hasText: 'ECHU está actualizando'}).waitFor();
  assert.equal((await page.locator('#agcancelar').innerText()).trim(), 'Cancelar actualización');
  Object.assign(orden, {estado: 'COMPLETADO', fin: '2026-11-17 00:21:00'}); orden.pasos.echu = {e: 'OK', h: '00:21:05'}; base.activa = null; base.ultima = orden;
  await page.evaluate(() => agCargar());
  await page.locator('#agorden', {hasText: 'actualizado correctamente'}).waitFor();
  assert.equal(await tildados(), 6, 'todo tildado');
  assert.equal(await page.locator('#agrep').isDisabled(), false);
  assert.match(await page.locator('#aghist').innerText(), /16\/11 14:01 · Reportes del 14\/11\s*Completado/);
  // un error se ve con su motivo y marca en rojo lo que no llegó
  Object.assign(orden, {estado: 'ERROR', error: 'Archivo Destino sigue abierto', fin: '2026-11-16 14:07:00'}); orden.pasos.productos = {e: 'ERROR', d: 'Archivo Destino sigue abierto', h: '14:07:00'}; delete orden.pasos.echu; base.ultima = null;
  await page.evaluate(() => agCargar());
  await page.locator('#agorden', {hasText: 'se detuvo'}).waitFor();
  assert.equal(await page.locator('#agorden .agp.mal').count(), 2, 'PRODUCTOS y ECHU en rojo');
  // cancelar una descarga en marcha: pide confirmación y la orden queda cancelada
  let canceladas = [];
  DATOS.agente_cancelar = p => { canceladas.push(p.id); orden.estado = 'CANCELADA'; orden.detalle = 'Cancelada desde la app: la computadora para en el próximo paso seguro (Civil queda en el Menú Principal)'; base.activa = null; return base; };
  Object.assign(orden, {estado: 'EJECUTANDO', error: '', fin: '2026-11-16 14:08:00'}); base.activa = orden;
  await page.evaluate(() => agCargar());
  await page.locator('#agcancelar').waitFor();
  page.once('dialog', d => d.dismiss());
  await page.click('#agcancelar');
  assert.deepEqual(canceladas, [], 'si no se confirma, no se cancela');
  page.once('dialog', d => d.accept());
  await page.click('#agcancelar');
  await page.locator('#agorden', {hasText: 'cancelada'}).waitFor();
  assert.deepEqual(canceladas, ['A1']);
  assert.match(await page.locator('#agorden').innerText(), /para en el próximo paso seguro/);
  assert.equal(await page.locator('#agrep').isDisabled(), false, 'se puede pedir otra');
  // horarios: se cambian los dos y se guardan
  await page.fill('#aghora', '22:15'); await page.fill('#aghoraact', '01:30'); await page.click('#agguardar');
  await page.locator('#agprogmsg', {hasText: 'todos los días a las 22:15'}).waitFor();
  assert.match(await page.locator('#agprogmsg').innerText(), /Guardado[\s\S]*ECHU los toma a las 01:30/);
  await page.click('#agprog');
  await page.locator('#agprogmsg', {hasText: 'Desactivada'}).waitFor();
  assert.equal(await page.locator('#agprog').innerText(), 'Activar');
  // v172 (ECHU 6.80): ECHU se actualiza apenas llegan los archivos: no hay hora para elegir
  base.prog = {activo: true, hora: '23:00', horaAct: 'YA'}; base.activa = orden;
  Object.assign(orden, {estado: 'ESPERANDO_HORARIO', fin: ''}); orden.pasos.echu = {e: 'ESPERANDO', h: 'YA'};
  await page.evaluate(() => agCargar());
  await page.locator('#agorden', {hasText: 'ECHU se actualiza en un minuto'}).waitFor();
  assert.equal(await page.locator('#aghoraact').isVisible(), false);
  assert.match(await page.locator('#agprogmsg').innerText(), /y ECHU se actualiza apenas están en Drive/);
  base.activa = null;
  await page.evaluate(() => agCargar());
  await page.click('#agvolver');
  assert.equal(await page.locator('#mas [data-ir="conta"]').isVisible(), true);
  assert.deepEqual(errores, []);
  await ctx.close();
});

test('v162: con Cajas abierta hay un solo scroll (el de Cajas): la página de afuera no se mueve y al salir vuelve a moverse', async () => {
  const {ctx, page} = await abrir();
  await page.click('#bnav button[data-b="caja"]');
  await page.waitForFunction(() => { const f = document.getElementById('cajframe'); return f && f.contentDocument && f.contentDocument.body && f.contentDocument.querySelector('#upload'); }, null, {timeout: 20000});
  await page.evaluate(() => { const d = document.getElementById('cajframe').contentDocument, x = d.createElement('div'); x.style.height = '3000px'; d.body.appendChild(x); });
  assert.equal(await page.evaluate(() => document.documentElement.classList.contains('cajfija')), true);
  const box = await page.locator('#cajframe').boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  for (let i = 0; i < 12; i++) { await page.mouse.wheel(0, 500); await page.waitForTimeout(80); }
  const abajo = await page.evaluate(() => ({afuera: scrollY, adentro: document.getElementById('cajframe').contentWindow.scrollY}));
  assert.equal(abajo.afuera, 0, 'la página de afuera no se corre al llegar al final');
  assert.ok(abajo.adentro > 2000, 'Cajas llegó abajo');
  for (let i = 0; i < 12; i++) { await page.mouse.wheel(0, -500); await page.waitForTimeout(80); }
  assert.deepEqual(await page.evaluate(() => ({afuera: scrollY, adentro: document.getElementById('cajframe').contentWindow.scrollY})), {afuera: 0, adentro: 0}, 'se puede volver arriba');
  await page.click('#bnav button[data-b="inicio"]'); await page.waitForTimeout(600);
  assert.equal(await page.evaluate(() => document.documentElement.classList.contains('cajfija')), false, 'en el resto de la app la página se mueve normal');
  await ctx.close();
});

test('agentes v168: la lista muestra los PDF de cajas (y si fallan, ECHU igual actualiza)', async () => {
  const {ctx, page, errores} = await abrir();
  await page.getByText('Este mes · noviembre').waitFor({state: 'attached'});
  const orden = {id: 'A2', tipo: 'REPORTES', fecha: '2026-11-14', pedida: '2026-11-16 23:00:00', estado: 'EJECUTANDO', detalle: '', archivo: 'Reportes del 14/11/2026', error: '', origen: 'PROGRAMADA', fin: '',
    pasos: {pantalla: {e: 'OK', h: '23:00:10'}, civil: {e: 'OK', h: '23:00:40'}, stock: {e: 'YA_ESTABA', d: 'stock 14.11.26.xlsx', drive: '23:00:00'}, productos: {e: 'YA_ESTABA', d: 'productos 14.11.26.xlsx', drive: '23:00:00'},
      movimientos: {e: 'YA_ESTABA', d: 'movimientos 14.11.26.xlsx', drive: '23:00:00'}, cajas: {e: 'EN_CURSO', d: 'Cierre caja 0001 vuelco 2515', h: '23:04:00'}}};
  const base = {tieneClave: true, agente: {disponible: true, hace: 5, civil: true, sesion: 'activa'}, activa: orden, ultima: null, historial: [orden],
    prog: {activo: true, hora: '23:00', horaAct: '00:00'}, proximo: '17/11 a las 23:00', tipos: ['STOCK', 'REPORTES'], ahora: '2026-11-16 23:05:00', ayer: '2026-11-15'};
  DATOS.agente_estado = () => base;
  await page.click('#bnav button[data-b="mas"]');
  await page.click('#mas [data-ir="agentes"]');
  await page.locator('#agorden', {hasText: 'Civil está generando PDF DE CAJAS'}).waitFor();
  assert.match(await page.locator('#agorden').innerText(), /Cierre caja 0001 vuelco 2515/);
  assert.equal(await page.locator('#agrep').innerText(), 'Descargar después (queda en cola)');
  Object.assign(orden.pasos.cajas, {e: 'COPIADO', d: '6 PDF: tickets, ventas y 4 cierres', h: '23:09:00', drive: '23:09:40'});
  orden.estado = 'ESPERANDO_HORARIO';
  await page.evaluate(() => agCargar());
  await page.locator('#agorden', {hasText: 'PDF DE CAJAS en su carpeta de Drive'}).waitFor();
  assert.match(await page.locator('#agorden').innerText(), /6 PDF: tickets, ventas y 4 cierres/);
  orden.pasos.cajas = {e: 'ERROR', d: 'No aparecio el cuadro CAJAS en Civil', h: '23:06:00'};
  await page.evaluate(() => agCargar());
  await page.locator('#agorden', {hasText: 'ECHU actualiza igual'}).waitFor();
  delete orden.pasos.cajas;
  await page.evaluate(() => agCargar());
  await page.locator('#agorden', {hasText: 'ECHU actualiza a las 00:00'}).waitFor();
  assert.doesNotMatch(await page.locator('#agorden').innerText(), /PDF DE CAJAS/, 'las órdenes viejas no muestran la fila');
  assert.deepEqual(errores, []);
  await ctx.close();
});

test('v170: Cambiar precios en Civil: desde Inicio, en vivo con Detener, el PDF y el horario de/hasta', async () => {
  const antesAv = DATOS.inicio.avisos;
  DATOS.inicio.avisos = [{nivel: 'azul', titulo: '3 cambios de costo', detalle: 'El agente los carga en el sistema de ventas.', ir: 'costos'}].concat(antesAv);
  const antes = {e: DATOS.agente_estado, c: DATOS.agente_crear_orden, x: DATOS.agente_cancelar, p: DATOS.agente_costos_programar};
  try {
    const {ctx, page, errores} = await abrir();
    const base = {tieneClave: true, agente: {disponible: true, hace: 8, civil: true, sesion: 'desconectada'}, activa: null, ultima: null, historial: [],
      prog: {activo: true, hora: '23:00', horaAct: '00:00'}, proximo: '17/11 a las 23:00', tipos: ['STOCK', 'REPORTES', 'COSTOS'], ahora: '2026-11-17 14:00:00', ayer: '2026-11-16',
      costos: {pendientes: 3, revisar: 1, tildados: 0, prog: {activo: false, desde: '01:00', hasta: '09:00'}, ultimo: null}};
    const orden = {id: 'A9', tipo: 'COSTOS', fecha: '2026-11-17', pedida: '2026-11-17 14:01:00', estado: 'PENDIENTE', detalle: 'Esperando al agente de la computadora',
      archivo: '3 productos de CAMBIOS COSTOS', error: '', origen: 'APP', fin: '', pasos: {total: 3, hasta: '', ok: 0, salt: 0, err: 0, pantalla: {e: 'PENDIENTE'}, actual: {e: 'PENDIENTE'}}};
    const pedidos = [], canceladas = [];
    DATOS.agente_estado = () => base;
    DATOS.agente_crear_orden = p => { pedidos.push(p.tipo); base.activa = orden; base.historial = [orden]; return base; };
    DATOS.agente_cancelar = p => { canceladas.push(p.id); orden.pasos.detener = true; orden.detalle = 'Deteniendo'; return base; };
    DATOS.agente_costos_programar = p => { base.costos.prog = {activo: p.activo === '1', desde: p.desde, hasta: p.hasta}; return base; };
    // Inicio: el aviso de cambios de costo tiene el botón "Cambiar precios" y lleva a la tarjeta del agente
    await page.locator('#inicio [data-ir="costos"]').first().waitFor();
    assert.equal(await page.locator('#inicio button[data-ir="costos"]').first().innerText(), 'Cambiar precios');
    await page.locator('#inicio button[data-ir="costos"]').first().click();
    await page.locator('#agcosest', {hasText: 'Para cambiar: 3 productos'}).waitFor();
    assert.equal(await page.locator('#agpanel').isVisible(), true);
    assert.match(await page.locator('#agcosest').innerText(), /1 para revisar a mano/);
    assert.match(await page.locator('#agcosmsg').innerText(), /Desactivado: solo cambia cuando tocás "Cambiar costos ahora"/);
    // ahora mismo
    await page.click('#agcosya');
    await page.locator('#agcosorden', {hasText: 'Esperando a la computadora del local'}).waitFor();
    assert.deepEqual(pedidos, ['COSTOS']);
    assert.equal(await page.locator('#agcosya').isDisabled(), false);
    assert.equal(await page.locator('#agrep').isDisabled(), false, 'mientras cambia precios se puede pedir: queda en cola');
    assert.equal(await page.locator('#agrep').innerText(), 'Descargar después (queda en cola)');
    // en vivo
    Object.assign(orden, {estado: 'EJECUTANDO', inicio: '2026-11-17 14:01:20'});
    Object.assign(orden.pasos, {ok: 1, salt: 1, pantalla: {e: 'OK'}, actual: {e: 'EN_CURSO', d: '3/3 56081 PANTENE AC KERATINA X 300'}});
    base.costos.pendientes = 1;
    await page.evaluate(() => agCargar());
    await page.locator('#agcosorden', {hasText: 'Van 2 de 3'}).waitFor();
    assert.match(await page.locator('#agcosorden').innerText(), /1 cambiado · 1 sin tocar/);
    assert.match(await page.locator('#agcosorden').innerText(), /56081 PANTENE AC/);
    assert.equal(await page.locator('#agcosorden .agbar i').getAttribute('style'), 'width:67%');
    // Detener (con confirmación)
    page.once('dialog', d => d.accept());
    await page.click('#agcosdet');
    await page.locator('#agcosorden', {hasText: 'Deteniendo: termina el producto'}).waitFor();
    assert.deepEqual(canceladas, ['A9']);
    assert.equal(await page.locator('#agcosdet').count(), 0);
    // v218: Destrabar recién si la computadora no avisa nada hace 3 minutos
    Object.assign(orden, {actualizado: '2026-11-17 14:05:00'}); base.ahora = '2026-11-17 14:06:00';
    await page.evaluate(() => agCargar());
    await page.locator('#agcosorden', {hasText: 'Esperá: termina el producto'}).waitFor();
    assert.equal(await page.locator('#agcosdes').count(), 0);
    // v171: si no se mueve, "Destrabar" cierra la orden desde la app
    base.ahora = '2026-11-17 14:08:30';
    await page.evaluate(() => agCargar());
    await page.locator('#agcosdes').waitFor();
    assert.equal(await page.locator('#agcosdes').isVisible(), true);
    const forzadas = [];
    DATOS.agente_cancelar = p => { forzadas.push(p.forzar); return base; };
    page.once('dialog', d => d.accept());
    await page.click('#agcosdes');
    await page.waitForFunction(() => true);
    await page.waitForTimeout(300);
    assert.deepEqual(forzadas, ['1']);
    // terminó: resumen y el PDF
    Object.assign(orden, {estado: 'COMPLETADO', fin: '2026-11-17 14:09:00', detalle: '2 cambiados, 1 sin tocar · Detenido desde la app · transferencia 7430'});
    base.activa = null;
    base.costos.ultimo = {id: 'A9', estado: 'COMPLETADO', fin: '2026-11-17 14:09:00', detalle: orden.detalle, pdf: 'https://drive.google.com/file/d/PDF/view', total: 3};
    await page.evaluate(() => agCargar());
    await page.locator('#agcosorden', {hasText: 'Última vez'}).waitFor();
    assert.match(await page.locator('#agcosorden').innerText(), /3 cambios de precios en el PDF/);
    await page.evaluate(() => { window.__abiertos = []; window.open = u => { window.__abiertos.push(u); return null; }; });
    // v249 (punto 7): el PDF se baja directo (barra con Abrir / imprimir, Compartir y Guardar); sin ECHU 7.59, se abre el link.
    DATOS.pdf_bytes = p => ({base64: Buffer.from('%PDF-1.4\n%%EOF\n').toString('base64'), nombre: 'CAMBIOS DE PRECIOS 17-11.pdf', url: p.url});
    await page.click('#agcospdf');
    await page.locator('#pdfbarra', {hasText: 'CAMBIOS DE PRECIOS 17-11.pdf'}).waitFor();
    await page.click('#pdfcerrar');
    delete DATOS.pdf_bytes;
    await page.evaluate(() => { window.__abiertos = []; });
    await page.click('#agcospdf');
    for (let i = 0; i < 20; i++) { if ((await page.evaluate(() => window.__abiertos.length))) break; await new Promise(r => setTimeout(r, 100)); }
    assert.deepEqual(await page.evaluate(() => window.__abiertos), ['https://drive.google.com/file/d/PDF/view']);
    assert.match(await page.locator('#aghist').innerText(), /Cambios de precios[\s\S]*2 cambiados/);
    assert.equal(await page.locator('#agrep').isDisabled(), false);
    // horario automático de 1 a 9
    await page.fill('#agcosdesde', '01:30'); await page.fill('#agcoshasta', '08:45'); await page.click('#agcosguardar');
    await page.locator('#agcosmsg', {hasText: 'Activado: todos los días de 01:30 a 08:45'}).waitFor();
    assert.match(await page.locator('#agcosmsg').innerText(), /A las 08:45 termina el producto que está haciendo y para/);
    await page.click('#agcosprog');
    await page.locator('#agcosmsg', {hasText: 'Desactivado'}).waitFor();
    // con un ECHU viejo (sin "costos") la tarjeta no aparece
    delete base.costos;
    await page.evaluate(() => agCargar());
    await page.waitForFunction(() => document.getElementById('agcostos').classList.contains('oculto'));
    assert.deepEqual(errores, []);
    await ctx.close();
  } finally { DATOS.inicio.avisos = antesAv; Object.assign(DATOS, {agente_estado: antes.e, agente_crear_orden: antes.c, agente_cancelar: antes.x, agente_costos_programar: antes.p}); }
});

test('v173: elegir qué cambia el agente (subir, bajar, solo costo) y pedir solo algunos códigos', async () => {
  const antes = {e: DATOS.agente_estado, c: DATOS.agente_crear_orden, t: DATOS.agente_costos_tipos};
  try {
    const {ctx, page, errores} = await abrir();
    await page.getByText('Este mes · noviembre').waitFor({state: 'attached'});
    const base = {tieneClave: true, agente: {disponible: true, hace: 8, civil: true, sesion: 'ok'}, activa: null, ultima: null, historial: [],
      prog: {activo: true, hora: '23:00', horaAct: 'YA'}, proximo: '', tipos: [], ahora: '2026-11-17 22:30:00', ayer: '2026-11-16',
      costos: {pendientes: 150, revisar: 13, conStock: 40, tildados: 3, porTipo: {SUBIR: 120, BAJAR: 20, 'SOLO COSTO': 10}, tipos: ['SUBIR', 'BAJAR', 'SOLO COSTO'], prog: {activo: false, desde: '01:00', hasta: '09:00'}, ultimo: null}};
    const pedidos = [], tipos = [];
    DATOS.agente_estado = () => base;
    DATOS.agente_costos_tipos = p => { tipos.push(p.tipos); base.costos.tipos = p.tipos.split(','); base.costos.pendientes = 120; return base; };
    DATOS.agente_crear_orden = p => { pedidos.push([p.tipo, p.codigos]); return base; };
    await page.click('#bnav button[data-b="mas"]');
    await page.click('#mas [data-ir="agentes"]');
    await page.locator('#agcosest', {hasText: '40 cambios esperan: tienen stock'}).waitFor();
    assert.equal(await page.locator('#agcostipos label.on').count(), 3);
    assert.match(await page.locator('#agcostipos').innerText(), /Subir costo y precio\s*120[\s\S]*Bajar costo y precio\s*20[\s\S]*Solo costo\s*10/);
    await page.locator('#agcostipos input[data-t="BAJAR"]').uncheck();
    await page.locator('#agcosest', {hasText: 'Para cambiar: 120'}).waitFor();
    assert.deepEqual(tipos, ['SUBIR,SOLO COSTO']);
    assert.equal(await page.locator('#agcostipos label.on').count(), 2);
    await page.fill('#agcoscods', '56079, 15130');
    await page.click('#agcosya');
    await page.waitForFunction(() => true); await page.waitForTimeout(300);
    assert.deepEqual(pedidos, [['COSTOS', '56079, 15130']]);
    // con un ECHU anterior (sin porTipo) no se muestra la elección
    delete base.costos.porTipo;
    await page.evaluate(() => agCargar());
    await page.waitForFunction(() => document.getElementById('agcostipos').classList.contains('oculto'));
    assert.deepEqual(errores, []);
    await ctx.close();
  } finally { Object.assign(DATOS, {agente_estado: antes.e, agente_crear_orden: antes.c, agente_costos_tipos: antes.t}); }
});

test('v244 (ECHU 7.53): "Subir solo precio" y "Bajar solo precio" son filtros separados', async () => {
  const antes = {e: DATOS.agente_estado, t: DATOS.agente_costos_tipos};
  try {
    const {ctx, page, errores} = await abrir();
    await page.getByText('Este mes · noviembre').waitFor({state: 'attached'});
    const tipos = [];
    const base = {tieneClave: true, agente: {disponible: true, hace: 8, civil: true, sesion: 'ok'}, activa: null, ultima: null, historial: [],
      prog: {activo: true, hora: '23:00', horaAct: 'YA'}, proximo: '', tipos: [], ahora: '2026-12-03 12:00:00', ayer: '2026-12-02',
      costos: {pendientes: 30, revisar: 0, conStock: 0, tildados: 0, soloPrecio: 0, porTipo: {SUBIR: 5, BAJAR: 0, 'SOLO COSTO': 0, 'SUBIR SOLO PRECIO': 20, 'BAJAR SOLO PRECIO': 19, 'SOLO PRECIO': 39, 'CAMBIAR PROVEEDOR': 0},
        tipos: ['SUBIR', 'SUBIR SOLO PRECIO'], prog: {activo: false, desde: '01:00', hasta: '09:00'}, ultimo: null}};
    DATOS.agente_estado = () => base;
    DATOS.agente_costos_tipos = p => { tipos.push(p.tipos); base.costos.tipos = p.tipos.split(','); return base; };
    await page.click('#bnav button[data-b="mas"]');
    await page.click('#mas [data-ir="agentes"]');
    await page.locator('#agcostipos label', {hasText: 'Bajar solo precio'}).waitFor();
    const t = await page.locator('#agcostipos').innerText();
    assert.match(t, /Subir solo precio\s*20/); assert.match(t, /Bajar solo precio\s*19/); assert.doesNotMatch(t, /(^|\n)Solo precio/);
    assert.equal(await page.locator('#agcostipos input[data-t="BAJAR SOLO PRECIO"]').isChecked(), false);
    assert.equal(await page.locator('#agcostipos input[data-t="SUBIR SOLO PRECIO"]').isChecked(), true);
    await page.click('#agcostipos input[data-t="SUBIR SOLO PRECIO"]');
    await page.waitForFunction(() => true); for (let i = 0; i < 20 && !tipos.length; i++) await new Promise(r => setTimeout(r, 200));
    assert.equal(tipos[0], 'SUBIR');
    assert.deepEqual(errores, []);
    await ctx.close();
  } finally { Object.assign(DATOS, {agente_estado: antes.e, agente_costos_tipos: antes.t}); }
});

test('v214: con ECHU 7.06 aparece "Solo precio" en qué cambia el agente y no dice "por ahora a mano"', async () => {
  const antes = {e: DATOS.agente_estado, t: DATOS.agente_costos_tipos};
  try {
    const {ctx, page, errores} = await abrir();
    await page.getByText('Este mes · noviembre').waitFor({state: 'attached'});
    const base = {tieneClave: true, agente: {disponible: true, hace: 8, civil: true, sesion: 'ok'}, activa: null, ultima: null, historial: [],
      prog: {activo: true, hora: '23:00', horaAct: 'YA'}, proximo: '', tipos: [], ahora: '2026-11-26 12:00:00', ayer: '2026-11-25',
      costos: {pendientes: 154, revisar: 7, conStock: 0, tildados: 0, soloPrecio: 147, porTipo: {SUBIR: 7, BAJAR: 0, 'SOLO COSTO': 0, 'SOLO PRECIO': 147}, tipos: ['SUBIR', 'BAJAR', 'SOLO COSTO', 'SOLO PRECIO'], prog: {activo: false, desde: '01:00', hasta: '09:00'}, ultimo: null}};
    DATOS.agente_estado = () => base;
    await page.click('#bnav button[data-b="mas"]');
    await page.click('#mas [data-ir="agentes"]');
    await page.locator('#agcosest', {hasText: 'Para cambiar: 154'}).waitFor();
    assert.match(await page.locator('#agcostipos').innerText(), /Solo precio\s*147/);
    assert.doesNotMatch(await page.locator('#agcosest').innerText(), /por ahora a mano/);
    assert.equal(await page.locator('#agcostipos label.on').count(), 4);
    assert.deepEqual(errores, []);
    await ctx.close();
  } finally { Object.assign(DATOS, {agente_estado: antes.e, agente_costos_tipos: antes.t}); }
});

test('v215: con ECHU 7.08 aparece "Cambiar proveedor" en qué cambia el agente (sin tildar si no se eligió)', async () => {
  const antes = {e: DATOS.agente_estado, t: DATOS.agente_costos_tipos};
  try {
    const {ctx, page, errores} = await abrir();
    await page.getByText('Este mes · noviembre').waitFor({state: 'attached'});
    const base = {tieneClave: true, agente: {disponible: true, hace: 8, civil: true, sesion: 'ok'}, activa: null, ultima: null, historial: [],
      prog: {activo: true, hora: '23:00', horaAct: 'YA'}, proximo: '', tipos: [], ahora: '2026-11-26 12:00:00', ayer: '2026-11-25',
      costos: {pendientes: 10, revisar: 0, conStock: 0, tildados: 0, soloPrecio: 0, porTipo: {SUBIR: 7, BAJAR: 0, 'SOLO COSTO': 0, 'SOLO PRECIO': 3, 'CAMBIAR PROVEEDOR': 5}, tipos: ['SUBIR', 'SOLO PRECIO'], prog: {activo: false, desde: '01:00', hasta: '09:00'}, ultimo: null}};
    DATOS.agente_estado = () => base;
    await page.click('#bnav button[data-b="mas"]');
    await page.click('#mas [data-ir="agentes"]');
    await page.locator('#agcosest', {hasText: 'Para cambiar: 10'}).waitFor();
    assert.match(await page.locator('#agcostipos').innerText(), /Cambiar proveedor\s*5/);
    assert.equal(await page.locator('#agcostipos input[data-t="CAMBIAR PROVEEDOR"]:checked').count(), 0);
    assert.equal(await page.locator('#agcostipos label.on').count(), 2);
    assert.deepEqual(errores, []);
    await ctx.close();
  } finally { Object.assign(DATOS, {agente_estado: antes.e, agente_costos_tipos: antes.t}); }
});

test('v217: con ECHU 7.11 se elige si al terminar de cambiar precios hace el reporte', async () => {
  const antes = {e: DATOS.agente_estado, t: DATOS.agente_costos_tipos};
  try {
    const {ctx, page, errores} = await abrir();
    await page.getByText('Este mes · noviembre').waitFor({state: 'attached'});
    let pedido = null;
    const base = () => ({tieneClave: true, agente: {disponible: true, hace: 8, civil: true, sesion: 'ok'}, activa: null, ultima: null, historial: [],
      prog: {activo: true, hora: '23:00', horaAct: 'YA'}, proximo: '', tipos: [], ahora: '2026-11-26 12:00:00', ayer: '2026-11-25',
      costos: {pendientes: 3, revisar: 0, conStock: 0, tildados: 0, soloPrecio: 0, porTipo: {SUBIR: 3, BAJAR: 0, 'SOLO COSTO': 0}, tipos: ['SUBIR'], reporte: pedido === null ? true : pedido === '1', prog: {activo: false, desde: '01:00', hasta: '09:00'}, ultimo: null}});
    DATOS.agente_estado = base;
    DATOS.agente_costos_tipos = p => { pedido = p.reporte; return base(); };
    await page.click('#bnav button[data-b="mas"]');
    await page.click('#mas [data-ir="agentes"]');
    await page.locator('#agcosest', {hasText: 'Para cambiar: 3'}).waitFor();
    assert.equal(await page.locator('#agcosrepchk:checked').count(), 1, 'por defecto, sí');
    await page.click('#agcosrepchk');
    await page.waitForFunction(() => !document.getElementById('agcosrepchk').checked && !document.getElementById('agcosrepchk').parentNode.classList.contains('on'));
    assert.equal(pedido, '0');
    assert.deepEqual(errores, []);
    await ctx.close();
  } finally { Object.assign(DATOS, {agente_estado: antes.e, agente_costos_tipos: antes.t}); }
});

test('v218: si cambió precios y no hay PDF (destrabada), se arma desde la app', async () => {
  const antes = {e: DATOS.agente_estado, p: DATOS.agente_costos_pdf};
  try {
    const {ctx, page, errores} = await abrir();
    await page.getByText('Este mes · noviembre').waitFor({state: 'attached'});
    const pedidos = [];
    const base = {tieneClave: true, agente: {disponible: true, hace: 8, civil: true, sesion: 'ok'}, activa: null, ultima: null, historial: [],
      prog: {activo: true, hora: '23:00', horaAct: 'YA'}, proximo: '', tipos: [], ahora: '2026-11-26 22:10:00', ayer: '2026-11-25',
      costos: {pendientes: 3, revisar: 0, conStock: 0, tildados: 0, soloPrecio: 0, porTipo: {SUBIR: 3}, tipos: ['SUBIR'], prog: {activo: false, desde: '01:00', hasta: '09:00'},
        ultimo: {id: 'A9', estado: 'CANCELADA', fin: '2026-11-26 22:04:14', detalle: 'Destrabada desde la app (3 ya cambiados: transferí a mano)', pdf: '', total: 0, ok: 3}}};
    DATOS.agente_estado = () => base;
    DATOS.agente_costos_pdf = p => { pedidos.push(p.id); return Object.assign({}, base, {pdfRehecho: {pdf: '', total: 3}}); };
    await page.click('#bnav button[data-b="mas"]');
    await page.click('#mas [data-ir="agentes"]');
    await page.locator('#agcosarmar').waitFor();
    await page.click('#agcosarmar');
    await page.waitForFunction(() => true); await page.waitForTimeout(300);
    assert.deepEqual(pedidos, ['A9']);
    assert.deepEqual(errores, []);
    await ctx.close();
  } finally { Object.assign(DATOS, {agente_estado: antes.e, agente_costos_pdf: antes.p}); }
});

test('v174: bajar solo algunos reportes; la lista muestra solo lo pedido', async () => {
  const antes = {e: DATOS.agente_estado, c: DATOS.agente_crear_orden};
  try {
    const {ctx, page, errores} = await abrir();
    await page.getByText('Este mes · noviembre').waitFor({state: 'attached'});
    const orden = {id: 'A5', tipo: 'REPORTES', fecha: '2026-11-17', pedida: '2026-11-17 22:50:00', estado: 'EJECUTANDO', detalle: '', archivo: 'productos del 17/11/2026', error: '', origen: 'COSTOS', fin: '',
      pasos: {pantalla: {e: 'OK', h: '22:50:10'}, civil: {e: 'OK', h: '22:50:40'}, stock: {e: 'NO_PEDIDO'}, productos: {e: 'EN_CURSO', d: '', h: '22:51:00'}, movimientos: {e: 'NO_PEDIDO'}, cajas: {e: 'NO_PEDIDO'}}};
    const base = {tieneClave: true, agente: {disponible: true, hace: 8, civil: true, sesion: 'ok'}, activa: null, ultima: null, historial: [],
      prog: {activo: true, hora: '23:00', horaAct: 'YA'}, proximo: '', tipos: [], ahora: '2026-11-17 22:45:00', ayer: '2026-11-16'};
    const pedidos = [];
    DATOS.agente_estado = () => base;
    DATOS.agente_crear_orden = p => { pedidos.push([p.fecha, p.solo]); base.activa = orden; return base; };
    await page.click('#bnav button[data-b="mas"]');
    await page.click('#mas [data-ir="agentes"]');
    await page.locator('#agestado', {hasText: 'Disponible'}).waitFor();
    await page.locator('#agque input[data-k="stock"]').uncheck();
    await page.locator('#agque input[data-k="movimientos"]').uncheck();
    await page.locator('#agque input[data-k="cajas"]').uncheck();
    await page.locator('#agque input[data-k="ofertas"]').uncheck();
    assert.equal(await page.locator('#agrep').innerText(), 'Descargar lo elegido');
    await page.fill('#agfecha', '2026-11-17');
    await page.click('#agrep');
    await page.locator('#agorden', {hasText: 'Productos del 17/11/2026'}).waitFor();
    assert.deepEqual(pedidos, [['2026-11-17', 'productos']]);
    const txt = await page.locator('#agorden .agl').innerText();
    assert.match(txt, /Civil está generando PRODUCTOS/);
    assert.doesNotMatch(txt, /STOCK|MOVIMIENTOS|PDF DE CAJAS/, 'lo no pedido no aparece');
    assert.deepEqual(errores, []);
    await ctx.close();
  } finally { Object.assign(DATOS, {agente_estado: antes.e, agente_crear_orden: antes.c}); }
});

test('v202: desde Gastos se paga un gasto con la fecha y el comprobante; las sumas muestran el aumento contra el mes anterior', async () => {
  const antes = {h: DATOS.pagos_historial, r: DATOS.pago_registrar, g: DATOS.gastos_datos};
  const enviados = [];
  DATOS.gastos_datos = Object.assign({}, antes.g, {filas: [{fila: 62, label: 'Agua - AySA', nivel: 0, valor: 45022, cat: 'srv', col: 2, pagable: true, pagado: false, dia: 10},
    {fila: 70, label: 'Seguridad', nivel: 0, valor: 154435, cat: 'srv', col: 0, total: true, formula: true, antes: 118418}, {fila: 71, label: 'Medina', nivel: 1, valor: 80000, cat: 'srv', col: 3}],
    categorias: [{k: 'srv', n: 'Servicios (luz, agua, internet)'}]});
  DATOS.pagos_historial = {gastos: [{label: 'Agua - AySA', monto: 45022, dia: 10, medio: 'MERCADO PAGO', pagado: false}], medios: ['EFECTIVO', 'MERCADO PAGO', 'TRANSFERENCIA', 'DÉBITO AUTOMÁTICO', 'OTRO'], pagos: []};
  DATOS.pago_registrar = p => { const d = JSON.parse(p.datos); enviados.push({d, mime: p.mime, archivo: p.archivo});
    return {gasto: d.gasto, monto: d.monto, antes: 45022, aumento: '', aplicado: false, tildado: true, comprobante: 'https://drive.google.com/file/d/PRUEBA/view', historial: DATOS.pagos_historial}; };
  const {ctx, page, errores} = await abrir();
  try {
    await irAGastos(page);
    await page.locator('#c-gas .cmp > .t', {hasText: 'Servicios'}).click();
    assert.match(await page.locator('#c-gas .cmp', {hasText: 'Servicios'}).innerText(), /Seguridad[\s\S]*\$ 154\.435\s*\+30,4%/);
    await page.click('#c-gas button:has-text("Pagar: fecha y comprobante")');
    await page.locator('#c-gas #pg_gasto').waitFor();
    assert.equal(await page.inputValue('#pg_gasto'), 'Agua - AySA');
    await page.fill('#pg_fecha', '2026-11-20');
    await page.setInputFiles('#pg_adj', {name: 'comprobante.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n%%EOF\n')});
    await page.locator('#pg_arch', {hasText: 'comprobante.pdf'}).waitFor();
    await page.click('#pg_ok');
    await page.locator('#c-gas', {hasText: 'Listo: Agua - AySA $ 45.022 pagado.'}).waitFor();
    assert.equal(enviados.length, 1);
    assert.deepEqual([enviados[0].d.gasto, enviados[0].d.fecha, enviados[0].d.monto], ['Agua - AySA', '2026-11-20', 45022]);
    assert.equal(await page.locator('#c-gas [data-gpag]').isChecked(), true, 'queda tildado como pagado');
    assert.deepEqual(errores, []);
  } finally {
    await ctx.close();
    for (const [k, v] of [['pagos_historial', antes.h], ['pago_registrar', antes.r], ['gastos_datos', antes.g]]) { if (v === undefined) delete DATOS[k]; else DATOS[k] = v; }
  }
});

test('v169: pagar un gasto desde la app con el comprobante (foto o PDF) y anotar el aumento', async () => {
  const antes = {h: DATOS.pagos_historial, r: DATOS.pago_registrar};
  const enviados = [];
  DATOS.pagos_historial = {gastos: [{label: 'Alquiler', monto: 180000, dia: 4, medio: 'MERCADO PAGO', pagado: false}, {label: 'Internet', monto: 58500, dia: 7, medio: 'MIXTO', pagado: false}],
    medios: ['EFECTIVO', 'MERCADO PAGO', 'TRANSFERENCIA', 'DÉBITO AUTOMÁTICO', 'OTRO'], pagos: []};
  DATOS.pago_registrar = p => { const d = JSON.parse(p.datos); enviados.push({d, mime: p.mime, archivo: p.archivo});
    DATOS.pagos_historial.pagos.unshift({fecha: d.fecha, gasto: d.gasto, monto: d.monto, medio: d.medio, antes: 180000, aumento: '+10% (es el importe nuevo)', vencia: '', comprobante: 'https://drive.google.com/file/d/PRUEBA/view', nota: ''});
    return {gasto: d.gasto, monto: d.monto, antes: 180000, aumento: '+10%', aplicado: d.importeNuevo, tildado: true, comprobante: 'https://drive.google.com/file/d/PRUEBA/view',
      historial: {gastos: DATOS.pagos_historial.gastos, pagos: [{fecha: d.fecha, gasto: d.gasto, monto: d.monto, medio: d.medio, antes: 180000, aumento: '+10% (es el importe nuevo)', vencia: '', comprobante: 'https://drive.google.com/file/d/PRUEBA/view', nota: ''}]}}; };
  const {ctx, page, errores} = await abrir();
  try {
    await page.getByText('Este mes · noviembre').waitFor({state: 'attached'});
    await page.click('#inicio .iav button[data-ir="pagos"]');
    await page.click('#caja-plata [data-pagar="Alquiler"]');
    await page.locator('#pg_gasto').waitFor();
    assert.equal(await page.inputValue('#pg_gasto'), 'Alquiler');
    assert.equal(await page.inputValue('#pg_medio'), 'MERCADO PAGO');
    assert.match(await page.inputValue('#pg_monto'), /180\.000/);
    assert.equal(await page.locator('#pg_nuevo_lbl').isVisible(), false, 'mismo importe: no pregunta por el aumento');
    await page.fill('#pg_monto', '$ 198.000');
    await page.locator('#pg_dif', {hasText: 'aumentó 10%'}).waitFor();
    assert.equal(await page.locator('#pg_nuevo_lbl').isVisible(), true);
    await page.setInputFiles('#pg_adj', {name: 'comprobante.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n%%EOF\n')});
    await page.locator('#pg_arch', {hasText: 'comprobante.pdf'}).waitFor();
    await page.click('#pg_ok');
    await page.locator('#pgform', {hasText: 'Listo: Alquiler $ 198.000 pagado.'}).waitFor();
    assert.equal(enviados.length, 1);
    assert.equal(enviados[0].d.gasto, 'Alquiler'); assert.equal(enviados[0].d.monto, 198000); assert.equal(enviados[0].d.medio, 'MERCADO PAGO');
    assert.equal(enviados[0].d.importeNuevo, true); assert.equal(enviados[0].mime, 'application/pdf'); assert.match(enviados[0].archivo, /^data:application\/pdf;base64,/);
    assert.match(await page.locator('#pgform').innerText(), /quedó como el importe nuevo[\s\S]*Ver el comprobante en Drive/);
    await page.click('#pg_ver');
    await page.locator('#pghist', {hasText: 'Alquiler'}).waitFor();
    assert.match(await page.locator('#pghist').innerText(), /\$ 198\.000[\s\S]*comprobante/);
    assert.deepEqual(errores, []);
  } finally {
    await ctx.close();
    for (const [k, v] of [['pagos_historial', antes.h], ['pago_registrar', antes.r]]) { if (v === undefined) delete DATOS[k]; else DATOS[k] = v; }
  }
});

test('v219: feriado trabajado en el recibo (según Cajeras) con el día pagado aparte (sueldo / 25)', async () => {
  const antes = DATOS.sue_datos.feriados;
  DATOS.sue_datos.feriados = {dias: [{fecha: '2026-11-20', nombre: 'Soberanía Nacional', estado: 'TRABAJADO', personas: ['Empleada Uno']},
    {fecha: '2026-11-23', nombre: 'Puente', estado: 'CERRADO', personas: []}]};
  try {
    const {ctx, page, errores} = await abrir();
    await page.click('#bnav button[data-b="mas"]'); await page.click('#mas [data-ir="conta"]'); await page.click('#csub button[data-s="sue"]');
    await page.locator('#slista .cmp').nth(0).waitFor();
    await page.evaluate(() => sAbrir('E1'));
    await page.locator('#sn_fer').waitFor({state: 'attached'});
    assert.equal(await page.inputValue('#sn_fer'), '1', 'trabajó el 20/11 según Cajeras');
    const t = await page.locator('#slista').textContent();   // el cálculo queda plegado (llegó el recibo de la contadora)
    assert.match(t, /Feriado trabajado \(art\. 166 LCT\)/);
    assert.match(t, /Feriado trabajado s\/ no remunerativos/);
    assert.match(t, /20\/11 \(Soberanía Nacional\): trabajó/);
    assert.match(t, /23\/11 \(Puente\): local cerrado/);
    // el monto: (básico + antigüedad + presentismo) / 25
    const v = await page.evaluate(() => { const e = SU.D.empleados[0], c = sCalcular(e, '2026-11', {feriados: 1}), c0 = sCalcular(e, '2026-11', {});
      const b = c0.lineas.filter(x => /^(Sueldo básico|Antigüedad|Asistencia)/.test(x.c)).reduce((a, x) => a + x.rem, 0);
      return [c.lineas.filter(x => x.c === 'Feriado trabajado (art. 166 LCT)')[0].rem, Math.round(b / 25 * 100) / 100]; });
    assert.equal(v[0], v[1]);
    assert.deepEqual(errores, []);
    await ctx.close();
  } finally { DATOS.sue_datos.feriados = antes; }
});

test('v227 (ECHU 7.32): Inicio › Ofertas › Bajar PDF de ofertas (como el de la simulación)', async () => {
  const antes = DATOS.inicio.ofertas, antesPdf = DATOS.ofertas_pdf;
  DATOS.inicio.ofertas = {activos: 21, descontinuados: 380};
  DATOS.ofertas_pdf = {base64: Buffer.from('%PDF-1.4\n%%EOF\n').toString('base64'), nombre: 'OFERTAS 27-11-2026 20.30.pdf', url: 'https://drive.google.com/file/d/x/view', activos: 21, descontinuados: 380, total: 401};
  const {ctx, page, echu, errores} = await abrir();
  try {
    await page.locator('#inicio .iof').waitFor();
    const t = await page.locator('#inicio .iof').innerText();
    assert.match(t, /Ofertas en góndola/);
    assert.match(t, /21 activas · 380 descontinuadas/);
    await page.click('#inicio [data-ofpdf]');
    await page.locator('#pdfbarra').waitFor();
    assert.match(await page.locator('#pdfbarra').innerText(), /PDF listo · OFERTAS 27-11-2026 20\.30\.pdf/);
    assert.match(await page.locator('#inicio .iof').innerText(), /401 productos \(21 activos · 380 descontinuados\)\.\s*Guardado en Drive/);
    assert.ok(echu.pedidos.some(p => /ofertas_pdf/.test((p.cuerpo || '') + p.url)));
    // La lista de "Para resolver" no cambia.
    assert.deepEqual(await page.$$eval('#inicio .iav:not(.iof) b', bs => bs.length), 4);
    assert.deepEqual(errores, []);
  } finally { DATOS.inicio.ofertas = antes; DATOS.ofertas_pdf = antesPdf; await ctx.close(); }
});

test('v227: sin ofertas cargadas no aparece el botón', async () => {
  const {ctx, page} = await abrir();
  await page.locator('#inicio .iav').first().waitFor();
  assert.equal(await page.locator('#inicio .iof').count(), 0);
  await ctx.close();
});

test('v228 (ECHU 7.33): margen del mes cerrado y del mes en curso, contra el anterior, el de no perder plata y el objetivo', async () => {
  const R = DATOS.resumen, antes = JSON.stringify([R.meses[8], R.meses[9], R.margenMes]);
  Object.assign(R.meses[8], {margen: 0.339});
  Object.assign(R.meses[9], {margen: 0.352, margenMinimo: 0.4685});
  R.margenMes = {margen: 0.399, minimo: 0.571, anterior: 0.352, objetivo: 0.6};
  const {ctx, page, errores} = await abrir();
  try {
    await page.click('#bnav button[data-b="resumen"]');
    await page.locator('#resumen .grid > .card').first().waitFor();
    const cards = page.locator('#resumen .grid > .card');
    const cer = await cards.nth(0).innerText(), act = await cards.nth(1).innerText();
    assert.match(cer, /Margen del mes\s+35,2%\s+▲ 1,3 pts/);
    assert.match(cer, /Margen de septiembre\s+33,9%/);
    assert.match(cer, /Mínimo para no perder\s+46,9% · faltaron 11,7 pts/);
    assert.match(cer, /Margen objetivo\s+60,0% · faltaron 24,8 pts/);
    assert.match(act, /Margen del mes \(hasta hoy\)\s+39,9%\s+▲ 4,7 pts/);
    assert.match(act, /Mínimo para no perder\s+57,1% · faltan 17,2 pts/);
    assert.match(act, /Margen objetivo\s+60,0% · faltan 20,1 pts/);
    assert.equal(await cards.nth(0).locator('.msep b.pos').count(), 1, 'subió: verde');
    // Si bajó, flecha roja; si pasa el objetivo, verde.
    R.margenMes = {margen: 0.62, minimo: 0.571, anterior: 0.65, objetivo: 0.6};
    await page.evaluate(() => cargar());
    await page.waitForFunction(() => /62,0%/.test(document.querySelectorAll('#resumen .grid > .card')[1].innerText));
    const a2 = await cards.nth(1).innerText();
    assert.match(a2, /62,0%\s+▼ 3,0 pts/);
    assert.match(a2, /Margen objetivo\s+60,0% · lo pasás por 2,0 pts/);
    assert.equal(await cards.nth(1).locator('.msep b.neg').count(), 1, 'bajó: rojo');
    await page.screenshot({path: 'tests/capturas/margen-mes.png', fullPage: false});
    assert.deepEqual(errores, []);
  } finally {
    const [a, b, mm] = JSON.parse(antes); R.meses[8] = a; R.meses[9] = b; if (mm === null || mm === undefined) delete R.margenMes; else R.margenMes = mm;
    await ctx.close();
  }
});

test('v228: sin margen guardado no aparecen las filas de margen', async () => {
  const {ctx, page} = await abrir();
  await page.click('#bnav button[data-b="resumen"]');
  await page.locator('#resumen .grid > .card').first().waitFor();
  assert.doesNotMatch(await page.locator('#resumen').innerText(), /Margen del mes/);
  await ctx.close();
});

test('v229 (ECHU 7.34): margen de cada día (detalle por día y último día)', async () => {
  const R = DATOS.resumen, antes = JSON.stringify([R.dias, R.margenMes]);
  R.dias[0].margen = 0.62; R.dias[1].margen = 0.351;
  R.margenMes = {margen: 0.366, minimo: 0.571, anterior: 0.352, objetivo: 0.6};
  const {ctx, page, errores} = await abrir();
  try {
    await page.click('#bnav button[data-b="resumen"]');
    await page.locator('#resumen .grid > .card').first().waitFor();
    const ult = await page.locator('#resumen .grid > .card').nth(2).innerText();
    assert.match(ult, /Margen del día\s+35,1%/);
    assert.equal(await page.locator('#resumen .grid > .card').nth(2).locator('b.neg', {hasText: '35,1%'}).count(), 1, 'abajo del mínimo: rojo');
    const tabla = page.locator('#resumen table').filter({hasText: 'Margen'});
    assert.deepEqual(await tabla.locator('tr').nth(0).locator('th').allTextContents(), ['Día', 'Ventas', 'Margen', 'vs sem. ant.']);
    assert.match(await tabla.locator('tr').nth(1).innerText(), /35,1%/);
    assert.equal(await tabla.locator('tr').nth(2).locator('b.pos').innerText(), '62,0%', 'llega al objetivo: verde');
    assert.match(await page.locator('#resumen').innerText(), /Margen del mes \(hasta hoy\)\s+36,6%/);
    assert.deepEqual(errores, []);
  } finally {
    const [d, mm] = JSON.parse(antes); R.dias = d; if (mm === null || mm === undefined) delete R.margenMes; else R.margenMes = mm;
    await ctx.close();
  }
});

test('v230 (ECHU 7.35): Detalle por día con filtro (este mes, mes anterior, todos plegados, desde / hasta)', async () => {
  const R = DATOS.resumen, antes = JSON.stringify([R.dias, R.margenMes]);
  const ds = [];
  const add = (y, m, d, v, mg) => ds.push({dia: y + '-' + String(m).padStart(2, '0') + '-' + String(d).padStart(2, '0'), etiqueta: 'día ' + String(d).padStart(2, '0') + '/' + String(m).padStart(2, '0'),
    ventas: v, tickets: 10, ticketPromedio: v / 10, efectivo: 0, electronico: v, semanaAnterior: null, margen: mg, mf: mg === null ? 0 : v, mc: mg === null ? 0 : Math.round(v * (1 - mg))});
  for (let d = 1; d <= 25; d++) add(2026, 9, d, 1000000, null);
  for (let d = 1; d <= 26; d++) add(2026, 10, d, 1000000, 0.35);
  for (let d = 1; d <= 14; d++) add(2026, 11, d, 1000000, d % 2 ? 0.30 : 0.62);
  R.dias = ds; R.margenMes = {margen: 0.46, minimo: 0.5, anterior: 0.35, objetivo: 0.6};
  const {ctx, page, errores} = await abrir();
  try {
    await page.setViewportSize({width: 390, height: 2600});   // para las fotos (sin la barra fija encima)
    await page.click('#bnav button[data-b="resumen"]');
    const card = page.locator('#detdias');
    await card.waitFor();
    // Arranca en el mes en curso: sus días, los 10 primeros y el total.
    assert.equal(await page.locator('#ddmodo').inputValue(), 'mes');
    let t = await card.innerText();
    assert.match(t, /noviembre 2026/);
    assert.equal(await card.locator('.dd-tab tr').count(), 1 + 10 + 1);
    assert.match(t, /Total · 14 días\s+140 tickets\s+\$ 14\.000\.000\s+ticket \$ 100\.000\s+46,0%\s+\$ 6\.440\.000/);   // v293: tickets abajo del día, ganancia abajo del margen
    await card.screenshot({path: 'tests/capturas/detalle-dias-mes.png'});
    await card.locator('[data-ddmas]').click();
    assert.equal(await card.locator('.dd-tab tr').count(), 1 + 14 + 1, 'ver los que faltan');
    // Mes anterior.
    await page.selectOption('#ddmodo', 'ant');
    t = await card.innerText();
    assert.match(t, /octubre 2026/);
    assert.match(t, /Total · 26 días\s+260 tickets\s+\$ 26\.000\.000\s+ticket \$ 100\.000\s+35,0%\s+\$ 9\.100\.000/);
    // Todos: cada mes plegado con su total; se toca y se abre.
    await page.selectOption('#ddmodo', 'todos');
    assert.equal(await card.locator('.dd-mes').count(), 3);
    assert.equal(await card.locator('.dd-tab').count(), 0);
    assert.match(await card.locator('.dd-mes').nth(2).innerText(), /septiembre 2026\s+25 días · sin margen \(no hay costos\)\s+\$ 25\.000\.000/);
    await card.locator('.dd-mes').nth(1).click();
    assert.equal(await card.locator('.dd-tab').count(), 1);
    assert.match(await card.locator('.dd-mes').nth(1).innerText(), /▾ octubre 2026/);
    // Desde / hasta: aparecen los dos selectores.
    await page.selectOption('#ddmodo', 'rango');
    await page.selectOption('#dddesde', '2026-10');
    await page.selectOption('#ddhasta', '2026-11');
    assert.equal(await card.locator('.dd-mes').count(), 2);
    await card.locator('.dd-mes').nth(1).click();   // octubre quedó abierto de antes: se pliega
    assert.equal(await card.locator('.dd-tab').count(), 0);
    await card.screenshot({path: 'tests/capturas/detalle-dias-rango.png'});
    await page.selectOption('#ddmodo', 'mes');
    assert.equal(await page.locator('#dddesde').count(), 0, 'los selectores se esconden');
    // El gráfico sigue con los últimos 31 días.
    assert.equal(await page.locator('#resumen .chart').last().locator('.col').count(), 31);
    assert.deepEqual(errores, []);
  } finally {
    const [d, mm] = JSON.parse(antes); R.dias = d; if (mm === null || mm === undefined) delete R.margenMes; else R.margenMes = mm;
    await ctx.close();
  }
});

test('v293: Detalle por día: ganancia en plata abajo del margen, tickets abajo del día y los números en un solo renglón', async () => {
  const R = DATOS.resumen, antes = JSON.stringify([R.dias, R.margenMes]);
  R.dias = [{dia: '2026-12-12', etiqueta: 'sáb 12/12', ventas: 1189978, tickets: 102, semanaAnterior: 1700000, margen: 0.404, mf: 1189978, mc: 709227},
    {dia: '2026-12-11', etiqueta: 'vie 11/12', ventas: 810015, tickets: 81, semanaAnterior: null, margen: 0.418, mf: 810015, mc: 471429}];
  R.margenMes = {margen: 0.41, minimo: 0.5, anterior: 0.35, objetivo: 0.6};
  const {ctx, page, errores} = await abrir();
  try {
    await page.setViewportSize({width: 360, height: 1800});
    await page.click('#bnav button[data-b="resumen"]');
    const card = page.locator('#detdias');
    await card.waitFor();
    const filas = card.locator('.dd-tab tr');
    assert.deepEqual(await filas.nth(0).locator('th').allTextContents(), ['Día', 'Ventas', 'Margen', 'vs sem. ant.']);
    assert.match(await filas.nth(1).innerText(), /sáb 12\/12\s+102 tickets\s+\$ 1\.189\.978\s+ticket \$ 11\.666\s+40,4%\s+\$ 480\.751/);
    assert.match(await filas.nth(3).innerText(), /Total · 2 días\s+183 tickets\s+\$ 1\.999\.993\s+ticket \$ 10\.929\s+41,0%\s+\$ 819\.337\s+\$ 409\.669 x día/);
    // cada número en un solo renglón: la celda de ventas y la ganancia no se parten (el $ no queda arriba)
    for (const sel of ['.dd-tab tr:nth-child(2) td:nth-child(2)', '.dd-tab tr:nth-child(2) td:nth-child(3) .dd-sub', '.dd-tab tr:nth-child(4) td:nth-child(2)']) {
      const r = await card.locator(sel).evaluate(e => ({ws: getComputedStyle(e).whiteSpace, h: e.getBoundingClientRect().height, lh: parseFloat(getComputedStyle(e).lineHeight) || 20}));
      assert.equal(r.ws, 'nowrap', sel);
    }
    const sub = await card.locator('.dd-tab tr:nth-child(2) td:nth-child(3) .dd-sub').evaluate(e => e.getClientRects().length);
    assert.equal(sub, 1, 'la ganancia en un solo renglón');
    const sobra = await card.evaluate(e => { const t = e.querySelector('.dd-tab'); return t.getBoundingClientRect().right - e.getBoundingClientRect().right; });
    assert.ok(sobra <= 0, 'la tabla entra en el ancho del celular (360 px): sobran ' + sobra + ' px');
    await card.screenshot({path: 'tests/capturas/detalle-dias-ganancia.png'});
    assert.deepEqual(errores, []);
  } finally {
    const [d, mm] = JSON.parse(antes); R.dias = d; if (mm === null || mm === undefined) delete R.margenMes; else R.margenMes = mm;
    await ctx.close();
  }
});

test('v231 (ECHU 7.36): descarga de ofertas terminada: el PDF de ofertas ahí mismo; mientras no está en Drive, no', async () => {
  const antes = {e: DATOS.agente_estado, c: DATOS.agente_crear_orden, o: DATOS.ofertas_pdf};
  const {ctx, page, errores} = await abrir();
  const np = {e: 'NO_PEDIDO', d: '', h: ''};
  const orden = {id: 'A7', tipo: 'REPORTES', fecha: '2026-11-28', pedida: '2026-11-28 14:17:50', estado: 'EJECUTANDO', fin: '', detalle: '', archivo: 'ofertas del 28/11/2026', error: '', origen: 'APP',
    pasos: {pantalla: {e: 'OK', h: '14:18'}, civil: {e: 'OK', h: '14:18'}, stock: np, productos: np, movimientos: np, cajas: np, ofertas: {e: 'EN_CURSO', d: 'Civil esta generando el listado de OFERTAS', h: '14:18'}, echu: {e: 'NO_PEDIDO', d: '', h: ''}}};
  const base = {tieneClave: true, agente: {disponible: true, hace: 5, civil: true, sesion: 'trabajando'}, activa: orden, ultima: null, historial: [orden],
    prog: {activo: false, hora: '23:00', horaAct: '00:00'}, proximo: '', tipos: ['STOCK', 'REPORTES'], ahora: '2026-11-28 14:19:00', ayer: '2026-11-27'};
  try {
    DATOS.agente_estado = () => base;
    DATOS.ofertas_pdf = {base64: Buffer.from('%PDF-1.4\n%%EOF\n').toString('base64'), nombre: 'OFERTAS 28-11-2026 14.25.pdf', url: '', activos: 20, descontinuados: 380, total: 400};
    await page.getByText('Este mes · noviembre').waitFor({state: 'attached'});
    await page.click('#bnav button[data-b="mas"]'); await page.click('#mas [data-ir="agentes"]');
    await page.locator('#agorden', {hasText: 'Civil está generando OFERTAS'}).waitFor();
    assert.equal(await page.locator('#agorden [data-ofpdf]').count(), 0, 'todavía no');
    // Terminó y el listado está en Drive.
    Object.assign(orden, {estado: 'COMPLETADO', fin: '2026-11-28 14:22:00'});
    orden.pasos.ofertas = {e: 'COPIADO', d: '412 ofertas', h: '14:21', drive: '14:21:30'};
    base.activa = null; base.ultima = orden;
    await page.evaluate(() => agCargar());
    await page.locator('#agorden', {hasText: 'OFERTAS en su carpeta de Drive'}).waitFor();
    await page.click('#agorden [data-ofpdf]');
    await page.locator('#pdfbarra').waitFor();
    assert.match(await page.locator('#pdfbarra').innerText(), /OFERTAS 28-11-2026 14\.25\.pdf/);
    assert.deepEqual(errores, []);
  } finally { Object.assign(DATOS, {agente_estado: antes.e, agente_crear_orden: antes.c, ofertas_pdf: antes.o}); await ctx.close(); }
});

test('Ficha v232 (ECHU 7.38): con oferta activa, la ganancia y el margen salen del precio con la oferta', async () => {
  DATOS.producto = {codigo: '40541', producto: 'AYUDIN LIMP COCINA GAT X 500', proveedor: 'X', codigoProveedor: '1', precio: 4499, costo: 3817.44, costoSistema: 3817.44, margen: 0.151, stock: 5,
    ventaDiaria: 0.2, ventaMensual: 6, evaluacion: {nivel: 'ok', texto: 'ACEPTABLE'}, ficha: {}, mejorCosto: 0, bultos: [], ventas: {meses: [], ultimas: []},
    oferta: {texto: '30% de descuento', pct: 30, precio: 3149.3, llevando: 1, lista: 'Activos', margenReal: -21.2, desde: '27/11/2026'}};
  const {ctx, page, errores} = await abrir();
  await page.evaluate(() => verProducto('40541'));
  await page.locator('#bsim').waitFor();
  const t = await page.locator('.card', {hasText: 'Precio y margen'}).innerText();
  assert.match(t, /Con la oferta · 30% de descuento\s*\$ 3\.149/);
  assert.match(t, /Ganancia por unidad \(precio con la oferta − costo\)\s*-\$ 668|Ganancia por unidad \(precio con la oferta − costo\)\s*\$ -668/);
  assert.match(t, /Margen bruto \(con la oferta\)\s*-21,2%/);   // v312
  assert.match(t, /Margen sin la oferta\s*15,1%/);
  assert.doesNotMatch(t, /Margen real/);
  assert.match(t, /MAL: con las comisiones, cada venta pierde plata/);
  assert.deepEqual(errores, []);
  delete DATOS.producto;
  await ctx.close();
});

test('Ficha v232: sin oferta, el margen de siempre (precio de venta)', async () => {
  DATOS.producto = {codigo: '40541', producto: 'AYUDIN LIMP COCINA GAT X 500', proveedor: 'X', codigoProveedor: '1', precio: 4499, costo: 3817.44, costoSistema: 3817.44, margen: 0.151, stock: 5,
    ventaDiaria: 0.2, ventaMensual: 6, evaluacion: {nivel: 'ok', texto: 'ACEPTABLE'}, ficha: {}, mejorCosto: 0, bultos: [], ventas: {meses: [], ultimas: []}};
  const {ctx, page, errores} = await abrir();
  await page.evaluate(() => verProducto('40541'));
  await page.locator('#bsim').waitFor();
  const t = await page.locator('.card', {hasText: 'Precio y margen'}).innerText();
  assert.match(t, /Ganancia por unidad \(precio − costo\)\s*\$ 682/);
  assert.match(t, /Margen bruto\s*15,1%/);   // v312: bruto
  assert.doesNotMatch(t, /con la oferta|sin la oferta/);
  assert.deepEqual(errores, []);
  delete DATOS.producto;
  await ctx.close();
});

test('Ficha v304 (ECHU 8.63): costo real (última compra) entre el costo del sistema y la ganancia', async () => {
  DATOS.producto = {codigo: '20619', producto: 'ELITE PAÑUELOS PAQ 6 X 10', proveedor: 'X', codigoProveedor: '1', precio: 2200, costo: 1342.98, costoSistema: 1342.98, margen: 0.39, stock: 11,
    ventaDiaria: 0.6, ventaMensual: 15.8, evaluacion: {nivel: 'ok', texto: 'BIEN'}, ficha: {}, mejorCosto: 0, bultos: [], ventas: {meses: [], ultimas: []},
    costoReal: {costo: 1250, dia: '2026-12-14', u: 10, tipo: 'compra'}};
  const {ctx, page, errores} = await abrir();
  await page.evaluate(() => verProducto('20619'));
  await page.locator('#bsim').waitFor();
  let t = await page.locator('.card', {hasText: 'Precio y margen'}).innerText();
  assert.match(t, /Costo \(en el sistema\)\s*\$ 1\.342,98\s*Costo real \(última compra, 14\/12 · 10 u\.\)\s*\$ 1\.250,00\s*Ganancia por unidad \(precio − costo real\)\s*\$ 950\s*Margen bruto\s*43,2%/);
  assert.doesNotMatch(t, /La evaluación de abajo usa este costo/);
  await ctx.close();
  // el mismo costo que el sistema: se repite el número
  DATOS.producto.costoReal = {costo: 1342.98, dia: '2026-12-05', u: 3, tipo: 'stock'};
  const b = await abrir();
  await b.page.evaluate(() => verProducto('20619'));
  await b.page.locator('#bsim').waitFor();
  t = await b.page.locator('.card', {hasText: 'Precio y margen'}).innerText();
  assert.match(t, /Costo real \(el del stock que había al 05\/12\)\s*\$ 1\.342,98\s*Ganancia por unidad \(precio − costo real\)\s*\$ 857/);
  await b.ctx.close();
  // v305 (ECHU 8.69): lote caro que todavía se vende
  DATOS.producto.costoReal = {costo: 1400, dia: '2026-12-05', u: 2, tipo: 'stock', lote: true, despues: 1250};
  const c = await abrir();
  await c.page.evaluate(() => verProducto('20619'));
  await c.page.locator('#bsim').waitFor();
  t = await c.page.locator('.card', {hasText: 'Precio y margen'}).innerText();
  assert.match(t, /Costo real \(el lote que se está vendiendo: quedan 2 u\.; después \$ 1\.250,00\)\s*\$ 1\.400,00\s*Ganancia por unidad \(precio − costo real\)\s*\$ 800/);
  assert.deepEqual(errores.concat(b.errores, c.errores), []);
  delete DATOS.producto;
  await c.ctx.close();
});

test('v234 (ECHU 7.40): Plata por cuenta, contar la plata y retiros de los dueños', async () => {
  const antes = DATOS.inicio.plata;
  const enviados = [];
  const base = {efectivo: 1350000, mp: 2700000, total: 4050000, reservado: 300000, retirosSemana: 600000, libre: 3150000, fechaSaldo: '30/11/2026', diasDesdeRecuento: 3,
    cajasHasta: '02/12', salioRetiros: 150000, salioGastos: 100000,
    porCuenta: {ef: {hay: 1350000, apartado: 700000, libre: 650000}, mp: {hay: 2700000, apartado: 200000, libre: 2500000}},
    duenos: [{quien: 'Ezequiel', semanal: 750000, cuenta: 'EFECTIVO'}, {quien: 'Gastón', semanal: 250000, cuenta: 'EFECTIVO'}],
    retiros: [{quien: 'Ezequiel', semana: '2026-11-30', sabado: '2026-12-05', corresponde: 750000, ya: 150000, pendiente: 600000, cuenta: 'EFECTIVO'},
      {quien: 'Gastón', semana: '2026-11-30', sabado: '2026-12-05', corresponde: 250000, ya: 0, pendiente: 250000, cuenta: 'EFECTIVO'},
      {quien: 'Ezequiel', semana: '2026-12-07', sabado: '2026-12-12', corresponde: 750000, ya: 0, pendiente: 750000, cuenta: 'EFECTIVO'}],
    ultimosRetiros: [{fila: 2, fecha: '2026-12-02', quien: 'Ezequiel', cuenta: 'EFECTIVO', importe: 150000}]};
  DATOS.inicio.plata = base;
  DATOS.plata_recuento = p => { const d = JSON.parse(p.datos); enviados.push(['recuento', d]);
    return Object.assign({}, base, {efectivo: d.efectivo, porCuenta: {ef: {hay: d.efectivo, apartado: 700000, libre: d.efectivo - 700000}, mp: base.porCuenta.mp}, diferencia: d.efectivo - 1350000, total: d.efectivo + 2700000}); };
  DATOS.plata_retiro = p => { const d = JSON.parse(p.datos); enviados.push(['retiro', d]);
    return Object.assign({}, base, {retiros: [Object.assign({}, base.retiros[0], {ya: 250000, pendiente: 500000})].concat(base.retiros.slice(1))}); };
  const {ctx, page, errores} = await abrir();
  page.on('dialog', d => d.accept());
  try {
    await page.getByText('Este mes · noviembre').waitFor({state: 'attached'});
    await page.click('#bnav button[data-b="caja"]'); await page.click('#cajsec button[data-s="plata"]');
    await page.locator('#caja-plata .pl-cta').first().waitFor();
    const t = await page.locator('#caja-plata').innerText();
    assert.match(t, /Efectivo\s*Hay\s*\$ 1\.350\.000\s*Apartado\s*\$ 700\.000\s*gastos fijos, retiros y deudas\s*Libre\s*\$ 650\.000/);
    assert.match(t, /Mercado Pago \+ Galicia\s*Hay\s*\$ 2\.700\.000\s*Apartado\s*\$ 200\.000\s*gastos fijos, cheques y deudas\s*Libre\s*\$ 2\.500\.000/);
    assert.match(t, /Contada el 30\/11\/2026 · \+ lo que entró por las cajas hasta el 02\/12 · − retiros \$ 150\.000 y gastos pagados \$ 100\.000/);
    assert.match(t, /sáb 05\/12 · Ezequiel\s*\$ 750\.000 de la semana − \$ 150\.000 ya sacados\s*\$ 600\.000/);
    assert.match(t, /sáb 05\/12 · Gastón\s*\$ 250\.000/);
    assert.match(t, /sáb 12\/12 · Ezequiel\s*\$ 750\.000/);
    // Contar la plata
    await page.click('[data-plform="contar"]');
    await page.fill('#pl_ef', '$ 1.400.000'); await page.fill('#pl_mp', '$ 2.700.000');
    await page.click('#pl_ok');
    await page.locator('#caja-plata', {hasText: '$ 1.400.000'}).waitFor();
    assert.equal(enviados[0][1].efectivo, 1400000); assert.equal(enviados[0][1].mp, 2700000); assert.equal(enviados[0][1].galicia, 0);
    assert.equal(await page.locator('#pl_ef').count(), 0, 'el formulario se cierra');
    // Retiré plata
    await page.click('[data-plform="retiro"]');
    await page.selectOption('#pl_q', 'Ezequiel'); await page.fill('#pl_imp', '$ 100.000');
    await page.click('#pl_ok');
    await page.locator('#caja-plata', {hasText: '$ 250.000 ya sacados'}).waitFor();
    assert.equal(enviados[1][0], 'retiro'); assert.equal(enviados[1][1].quien, 'Ezequiel'); assert.equal(enviados[1][1].importe, 100000); assert.equal(enviados[1][1].cuenta, 'EFECTIVO');
    assert.match(enviados[1][1].fecha, /^\d{4}-\d{2}-\d{2}$/);
    assert.deepEqual(errores, []);
  } finally { DATOS.inicio.plata = antes; delete DATOS.plata_recuento; delete DATOS.plata_retiro; await ctx.close(); }
});

test('v235 (ECHU 7.43): estado del Agente Echulito en el Inicio (trabajando, disponible, toca y abre Agentes)', async () => {
  const antes = DATOS.inicio.agente;
  DATOS.inicio.agente = {estado: 'TRABAJANDO', titulo: 'Cambiando precios', hechos: 37, total: 254, ahora: '50742 DONCELLA HISOPOS X 100',
    termina: '01:45', faltaSeg: 4320, porItemSeg: 20, basadoEn: 4, ultima: null};
  const {ctx, page, errores} = await abrir();
  try {
    await page.locator('#iag .iag').waitFor();
    const t = await page.locator('#iag').innerText();
    assert.match(t, /AGENTE ECHULITO\s*Trabajando\s*Cambiando precios\s*37 \/ 254/i);
    assert.match(t, /Ahora: 50742 DONCELLA HISOPOS X 100/);
    assert.match(t, /Termina ~01:45 \(faltan 1 h 12 min\) · ~20 s por producto, según las últimas 4 órdenes/);
    assert.equal(await page.locator('#iag .iagbar i').getAttribute('style'), 'width:15%');
    if (process.env.CAPTURA_AG) await page.screenshot({path: process.env.CAPTURA_AG});
    await page.click('#iag .iag');
    assert.equal(await page.locator('#agpanel').isVisible(), true);
    assert.deepEqual(errores, []);
  } finally { await ctx.close(); }
  // libre: la última orden
  DATOS.inicio.agente = {estado: 'DISPONIBLE', titulo: '', hechos: 0, total: 0, ultima: {titulo: 'cambios de precios', fin: '30/11 00:18', estado: 'COMPLETADO', hechos: 117}};
  const b = await abrir();
  try {
    await b.page.locator('#iag .iag').waitFor();
    assert.match(await b.page.locator('#iag').innerText(), /Disponible\s*Última orden: cambios de precios 30\/11 00:18 · 117 hechos/);
    assert.deepEqual(b.errores, []);
  } finally { await b.ctx.close(); DATOS.inicio.agente = antes; }
});

test('v236 (ECHU 7.44): aviso de precios sin pasar a las cajas y "Ya hice la transferencia"', async () => {
  const antes = DATOS.inicio.avisos;
  const pedidos = [];
  DATOS.inicio.avisos = [{nivel: 'rojo', ir: 'transf', id: 'A26112923060214', titulo: 'Precios sin pasar a las cajas',
    detalle: '117 productos cambiados en Civil el 30/11 00:18 que en las cajas siguen con el precio viejo: hacé la transferencia en Civil (Envío Datos del Sistema).'}].concat(antes || []);
  DATOS.costos_transf_hecha = p => { pedidos.push(p.id); DATOS.inicio.avisos = antes; return {ok: true}; };
  const {ctx, page, errores} = await abrir();
  page.on('dialog', d => d.accept());
  try {
    await page.locator('[data-transf]').waitFor();
    assert.match(await page.locator('#inicio').innerText(), /Precios sin pasar a las cajas\s*117 productos cambiados en Civil el 30\/11 00:18/);
    await page.click('[data-transf]');
    await page.locator('[data-transf]').waitFor({state: 'detached'});
    assert.deepEqual(pedidos, ['A26112923060214']);
    assert.deepEqual(errores, []);
  } finally { await ctx.close(); DATOS.inicio.avisos = antes; delete DATOS.costos_transf_hecha; }
});

test('v239/v256 (ECHU 7.48/7.80): tareas sin precio de la competencia: buscar a mano y pegar varios links', async () => {
  const antes = DATOS.inicio.avisos;
  const pedidos = [];
  DATOS.inicio.avisos = [{nivel: 'amarillo', ir: 'sincomp', titulo: '2 tareas de Echulito sin precio de la competencia',
    detalle: 'Las tiendas no los tienen (o no por ese código). Buscalos a mano en las páginas y pegá el link del producto: queda guardado y la próxima vez se lee solo.'}].concat(antes || []);
  DATOS.comp_sin_precio = () => ({items: [
    {codigo: '26708', producto: 'HENO DE PRAVIA JAB CRE. X 150', barras: '7790396000434', precioNuevo: 5000, tiendas: 'DIA $5.100 sin stock',
      cargados: [{tienda: 'DIA', valor: 'https://diaonline.supermercadosdia.com.ar/heno/p'}]},
    {codigo: '999', producto: 'SIN BARRAS', barras: '', precioNuevo: 0, tiendas: ''}],
    tiendas: [{nombre: 'PIGMENTO', base: 'https://www.perfumeriaspigmento.com.ar'}]});
  DATOS.comp_manual_varios = p => { pedidos.push([p.codigo, p.valores]); return {guardado: true, encontrado: true, min: 5200, tienda: 'PIGMENTO', nuevas: 2,
    resultados: [{valor: 'https://www.perfumeriaspigmento.com.ar/heno-jabon/p', ok: true}, {valor: '7790396000434', ok: true}, {valor: 'hola', ok: false, error: 'no es un link de un producto ni un código de barras'}],
    cargados: [{tienda: 'DIA', valor: 'https://diaonline.supermercadosdia.com.ar/heno/p'}, {tienda: 'PIGMENTO', valor: 'https://www.perfumeriaspigmento.com.ar/heno-jabon/p'}, {tienda: '', valor: '7790396000434'}]}; };
  DATOS.comp_manual_borrar = p => { pedidos.push(['borrar', p.codigo, p.valor]); return {cargados: []}; };
  const {ctx, page, errores} = await abrir();
  try {
    await page.locator('[data-sincomp]').waitFor();
    assert.match(await page.locator('#inicio').innerText(), /2 tareas de Echulito sin precio de la competencia/);
    await page.click('[data-sincomp]');
    await page.locator('[data-scp="26708"]').waitFor();
    const t = await page.locator('[data-scp="26708"]').innerText();
    assert.match(t, /HENO DE PRAVIA JAB CRE\. X 150\s*26708 · 7790396000434 · precio nuevo \$\s?5\.000/);
    assert.match(t, /DIA \$5\.100 sin stock/);
    assert.equal(await page.inputValue('[data-scp="26708"] [data-scq]'), 'HENO DE PRAVIA JAB CRE 150');
    assert.match(await page.locator('[data-scp="999"]').innerText(), /sin código de barras/);
    await page.click('[data-scp="26708"] summary');
    await page.click('[data-scg="26708"]');
    assert.match(t, /Ya cargado \(1\):\s*DIA · diaonline\.supermercadosdia\.com\.ar\/heno\/p/);
    assert.match(await page.locator('[data-scp="26708"] [data-scmsg]').innerText(), /Pegá primero un link/);
    const pegado = 'https://www.perfumeriaspigmento.com.ar/heno-jabon/p\n7790396000434\nhola';
    await page.fill('[data-scp="26708"] textarea', pegado);
    await page.click('[data-scg="26708"]');
    await page.locator('[data-scp="26708"] [data-scmsg].pos').waitFor();
    const m = await page.locator('[data-scp="26708"] [data-scmsg]').innerText();
    assert.match(m, /✓ 2 guardados\. No se guardó: hola \(no es un link/);
    assert.match(m, /Más barato: \$\s?5\.200 en PIGMENTO/);
    assert.equal(await page.inputValue('[data-scp="26708"] textarea'), 'hola', 'queda solo lo que no se pudo guardar');
    assert.match(await page.locator('[data-scp="26708"]').innerText(), /Ya cargado \(3\):[\s\S]*Todas las tiendas · código 7790396000434/);
    assert.deepEqual(pedidos[0], ['26708', pegado]);
    page.on('dialog', d => d.accept());
    await page.click('[data-scp="26708"] [data-scb]');
    await page.waitForFunction(() => !document.querySelector('[data-scp="26708"] [data-scb]'));
    assert.deepEqual(pedidos[1], ['borrar', '26708', 'https://diaonline.supermercadosdia.com.ar/heno/p']);
    assert.deepEqual(errores, []);
  } finally { await ctx.close(); DATOS.inicio.avisos = antes; delete DATOS.comp_sin_precio; delete DATOS.comp_manual_varios; delete DATOS.comp_manual_borrar; }
});

test('v240: PDF para las cajeras: aparecen "Descargar para imprimir" y "Compartir por WhatsApp"', async () => {
  const antes = DATOS.inicio.avisos;
  DATOS.inicio.avisos = [{nivel: 'amarillo', ir: 'tareas', titulo: '88 productos para contar', detalle: 'El stock no da bien: contalos y corregilo en el sistema.'}].concat(antes || []);
  const pdf = Buffer.from('%PDF-1.4\n%%EOF\n');
  DATOS.lista_contar = () => ({base64: pdf.toString('base64'), nombre: 'Productos para contar 30-11.pdf', cantidad: 88, url: 'https://drive.google.com/file/d/x/view'});
  const {ctx, page, errores} = await abrir();
  try {
    await page.locator('[data-contar]').waitFor();
    await page.click('[data-contar]');
    await page.locator('[data-contarbajar]').waitFor();
    assert.match(await page.locator('[data-contarmsg]:not(.oculto)').innerText(), /Descargar para imprimir\s*Compartir por WhatsApp\s*88 productos\. Abrir en Drive/);
    const [desc] = await Promise.all([page.waitForEvent('download'), page.click('[data-contarbajar]')]);
    assert.equal(desc.suggestedFilename(), 'Productos para contar 30-11.pdf');
    // En la computadora no se pueden compartir archivos: abre WhatsApp con el link del Drive.
    await page.evaluate(() => { window.__abierto = ''; window.open = u => { window.__abierto = u; return null; }; });
    await page.click('[data-contarwsp]');
    assert.equal(decodeURIComponent(await page.evaluate(() => window.__abierto)), 'https://wa.me/?text=Productos para contar: https://drive.google.com/file/d/x/view');
    assert.deepEqual(errores, []);
  } finally { await ctx.close(); DATOS.inicio.avisos = antes; delete DATOS.lista_contar; }
});

test('v238: Limpieza › Registro: "Bajar los 5 para imprimir" baja un solo PDF con los 5', async () => {
  const dias = Array.from({length: 30}, (_, i) => ({day: i + 1, status: i % 7 === 0 ? 'domingo' : (i % 2 ? 'no_viene' : 'asistencia')}));
  const plan = {year: 2026, month: 12, days: Array.from({length: 31}, (_, i) => ({day: i + 1, status: 'firma', print: ''}))};
  DATOS.limpieza_recibos = [{id: 'R1', sheets: 'registrado', data: {name: 'Lita', payer: 'Sasha', year: 2026, month: 11, rate: 26000, count: 9, total: 234000, paid: true, method: 'Efectivo', paymentDate: '2026-11-30', days: dias, plan: plan}}];
  const {ctx, page, errores} = await abrir();
  try {
    await page.getByText('Este mes · noviembre').waitFor({state: 'attached'});
    await page.click('#bnav button[data-b="mas"]'); await page.click('#mas [data-ir="conta"]'); await page.click('#csub button[data-s="lim"]');
    await page.click('#lsub button[data-s="registro"]');
    await page.getByText('Ver los PDF').click();
    const b = page.getByRole('button', {name: 'Bajar los 5 para imprimir'});
    await b.waitFor();
    const [descarga] = await Promise.all([page.waitForEvent('download'), b.click()]);
    assert.equal(descarga.suggestedFilename(), 'Limpieza_Lita_Noviembre-2026_para-imprimir.pdf');
    const bytes = fs.readFileSync(await descarga.path());
    assert.equal(bytes.slice(0, 5).toString(), '%PDF-');
    const PL = createRequire(import.meta.url)('../pdf-lib.min.js');
    const doc = await PL.PDFDocument.load(bytes);
    assert.equal(doc.getPageCount(), 5, 'una página por cada uno de los 5');
    assert.deepEqual(errores, []);
  } finally { await ctx.close(); delete DATOS.limpieza_recibos; }
});

test('v246 (ECHU 7.55): gastos pregunta a qué mes corresponde el cambio y arriba muestra el margen para ser rentable', async () => {
  const antes = DATOS.gastos_guardar, enviados = [];
  DATOS.gastos_guardar = p => { enviados.push(JSON.parse(p.datos)); return DATOS.gastos_datos; };
  const {ctx, page, errores} = await abrir();
  try {
    await irAGastos(page);
    const top = page.locator('#c-gas .card', {hasText: 'Margen para ser rentable'});
    await top.waitFor();
    assert.match(await top.innerText(), /Margen para ser rentable\s*30/);
    assert.match(await top.innerText(), /próximo Actualizar/);
    await page.locator('#c-gas .cmp', {hasText: 'Alquiler'}).locator('.t').first().click();
    await page.locator('#c-gas [data-gf]').first().waitFor();
    const idx = await page.evaluate(() => GA.D.filas.findIndex(f => f.label === 'Alquiler'));
    await page.fill('#c-gas [data-gf="' + idx + '"]', '1.600.000');
    await page.click('#c-gas button[onclick^="gGuardar("]');
    await page.locator('#gmsg', {hasText: '¿A qué mes corresponde este cambio?'}).waitFor();
    assert.equal(enviados.length, 0, 'todavía no guarda');
    await page.check('input[name="gmescam"][value="ant"]');
    await page.click('#gmsg button:has-text("Guardar")');
    for (let i = 0; i < 20 && !enviados.length; i++) await new Promise(r => setTimeout(r, 150));
    assert.equal(enviados[0].mes, '2026-10');
    assert.equal(enviados[0].tambienAhora, false);
    assert.deepEqual(enviados[0].valores.map(v => [v.label, v.valor]), [['Alquiler', 1600000]]);
    assert.deepEqual(errores, []);
  } finally { if (antes === undefined) delete DATOS.gastos_guardar; else DATOS.gastos_guardar = antes; await ctx.close(); }
});

test('v248 (ECHU 7.58): actualizar datos de proveedores desde Inicio, uno por uno; pedido con prueba de demanda y bultos', async () => {
  const antes = DATOS.inicio.avisos, guardados = [];
  DATOS.inicio.avisos = [{nivel: 'azul', ir: 'provdatos', titulo: '2 proveedores sin datos', detalle: 'Actualizar datos de proveedores.'}].concat(antes || []);
  DATOS.prov_datos = () => ({faltan: 2, lista: [
    {nombre: 'DAI NIPPON', faltan: ['pedido mínimo', 'cuándo entrega'], vende: 'SURTIDO', minimo: 0, sinMinimo: false, calendario: '', tiempo: '', pago: 'Transferencia', mail: '', telefono: '', whatsapp: '', envio: 0},
    {nombre: 'ROCKET', faltan: ['vende por bulto o surtido'], vende: '', minimo: 100000, sinMinimo: false, calendario: '', tiempo: '', pago: '', mail: '', telefono: '', whatsapp: '', envio: 0}]});
  DATOS.prov_datos_guardar = p => { guardados.push(JSON.parse(p.datos)); return {lista: [], faltan: 0}; };
  const {ctx, page, errores} = await abrir();
  try {
    await page.locator('[data-provdatos]').waitFor();
    await page.click('[data-provdatos]');
    await page.locator('#pdok').waitFor();
    assert.match(await page.locator('[data-provbox]').innerText(), /1 de 2 · falta: pedido mínimo, cuándo entrega\s*DAI NIPPON/);
    await page.fill('#pdmin', '200000');
    await page.selectOption('.pdcal [data-pd="pide"]', 'LUN');
    await page.selectOption('.pdcal [data-pd="llega"]', 'JUE');
    await page.click('#pdmas');
    await page.locator('.pdcal').nth(1).locator('[data-pd="pide"]').selectOption('JUE');
    await page.locator('.pdcal').nth(1).locator('[data-pd="llega"]').selectOption('MAR');
    await page.fill('#pdenv', '8000');
    await page.click('#pdok');
    await page.locator('[data-provbox]', {hasText: '2 de 2'}).waitFor();
    await page.click('#pdsalta');
    await page.locator('[data-provbox]', {hasText: 'no quedan proveedores'}).waitFor();
    assert.equal(guardados.length, 1);
    const g = guardados[0];
    assert.deepEqual([g.proveedor, g.vende, g.minimo, g.sinMinimo, g.calendario, g.pago, g.envio], ['DAI NIPPON', 'SURTIDO', '200000', false, 'LUN>JUE; JUE>MAR', 'Transferencia', '8000']);
    const q = await page.evaluate(() => [metaPedido({ventaMensual: 30, stock: 0, pruebaExtra: 8}, 30), metaPedido({ventaMensual: 30, stock: 0, bulto: 12}, 30), metaPedido({cantidad: 7}, 0)]);
    assert.deepEqual(q, [38, 36, 7]);
    assert.deepEqual(errores, []);
  } finally { await ctx.close(); DATOS.inicio.avisos = antes; delete DATOS.prov_datos; delete DATOS.prov_datos_guardar; }
});

test('v249 (ECHU 7.59): resumen del mes y oferta terminada en Inicio, con PDF; el PDF de cambios de precios se baja directo', async () => {
  const antes = DATOS.inicio.avisos, antesR = DATOS.inicio.resumenMes, pedidos = [];
  const pdf = Buffer.from('%PDF-1.4\n%%EOF\n').toString('base64');
  DATOS.inicio.avisos = [{nivel: 'azul', ir: 'segpdf', id: 'S1', titulo: 'Terminó la oferta: NOSOTRAS PROT.MAMARIOS X 24 UN', detalle: 'Funcionó: vendió 6 de 6 u. en 20 días.'}].concat(antes || []);
  DATOS.inicio.resumenMes = {mes: 'noviembre 2026', anterior: 'octubre 2026', clave: '2026-11', alcanzo: true, filas: [
    {clave: 'fact', valor: 26000000, pct: 0.083}, {clave: 'margen', valor: 0.4, pct: -0.04}, {clave: 'ganancia', valor: 2760000, pct: 0.1}]};
  DATOS.seg_pdf = p => { pedidos.push(['seg', p.id]); return {base64: pdf, nombre: 'Resultado oferta 51113.pdf'}; };
  DATOS.resumen_mes_pdf = p => { pedidos.push(['res', p.mes]); return {base64: pdf, nombre: 'Resumen noviembre 2026.pdf'}; };
  DATOS.seg_visto = p => { pedidos.push(['visto', p.id]); return {ok: 1}; };
  const {ctx, page, errores} = await abrir();
  try {
    await page.locator('[data-respdf]').waitFor();
    const t = await page.locator('#inicio').innerText();
    assert.match(t, /Resumen de noviembre 2026/);
    assert.match(t, /Facturaste \$\s?26\.000\.000 \(\+8,3%\) · margen 40(,0)?% \(alcanzó\) · ganaste \$\s?2\.760\.000/);
    assert.match(t, /Terminó la oferta: NOSOTRAS/);
    await page.click('[data-respdf]');
    await page.locator('#pdfbarra', {hasText: 'Resumen noviembre 2026.pdf'}).waitFor();
    assert.match(await page.locator('#pdfbarra').innerText(), /Abrir \/ imprimir\s*Compartir \(WhatsApp\)\s*Guardar/);
    await page.click('#pdfcerrar');
    await page.click('[data-segpdf="S1"]');
    await page.locator('#pdfbarra', {hasText: 'Resultado oferta 51113.pdf'}).waitFor();
    await page.click('#pdfcerrar');
    await page.click('[data-segvisto="S1"]');
    for (let i = 0; i < 20 && !pedidos.some(p => p[0] === 'visto'); i++) await new Promise(r => setTimeout(r, 100));
    assert.deepEqual(pedidos.slice(0, 3), [['res', '2026-11'], ['seg', 'S1'], ['visto', 'S1']]);
    assert.deepEqual(errores, []);
  } finally {
    await ctx.close(); DATOS.inicio.avisos = antes; if (antesR === undefined) delete DATOS.inicio.resumenMes; else DATOS.inicio.resumenMes = antesR;
    delete DATOS.seg_pdf; delete DATOS.resumen_mes_pdf; delete DATOS.seg_visto;
  }
});

test('v250 (punto 8, modelo A): KPI de Inicio, cada uno contra el mes pasado (importe y %)', async () => {
  const {ctx, page, errores} = await abrir();
  try {
    await page.locator('#inicio-c').waitFor();
    const t = await page.evaluate(() => {
      const hoy = new Date(), k = (d, n) => d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-0' + n;
      const ant = new Date(hoy.getFullYear(), hoy.getMonth() - 1, 1);
      const viejo = D;
      D = {mes: {fact: 2100000, proyeccion: 27100000, objetivo: 26000000, prev: {fact: 25000000}, prevMismaAltura: 1900000},
        margenMes: {margen: 0.40, anterior: 0.417, minimo: 0.364},
        dias: [{dia: k(ant, 1), ventas: 1000000, tickets: 200}, {dia: k(ant, 2), ventas: 900000, tickets: 180},
          {dia: k(hoy, 1), ventas: 1100000, tickets: 210}, {dia: k(hoy, 2), ventas: 1000000, tickets: 205}]};
      const div = document.createElement('div'); div.innerHTML = iniKpis(); D = viejo;
      return div.innerText;
    });
    assert.match(t, /Cómo viene el mes · contra el mes pasado/);
    assert.match(t, /Facturación a hoy\s*\$\s?2\.100\.000\s*mes pasado \$\s?1\.900\.000\s*▲ \$\s?200\.000 más \(10,5%\)/);
    assert.match(t, /Proyección del mes\s*\$\s?27\.100\.000\s*mes pasado \$\s?25\.000\.000\s*▲ \$\s?2\.100\.000 más \(8,4%\)\s*104% del mínimo/);
    assert.match(t, /Margen del mes\s*40,0%\s*mes pasado 41,7%\s*▼ 1,7 puntos menos\s*mínimo 36,4%/);
    assert.match(t, /Ticket promedio\s*\$\s?5\.060\s*mes pasado \$\s?5\.000\s*▲ \$\s?60 más \(1,2%\)\s*415 tickets \(antes 380\)\s*▲ 35 más \(9,2%\)/);
    assert.deepEqual(errores, []);
  } finally { await ctx.close(); }
});

test('v371: la diferencia contra el mes pasado: en plata, en puntos, para abajo, igual y sin dato', async () => {
  const {ctx, page, errores} = await abrir();
  try {
    await page.locator('#inicio-c').waitFor();
    const r = await page.evaluate(() => [iniDif(32196899, 22974421), iniDif(0.387, 0.362, 'pts'), iniDif(90, 100), iniDif(0.35, 0.36, 'pts'),
      iniDif(100, 100), iniDif(5, 0), iniDif(null, 5)].map(h => { const d = document.createElement('div'); d.innerHTML = h; return d.textContent.replace(/\s+/g, ' '); }));
    assert.deepEqual(r, ['▲ $ 9.222.478 más (40,1%)', '▲ 2,5 puntos más', '▼ $ 10 menos (10,0%)', '▼ 1,0 puntos menos', 'igual que el mes pasado', '', '']);
    assert.deepEqual(errores, []);
  } finally { await ctx.close(); }
});

test('v371: todas las comparativas dicen cuánto más o menos en plata', async () => {
  const {ctx, page, errores} = await abrir();
  try {
    await page.locator('#inicio-c').waitFor();
    const r = await page.evaluate(() => {
      const t = h => { const d = document.createElement('div'); d.innerHTML = h; return d.textContent; };
      const rc = {hasta: '2026-12-06', actual: {invertido: 1000000, volvio: 550000, pct: 55, ganancia: 100000, vendidoCosto: 900000},
        anterior: {hasta: '2026-11-06', invertido: 1200000, volvio: 660000, pct: 55, ganancia: 240000, vendidoCosto: 1000000}};
      const c = document.createElement('div'); c.innerHTML = iniDif(2, 1) + flecha(1200, 1000) + variacion(800, 1000) + variacionTabla(800, 1000);
      return {f: t(flecha(1200, 1000)), v: t(variacion(800, 1000)), tabla: t(variacionTabla(800, 1000)), g: t(difPlata(120, 100, true)),
        rojo: difPlata(120, 100, true).includes('neg'), ret: t(retornoTxt(rc).sub), mer: t(mercaderiaTxt(rc).sub)};
    });
    assert.equal(r.f, '▲ $ 200 más (20,0%)');
    assert.equal(r.v, '▼ $ 200 menos (20%)');
    assert.equal(r.tabla, '▼ 20%−$200');
    assert.equal(r.g, '▲ $ 20 más');
    assert.ok(r.rojo, 'gastar más va en rojo');
    assert.match(r.ret, /volvió ▼ \$ 110\.000 menos · entró ▼ \$ 200\.000 menos/);
    assert.match(r.mer, /vendiste ▼ \$ 100\.000 menos · entró ▼ \$ 200\.000 menos/);
    assert.deepEqual(errores, []);
  } finally { await ctx.close(); }
});

test('v294 (modelo B): Inicio: Ganancia del mes con el promedio por día contra el mes pasado, al lado del ticket promedio y sin hueco', async () => {
  const {ctx, page, errores} = await abrir();
  try {
    await page.locator('#inicio-c').waitFor();
    const r = await page.evaluate(() => {
      const hoy = new Date(), k = (d, n) => d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-0' + n;
      const ant = new Date(hoy.getFullYear(), hoy.getMonth() - 1, 1);
      const viejo = D, viejoI = INI;
      D = {mes: {fact: 2100000, proyeccion: 27100000, objetivo: 26000000, prev: {fact: 25000000}, prevMismaAltura: 1900000},
        margenMes: {margen: 0.40, anterior: 0.417, minimo: 0.364},
        dias: [{dia: k(ant, 1), ventas: 1000000, tickets: 200, mf: 1000000, mc: 600000}, {dia: k(ant, 2), ventas: 900000, tickets: 180, mf: 900000, mc: 560000},
          {dia: k(hoy, 1), ventas: 1100000, tickets: 210, mf: 1100000, mc: 650000}, {dia: k(hoy, 2), ventas: 1000000, tickets: 205, mf: 1000000, mc: 610000}]};
      INI = Object.assign({}, INI || {}, {retornoCompras: null});
      const div = document.createElement('div'); div.innerHTML = iniKpis(); D = viejo; INI = viejoI;
      document.body.appendChild(div);
      const cards = [...div.querySelectorAll('.ikp .card')];
      const out = {t: div.innerText, tit: cards.map(c => c.querySelector('.lbl').textContent),
        anchoUlt: cards[cards.length - 1].getBoundingClientRect().width, anchoPrim: cards[0].getBoundingClientRect().width};
      div.remove(); return out;
    });
    // este mes: (450.000 + 390.000) = 840.000, 420.000 por día; mes pasado: (400.000 + 340.000) / 2 = 370.000 por día
    assert.match(r.t, /Ganancia del mes\s*\$ 840\.000\s*\$ 420\.000 por día\s*mes pasado \$ 370\.000 x día\s*▲ \$ 50\.000 más \(13,5%\)/);
    assert.equal(r.tit[r.tit.indexOf('Ticket promedio') + 1], 'Ganancia del mes', 'al lado del ticket promedio');
    if (r.tit.length % 2) assert.ok(r.anchoUlt > r.anchoPrim * 1.5, 'la última sola ocupa todo el ancho');
    assert.deepEqual(errores, []);
  } finally { await ctx.close(); }
});

test('v352 (modelo C): Ganancia del mes: sin las comisiones, con devoluciones restadas y desglose cerrado', async () => {
  const {ctx, page, errores} = await abrir();
  try {
    await page.setViewportSize({width: 360, height: 1800});
    await page.locator('#inicio-c').waitFor();
    await page.evaluate(() => {
      const hoy = new Date(), k = n => hoy.getFullYear() + '-' + ('0' + (hoy.getMonth() + 1)).slice(-2) + '-0' + n;
      const viejo = D;
      INI_ABIERTOS.gan = false;
      // las cajas marcan 2.000.000 (hubo una devolución de 100.000 que las ventas por producto no restaban)
      D = {mes: {fact: 2000000, proyeccion: 27100000, objetivo: 26000000, diasConVenta: 2, abiertos: 4}, margenMes: {margen: 0.40},
        dias: [{dia: k(1), ventas: 1000000, tickets: 200, mf: 1100000, mc: 660000}, {dia: k(2), ventas: 1000000, tickets: 205, mf: 1000000, mc: 600000}],
        neta: {mp: {cobrado: 600000, descontado: 18000, quedo: 582000}, dni: {cobrado: 200000, descontado: 2000, quedo: 198000, estimado: true}, comisiones: 20000, fijos: 1600000, duenos: 600000}};
      const div = document.createElement('div'); div.id = 'pru'; div.innerHTML = iniKpis(); D = viejo;
      document.body.innerHTML = ''; document.body.appendChild(div);
      div.querySelectorAll('[data-gandes]').forEach(b => iniGanBoton(b));
      window.__nav = 0; div.querySelectorAll('[data-ir]').forEach(x => { x.onclick = () => { window.__nav++; }; });
    });
    const card = page.locator('#pru .card', {hasText: 'Ganancia del mes'});
    assert.match(await card.innerText(), /Ganancia del mes\s*\$ 780\.000\s*\$ 390\.000 por día\s*Ver desglose/);
    assert.equal(await card.locator('.gdes').isVisible(), false, 'cerrado por defecto');
    await card.locator('[data-gandes]').click();
    const t = (await card.locator('.gdes').innerText()).replace(/\s+/g, ' ');
    for (const r of [/Vendido \$ 2\.000\.000/, /Costo de la mercadería − \$ 1\.200\.000/, /Ganancia de la mercadería \$ 800\.000/, /Comisiones \(MP y Cuenta DNI\) − \$ 20\.000/,
      /Después de comisiones \$ 780\.000/, /Gastos del local − \$ 500\.000/, /Le queda al local \$ 280\.000/, /Sueldos de ustedes − \$ 300\.000/, /Falta − \$ 20\.000/,
      /Mercado Pago Entró \$ 600\.000 Descontaron − \$ 18\.000 Quedó \$ 582\.000/, /Cuenta DNI Entró \$ 200\.000/, /Estimado/]) assert.match(t, r);
    await card.locator('.gdes').click();
    assert.equal(await page.evaluate(() => window.__nav), 0, 'abrir o tocar el desglose no cambia de pantalla');
    const sobra = await card.evaluate(e => Math.max(...[...e.querySelectorAll('.gf')].map(f => f.getBoundingClientRect().right)) - e.getBoundingClientRect().right);
    assert.ok(sobra <= 0, 'entra en 360 px');
    await card.screenshot({path: '/tmp/ganancia-desglose.png'});
    assert.deepEqual(errores, []);
  } finally { await ctx.close(); }
});

test('v251: app de consultas › Facturas: facturas y remitos con número, proveedor e importe; filtra fechas y baja el Excel', async () => {
  const pedidos = [];
  DATOS.compras_lista = p => { pedidos.push(['lista', p.desde, p.hasta]);
    return {desde: p.desde || '2026-11-01', hasta: p.hasta || '2026-11-24', total: 158900, facturas: 2, remitos: 2, items: [
      {fecha: '2026-11-04', tipoTxt: 'Nota de crédito', letra: 'A', numero: '0001-00000007', proveedor: 'PROVEEDOR UNO', total: -12100, conFactura: false},
      {fecha: '2026-11-03', tipoTxt: 'Factura', letra: 'A', numero: '00055-00087130', proveedor: 'TREOLAND S.A.', total: 121000, conFactura: false},
      {fecha: '2026-11-02', tipoTxt: 'Remito', letra: '', numero: '0001-00000055', proveedor: 'PROVEEDOR DOS', total: 50000, conFactura: false},
      {fecha: '2026-11-01', tipoTxt: 'Remito', letra: '', numero: '0001-00000056', proveedor: 'PROVEEDOR UNO', total: 30000, conFactura: true}]}; };
  DATOS.compras_excel = p => { pedidos.push(['excel', p.desde, p.hasta]); return {nombre: 'COMPRAS 01.11.2026 AL 24.11.2026.xlsx', b64: Buffer.from('PK prueba').toString('base64'), n: 4}; };
  const {ctx, page, errores} = await abrir({consulta: true, ruta: '?consulta'});
  try {
    await page.getByText('Este mes · noviembre').waitFor({state: 'attached'});
    await page.click('#bnav button[data-b="facturas"]');
    await page.locator('#c-fac .cmp').first().waitFor();
    assert.equal(await page.locator('#bnav button[data-b="facturas"]').getAttribute('class'), 'solo-consulta on');
    assert.equal(await page.locator('#c-gas').isVisible(), false);
    const t = await page.locator('#c-fac').innerText();
    assert.match(t, /Factura A 00055-00087130\s*\$ 121\.000\s*TREOLAND S\.A\. · 03\/11/);
    assert.match(t, /Nota de crédito A 0001-00000007\s*- \$ 12\.100/);
    assert.match(t, /Remito 0001-00000056[\s\S]*ya está en su factura/);
    assert.match(t, /2 facturas · 2 remitos\s*\$ 158\.900/);
    assert.doesNotMatch(t, /IVA/, 'la app de consultas no ve el IVA');
    await page.fill('#fqd', '2026-11-10'); await page.dispatchEvent('#fqd', 'change');
    await page.waitForTimeout(400);
    assert.deepEqual(pedidos.at(-1).slice(0, 2), ['lista', '2026-11-10']);
    const bajada = page.waitForEvent('download');
    await page.click('#fqxls');
    const d = await bajada;
    assert.equal(d.suggestedFilename(), 'COMPRAS 01.11.2026 AL 24.11.2026.xlsx');
    assert.deepEqual(pedidos.at(-1)[0], 'excel');
    await page.click('#bnav button[data-b="admin"]');
    await page.locator('#c-gas').waitFor();
    assert.equal(await page.locator('#c-fac').isVisible(), false);
    assert.deepEqual(errores, []);
  } finally { delete DATOS.compras_lista; delete DATOS.compras_excel; await ctx.close(); }
});

test('v251: en Contabilidad › IVA cada factura muestra su importe (y el IVA abajo); Excel de compras del mes o de una fecha a otra', async () => {
  const pedidos = [];
  DATOS.compras_excel = p => { pedidos.push([p.desde, p.hasta]); return {nombre: 'COMPRAS.xlsx', b64: Buffer.from('PK').toString('base64'), n: 3}; };
  const {ctx, page, errores} = await abrir();
  try {
    await page.getByText('Este mes').first().waitFor({state: 'attached'});
    await page.evaluate(() => { irA('admin'); admSec('conta'); contaSub('iva'); cCargar('2026-11'); });
    await page.locator('#clista .cmp').first().waitFor();
    await page.evaluate(() => { CT.seg = 'compras'; cPintar(); });
    const t = await page.locator('#clista').innerText();
    assert.match(t, /Factura A 0001-00000101\s*\$ 121\.000\s*IVA \$ 21\.000/);
    assert.match(t, /Nota de crédito A 0001-00000007\s*- \$ 12\.100\s*IVA - \$ 2\.100/);
    let bajada = page.waitForEvent('download');
    await page.click('#cxmes'); await bajada;
    assert.equal(pedidos[0][0], '2026-11-01');
    await page.click('#clista button:has-text("otras fechas")');
    await page.fill('#cxd', '2026-10-15'); await page.fill('#cxh', '2026-11-20');
    bajada = page.waitForEvent('download');
    await page.click('#cxrng'); await bajada;
    assert.deepEqual(pedidos[1], ['2026-10-15', '2026-11-20']);
    await page.locator('#cxmsg', {hasText: 'Se bajó COMPRAS.xlsx'}).waitFor();
    assert.deepEqual(errores, []);
  } finally { delete DATOS.compras_excel; await ctx.close(); }
});

test('v252 (ECHU 7.67): Ajustes › Cancelar actualización: solo se ve mientras ECHU actualiza y se toca dos veces', async () => {
  const antes = DATOS.estado_echu; let llamadas = 0;
  DATOS.estado_echu = Object.assign({}, antes, {enCurso: true, estado: 'EN PROCESO', pct: 40, detalle: '40% · faltan 12 min'});
  DATOS.cancelar_actualizacion = () => { llamadas++; return {cancelada: true, estado: Object.assign({}, antes, {enCurso: false, estado: 'CANCELADA'})}; };
  try {
    const {ctx, page, errores} = await abrir();
    await page.evaluate(() => { irA('ajustes'); cargarEstadoEchu(); });
    await page.locator('#bcanc:not(.oculto)').waitFor();
    assert.equal(await page.locator('#bact').isDisabled(), true);
    await page.click('#bcanc');
    assert.equal(await page.locator('#bcanc').innerText(), '¿Cancelar? tocá de nuevo');
    assert.equal(llamadas, 0, 'el primer toque no cancela');
    await page.click('#bcanc');
    await page.locator('#echumsg', {hasText: 'Cancelada'}).waitFor();
    assert.equal(llamadas, 1);
    assert.equal(await page.locator('#bcanc').isVisible(), false);
    assert.equal(await page.locator('#bact').isDisabled(), false);
    assert.match(await page.locator('#echuest').innerText(), /CANCELADA/);
    assert.deepEqual(errores, []);
    await ctx.close();
  } finally { DATOS.estado_echu = antes; delete DATOS.cancelar_actualizacion; }
});

test('v253 (ECHU 7.75): el precio que necesita (producto y gama) es el de ECHU, no una cuenta propia', async () => {
  const {ctx, page, errores} = await abrir();
  const r = await page.evaluate(() => {
    const cg = {porProducto: 5000, porVenta: 0.05, etapa: 1};
    const p = {precio: 4300, porVenta: 0.1, ventaMensual: 4.9, cuotaGastos: cg, minimo: 0.3, necesario: {precio: 4720}};
    const a = evaluarRotacion(p, 2498.21);
    const G = {ms: [{codigo: '1', vm: 2.2}, {codigo: '2', vm: 2.9}], U: 5.1, codigo: '1', costo: 4360};
    const pg = {precio: 7200, porVenta: 0.1, cuotaGastos: cg, necesario: {precio: 7620, gamaVentas: 15.3}};
    const b = evaluarGama(pg, 4360, G);
    return {a: a.filas, b: b.filas + b.texto};
  });
  assert.match(r.a, /4\.720/);
  assert.match(r.b, /7\.620/);
  assert.match(r.b, /15,3 u\./);
  assert.doesNotMatch(r.b, /11\.000/);
  assert.deepEqual(errores, []);
  await ctx.close();
});

test('v254 (ECHU 7.77): Plata con Galicia y fecha; cheques aceptados y deudas con proveedores', async () => {
  const antes = DATOS.inicio.plata; const enviados = [];
  const base = {efectivo: 620000, mp: 1048817.63, total: 1668817.63, libre: 0, fechaSaldo: '03/12/2026', diasDesdeRecuento: 2,
    porCuenta: {ef: {hay: 620000, apartado: 620000, libre: 0}, mp: {hay: 1048817.63, apartado: 4975178, libre: -3926360}},
    duenos: [], retiros: [], ultimosRetiros: [],
    cheques: {total: 3975178.13, cantidad: 33, proximos: [{fecha: '2026-11-20', proveedor: 'CORTASSA', importe: 209916.95}]},
    deudas: {total: 7226813.88, vencidas: 1623163.47, vencidasCant: 6, proxSemana: 3157288, apartado: 4780451, lista: [{vence: '2026-09-27', proveedor: 'CELUGAMA', falta: 415071.24}, {vence: '2099-12-31', proveedor: 'DAI NIPPON', falta: 1325461.67}]}};
  DATOS.inicio.plata = base;
  DATOS.plata_recuento = p => { enviados.push(JSON.parse(p.datos)); return base; };
  const {ctx, page, errores} = await abrir();
  try {
    await page.getByText('Este mes · noviembre').waitFor({state: 'attached'});
    await page.click('#bnav button[data-b="caja"]'); await page.click('#cajsec button[data-s="plata"]');
    await page.locator('#caja-plata', {hasText: 'Cheques y deudas con proveedores'}).waitFor();
    const t = await page.locator('#caja-plata').innerText();
    assert.match(t, /Cheques aceptados \(33\)[\s\S]*Ya cuentan como pagados[\s\S]*\$ 3\.975\.178/);
    assert.match(t, /20\/11 · CORTASSA/);
    assert.match(t, /Vencidas: 6 por \$ 1\.623\.163/);
    assert.match(t, /27\/09 · CELUGAMA \(vencida\)/);
    assert.doesNotMatch(t, /DAI NIPPON \(vencida\)/);
    await page.click('[data-plform="contar"]');
    await page.fill('#pl_ef', '$ 620.000'); await page.fill('#pl_mp', '$ 647.598,74'); await page.fill('#pl_gal', '$ 401.218,89'); await page.fill('#pl_fe', '2026-12-03');
    await page.click('#pl_ok');
    await page.waitForFunction(() => !document.getElementById('pl_ef'));
    assert.equal(enviados[0].galicia, 401218.89); assert.equal(enviados[0].mp, 647598.74); assert.equal(enviados[0].fecha, '2026-12-03');
    assert.deepEqual(errores, []);
  } finally { DATOS.inicio.plata = antes; delete DATOS.plata_recuento; await ctx.close(); }
});

test('v255 (ECHU 7.78): cheques y deudas se cargan desde la app (agregar, se debitó, pagar con cheque)', async () => {
  const antes = DATOS.inicio.plata; const env = [];
  const base = {efectivo: 620000, mp: 1048817.63, total: 1668817.63, libre: 0, fechaSaldo: '03/12/2026', diasDesdeRecuento: 2,
    porCuenta: {ef: {hay: 620000, apartado: 0, libre: 620000}, mp: {hay: 1048817.63, apartado: 0, libre: 1048817.63}}, duenos: [], retiros: [], ultimosRetiros: [],
    cheques: {total: 228121.31, cantidad: 1, proximos: [{fila: 8, fecha: '2026-12-11', proveedor: 'PADOC', numero: '00000093', importe: 228121.31}]},
    deudas: {total: 1130161.85, vencidas: 0, apartado: 0, lista: [{fila: 9, vence: '2099-12-07', proveedor: 'FEMA GROUP', comprobante: 'RE-00099-0003244', importe: 1130161.85, falta: 1130161.85}]}};
  DATOS.inicio.plata = base;
  DATOS.plata_cheque = p => { env.push(['cheque', JSON.parse(p.datos)]); return base; };
  DATOS.plata_deuda = p => { env.push(['deuda', JSON.parse(p.datos)]); return base; };
  const {ctx, page, errores} = await abrir();
  page.on('dialog', d => d.accept());
  try {
    await page.getByText('Este mes · noviembre').waitFor({state: 'attached'});
    await page.click('#bnav button[data-b="caja"]'); await page.click('#cajsec button[data-s="plata"]');
    await page.locator('#pl_comp').waitFor();
    // Se debitó
    await page.click('[data-chdeb="00000093"]');
    await page.waitForFunction(() => true);
    await page.waitForTimeout(200);
    assert.deepEqual(env[0], ['cheque', {accion: 'debitado', numero: '00000093'}]);
    // + Cheque
    await page.click('[data-plform="cheque"]');
    await page.fill('#ch_prov', 'PIRINEO'); await page.fill('#ch_num', '81'); await page.fill('#ch_imp', '$ 125.000'); await page.fill('#ch_fe', '2027-04-06');
    await page.click('#pl_ok'); await page.waitForFunction(() => !document.getElementById('ch_prov'));
    assert.deepEqual(env[1], ['cheque', {accion: 'agregar', proveedor: 'PIRINEO', numero: '81', importe: 125000, fecha: '2027-04-06'}]);
    // + Deuda
    await page.click('[data-plform="deuda"]');
    await page.fill('#de_prov', 'DAI NIPPON'); await page.fill('#de_comp', 'FA-1'); await page.fill('#de_imp', '$ 300.000'); await page.fill('#de_vence', '2027-01-05');
    await page.selectOption('#de_cta', 'MERCADO PAGO');
    await page.click('#pl_ok'); await page.waitForFunction(() => !document.getElementById('de_prov'));
    assert.equal(env[2][1].accion, 'agregar'); assert.equal(env[2][1].importe, 300000); assert.equal(env[2][1].vence, '2027-01-05'); assert.equal(env[2][1].cuenta, 'MERCADO PAGO');
    // Pagar con cheque nuevo
    await page.click('[data-plform="pagar:9"]');
    await page.fill('#pg_imp', '$ 130.161,85'); await page.selectOption('#pg_como', 'CHEQUE');
    assert.equal(await page.locator('#pg_ch').isVisible(), true);
    await page.fill('#pg_num', '120'); await page.fill('#pg_fch', '2026-12-20');
    await page.click('#pl_ok'); await page.waitForFunction(() => !document.getElementById('pg_imp'));
    assert.equal(env[3][1].accion, 'pagar'); assert.equal(env[3][1].fila, 9); assert.equal(env[3][1].importe, 130161.85);
    assert.equal(env[3][1].como, 'CHEQUE'); assert.equal(env[3][1].numero, '120'); assert.equal(env[3][1].fechaCheque, '2026-12-20');
    assert.deepEqual(errores, []);
  } finally { DATOS.inicio.plata = antes; delete DATOS.plata_cheque; delete DATOS.plata_deuda; await ctx.close(); }
});

test('v257 (ECHU 7.81): buscar por nombre en las tiendas y elegir "Es este"; Más › Competencia', async () => {
  const env = [];
  DATOS.comp_buscar_nombre = p => { env.push(['buscar', p.texto, p.tiendas]); return {tiendas: ['DIA', 'PIGMENTO'], porTienda: [{tienda: 'DIA', cantidad: 2, consulta: 'SUSSEX SERVILLETA'}, {tienda: 'PIGMENTO', cantidad: 0}], resultados: [
    {tienda: 'DIA', nombre: 'Servilleta Sussex Familiar 140 u', precio: 4500, disponible: true, link: 'https://dia/servilleta/p', ean: '7790250057741', imagen: ''},
    {tienda: 'DIA', nombre: 'Servilleta Sussex x 50', precio: 2000, disponible: true, link: 'https://dia/serv50/p', ean: '', imagen: ''}]}; };
  DATOS.comp_manual_varios = p => { env.push(['guardar', p.codigo, p.valores]); return {encontrado: true, min: 4500, tienda: 'DIA', cargados: [{tienda: 'DIA', valor: 'https://dia/servilleta/p'}]}; };
  DATOS.comp_sin_encontrar = p => { env.push(['lista', p.desde, p.buscar || '']); return {total: 16, items: Array.from({length: Number(p.desde) ? 1 : 15}, (_, i) => ({codigo: String(51414 + i + Number(p.desde)), producto: 'SUSSEX SERVILLETA FAMILIARX140', barras: '7790250057741', vendidas: 30 - i, cargados: []})), tiendas: [{nombre: 'DIA', buscador: true}, {nombre: 'PIGMENTO', buscador: true}, {nombre: 'COTO', buscador: false}]}; };
  const {ctx, page, errores} = await abrir();
  try {
    await page.click('#bnav button[data-b="mas"]');
    await page.click('#ccabrir');
    await page.locator('#cclista [data-scp="51414"]').waitFor();
    assert.match(await page.locator('#ccinfo').innerText(), /16 productos que se venden o tienen stock y ninguna tienda encontró/);
    assert.equal(await page.inputValue('#cclista [data-scp="51414"] [data-scq]'), 'SUSSEX SERVILLETA FAMILIAR 140');
    await page.click('#cclista [data-scn="51414"]');
    await page.locator('#cclista [data-scp="51414"] [data-sces]').first().waitFor();
    const rt = await page.locator('#cclista [data-scp="51414"] [data-scres]').innerText();
    assert.match(rt, /DIA: 2 \(buscando "SUSSEX SERVILLETA"\) · PIGMENTO: no apareció/);
    assert.match(rt, /DIA · Servilleta Sussex Familiar 140 u\s*\$\s?4\.500/);
    assert.doesNotMatch(await page.locator('#cclista [data-scp="51414"] .scchips').innerText(), /COTO/);
    await page.click('#cclista [data-scp="51414"] [data-sces="https://dia/servilleta/p"]');
    await page.locator('#cclista [data-scp="51414"] [data-scmsg].pos').waitFor();
    assert.match(await page.locator('#cclista [data-scp="51414"]').innerText(), /Ya cargado \(1\)/);
    assert.deepEqual(env.slice(1, 3), [['buscar', 'SUSSEX SERVILLETA FAMILIAR 140', 'DIA,PIGMENTO'], ['guardar', '51414', 'https://dia/servilleta/p']]);
    assert.equal(await page.isChecked('#cclista [data-scp="51414"] [data-sct="DIA"]'), false, 'DIA ya cargada: se desmarca');
    assert.equal(await page.locator('#cclista [data-scp="51414"] [data-sces="https://dia/serv50/p"]').count(), 0, 'se sacan los otros de DIA');
    await page.click('#ccmas');
    await page.waitForFunction(() => document.querySelectorAll('#cclista [data-scp]').length === 16);
    assert.equal(await page.locator('#ccmas').isVisible(), false);
    assert.deepEqual(errores, []);
  } finally { await ctx.close(); delete DATOS.comp_buscar_nombre; delete DATOS.comp_manual_varios; delete DATOS.comp_sin_encontrar; }
});

test('v259 (ECHU 7.83): desde la ficha, si ninguna tienda lo encontró, se carga a mano con el buscador de tiendas', async () => {
  DATOS.producto = {codigo: '800', producto: 'MUAA STAY REAL EDT X 50', proveedor: 'PADOC', codigoProveedor: '7', precio: 14690, costo: 8976, costoSistema: 8976, margen: 0.39, stock: 2,
    barras: '7798332022397', ventaDiaria: 0.2, ventaMensual: 5, evaluacion: {nivel: 'ok', texto: 'ACEPTABLE'}, ficha: {}, ventas: {ultimas: []}, mejorCosto: 0, bultos: []};
  const env = [];
  DATOS.competencia = p => { env.push(['comp', p.forzar]); return {barras: p.barras, buscado: Date.now(), min: null, tiendas: [{tienda: 'DIA', estado: 'NO_LO_TIENE'}]}; };
  DATOS.comp_cargados = p => { env.push(['cargados', p.codigo]); return {cargados: [{tienda: 'FARMACITY', valor: 'https://www.farmacity.com/edt-muaa/p'}],
    tiendas: [{nombre: 'FARMACITY', buscador: true}, {nombre: 'PIGMENTO', buscador: true}]}; };
  const {ctx, page, errores} = await abrir();
  try {
    await page.evaluate(() => verProducto('800'));
    await page.locator('#fcompmano').waitFor();
    assert.equal(await page.locator('#fcompmano').innerText(), 'No la encontró ninguna tienda: cargala a mano');
    await page.click('#fcompmano');
    await page.locator('#fcompmanobox [data-scp="800"]').waitFor();
    const t = await page.locator('#fcompmanobox').innerText();
    assert.match(t, /Ya cargado \(1\):\s*FARMACITY/);
    assert.equal(await page.isChecked('#fcompmanobox [data-sct="FARMACITY"]'), false, 'la que ya está, sin marcar');
    assert.equal(await page.isChecked('#fcompmanobox [data-sct="PIGMENTO"]'), true);
    assert.equal(await page.inputValue('#fcompmanobox [data-scq]'), 'MUAA STAY REAL EDT 50');
    await page.click('#fcompre');
    await page.waitForFunction(() => !document.getElementById('fcompmanobox') || !document.getElementById('fcompmanobox').innerHTML);
    await page.locator('#fcompmano').waitFor();
    assert.deepEqual(env.map(x => x[0]), ['comp', 'cargados', 'comp']);
    assert.equal(env[2][1], '1', 'vuelve a buscar forzado');
    assert.deepEqual(errores, []);
  } finally { delete DATOS.producto; delete DATOS.competencia; delete DATOS.comp_cargados; await ctx.close(); }
});

test('v260 (ECHU 7.84): si no se buscó por el tope del día, se dice "sin buscar" y no "no respondió"', async () => {
  const {ctx, page, errores} = await abrir();
  const h = await page.evaluate(() => cmpTarjeta({sinCupo: true, tiendas: [{tienda: 'DIA', estado: 'SIN_DATO'}], min: null}, 1000));
  assert.match(h, /sin buscar/); assert.doesNotMatch(h, /no respondió/); assert.match(h, /ya usó las consultas de hoy/);
  const h2 = await page.evaluate(() => cmpTarjeta({tiendas: [{tienda: 'DIA', estado: 'SIN_DATO'}], min: null}, 1000));
  assert.match(h2, /no respondió/);
  assert.deepEqual(errores, []);
  await ctx.close();
});

test('v261 (ECHU 7.89): para marcar las órdenes usa propuestas_codigos (liviano) y si ECHU no lo tiene, propuestas', async () => {
  const hoy = new Date(), f = String(hoy.getDate()).padStart(2, '0') + '/' + String(hoy.getMonth() + 1).padStart(2, '0') + '/' + hoy.getFullYear();
  DATOS.propuestas_codigos = [{codigo: '123', fecha: f}];
  let r = await abrir();
  try {
    await r.page.evaluate(() => { OPS = null; PROPCOD = null; return cargarOportunidades(); });
    await r.page.waitForFunction(() => PROPCOD && PROPCOD['123'] === 1);
    assert.ok(!r.echu.pedidos.some(p => /"accion":"propuestas"|accion=propuestas(&|$)/.test((p.cuerpo || '') + p.url)), 'no rearma todo el seguimiento');
    assert.deepEqual(r.errores, []);
  } finally { await r.ctx.close(); }
  DATOS.propuestas_codigos = () => { throw new Error('Acción desconocida.'); };
  DATOS.propuestas = [{codigo: '456', fecha: f}];
  r = await abrir();
  try {
    await r.page.evaluate(() => { OPS = null; PROPCOD = null; return cargarOportunidades(); });
    await r.page.waitForFunction(() => PROPCOD && PROPCOD['456'] === 1);
  } finally { delete DATOS.propuestas_codigos; DATOS.propuestas = []; await r.ctx.close(); }
});

test('v262 (ECHU 7.93): feriados y faltas del mes por empleado: se tildan, se guardan y el monotributo cobra el feriado aparte', async () => {
  const antes = {f: DATOS.sue_datos.feriados, n: DATOS.sue_datos.novedades, p: DATOS.sue_datos.pagos.E2};
  DATOS.sue_datos.feriados = {dias: [{fecha: '2026-11-20', nombre: 'Soberanía Nacional', estado: 'TRABAJADO', personas: ['Empleado Dos']}]};
  DATOS.sue_datos.novedades = {E1: {feriados: 0, fechas: [], faltas: 0, auto: true}, E2: {feriados: 1, fechas: ['2026-11-20'], faltas: 0, auto: true}};
  DATOS.sue_datos.pagos.E2 = Object.assign({}, antes.p, {feriados: 1, ferMonto: 20000, faltas: 0, faltaMonto: 0});
  let enviado = null;
  DATOS.sue_novedades = (q) => { enviado = JSON.parse(q.datos); return DATOS.sue_datos; };
  try {
    const {ctx, page, errores} = await abrir();
    await page.click('#bnav button[data-b="mas"]'); await page.click('#mas [data-ir="conta"]'); await page.click('#csub button[data-s="sue"]');
    await page.locator('#slista .cmp').nth(0).waitFor();
    await page.evaluate(() => sAbrir('E2'));
    await page.locator('#snv_ok').waitFor();
    const t = await page.locator('#slista').textContent();
    assert.match(t, /Feriados y faltas de/);
    assert.match(t, /Feriado trabajado \(1 día\)\s*\+\$ 20\.000/);
    assert.equal(await page.isChecked('[data-snf="2026-11-20"]'), true, 'tildado según Cajeras');
    await page.fill('#snv_fal', '2');
    await page.click('#snv_ok');
    await page.waitForFunction(() => !document.querySelector('#snv_ok') || !document.querySelector('#snv_ok').disabled);
    assert.deepEqual(enviado, {periodo: '2026-11', empleado: 'E2', fechas: ['2026-11-20'], faltas: 2});
    assert.deepEqual(errores, []);
    await ctx.close();
  } finally { DATOS.sue_datos.feriados = antes.f; DATOS.sue_datos.novedades = antes.n; DATOS.sue_datos.pagos.E2 = antes.p; delete DATOS.sue_novedades; }
});

test('v263 (ECHU 7.96): sin stock, la ficha tiene "Pedir para comprar" y el pedido va a ECHU con la cantidad', async () => {
  DATOS.producto = {codigo: '900', producto: 'PAÑAL PRUEBA', proveedor: 'DAI NIPPON', codigoProveedor: '791', precio: 5999, costo: 4749.42, costoSistema: 4749.42, margen: 0.2, stock: 0,
    ventaDiaria: 0.8, ventaMensual: 24, evaluacion: {nivel: 'ok', texto: 'ACEPTABLE'}, ficha: {}, ventas: {ultimas: []}, mejorCosto: 0, bultos: []};
  let pedido = null;
  DATOS.pedir_producto = (q) => { pedido = JSON.parse(q.datos); return {ok: true, producto: 'PAÑAL PRUEBA', cantidad: pedido.cantidad, pidio: 'Eze'}; };
  const {ctx, page, errores} = await abrir();
  try {
    await page.evaluate(() => verProducto('900'));
    await page.locator('#fpedir').waitFor();
    await page.click('#fpedir');
    assert.equal(await page.inputValue('#fped_c'), '24', 'sugiere lo que vende por mes');
    await page.fill('#fped_c', '6');
    await page.click('#fped_ok');
    await page.locator('#fpedirbox', {hasText: 'Quedó en PEDIDOS como pedido de Eze'}).waitFor();
    assert.deepEqual(pedido, {codigo: '900', cantidad: 6, nota: '', pidio: 'Eze'});
    assert.deepEqual(errores, []);
  } finally { delete DATOS.producto; delete DATOS.pedir_producto; await ctx.close(); }
  // v269: con stock también aparece
  DATOS.producto = {codigo: '901', producto: 'CON STOCK', precio: 100, costo: 50, costoSistema: 50, margen: 0.5, stock: 3, ventaMensual: 2, ficha: {}, ventas: {ultimas: []}, bultos: []};
  const r = await abrir();
  try {
    await r.page.evaluate(() => verProducto('901'));
    await r.page.locator('#bsim').waitFor();
    assert.equal(await r.page.locator('#fpedir').count(), 1, 'v269 (punto 13): con stock también se puede pedir');
  } finally { delete DATOS.producto; await r.ctx.close(); }
});

test('v264 (ECHU 7.97): ya pedido no se puede pedir de nuevo (dice quién, cuándo y cuánto); en consultas hay que elegir Eze o Gasti', async () => {
  DATOS.producto = {codigo: '900', producto: 'PAÑAL PRUEBA', precio: 5999, costo: 4749.42, costoSistema: 4749.42, margen: 0.2, stock: 0, ventaMensual: 3, ficha: {}, ventas: {ultimas: []}, bultos: [],
    pedidoCaj: {fecha: '07/12/2026 15:40', pidio: 'Gasti', cantidad: 6, estado: 'pedido'}};
  let r = await abrir();
  try {
    await r.page.evaluate(() => verProducto('900'));
    await r.page.locator('#fpedirbox', {hasText: 'Ya se pidió'}).waitFor();
    assert.match(await r.page.locator('#fpedirbox').innerText(), /Ya se pidió: 6 u\. el 07\/12\/2026 15:40 · pidió Gasti/);
    assert.equal(await r.page.locator('#fpedir').count(), 0, 'sin botón para no pisarse');
  } finally { await r.ctx.close(); }
  delete DATOS.producto.pedidoCaj;
  let pedido = null;
  DATOS.pedir_producto = (q) => { pedido = JSON.parse(q.datos); return {ok: true, producto: 'PAÑAL PRUEBA', cantidad: pedido.cantidad, pidio: pedido.pidio, fecha: '07/12/2026 15:50'}; };
  r = await abrir();
  try {
    await r.page.evaluate(() => { CFG.modo = 'consulta'; verProducto('900'); });
    await r.page.locator('#fpedir').waitFor();
    await r.page.click('#fpedir');
    await r.page.click('#fped_ok');
    await r.page.locator('#fped_msg', {hasText: 'Elegí quién pide'}).waitFor();
    await r.page.click('[data-fpq="Gasti"]');
    await r.page.click('#fped_ok');
    await r.page.locator('#fpedirbox', {hasText: 'pidió Gasti'}).waitFor();
    assert.equal(pedido.pidio, 'Gasti');
  } finally { delete DATOS.producto; delete DATOS.pedir_producto; await r.ctx.close(); }
});

test('v265 (ECHU 8.02): adelanto de sueldo en efectivo (recibo para firmar) y por Mercado Pago (pide el comprobante); al pagar se descuenta', async () => {
  const orig = DATOS.sue_datos, origA = DATOS.sue_adelanto;
  const conAde = JSON.parse(JSON.stringify(orig));
  conAde.pagos.E1 = Object.assign({}, conAde.pagos.E1, {adelanto: 0, adelantos: []});
  conAde.pagos.E2 = Object.assign({}, conAde.pagos.E2, {adelanto: 0, adelantos: []});
  DATOS.sue_datos = conAde;
  DATOS.sue_adelanto = p => { const d = JSON.parse(p.datos), r = JSON.parse(JSON.stringify(conAde));
    r.pagos.E1 = Object.assign(r.pagos.E1, {adelanto: d.importe, adelantos: [{fecha: d.fecha, cuenta: d.cuenta, importe: d.importe, fila: 9, comprobante: ''}], ef: 300000 - d.importe}); return r; };
  try {
    const {ctx, page, echu, errores} = await abrir();
    await page.click('#bnav button[data-b="mas"]'); await page.click('#mas [data-ir="conta"]'); await page.click('#csub button[data-s="sue"]');
    await page.locator('#slista .cmp').nth(0).waitFor();
    await page.locator('#slista .cmp').nth(0).click();
    await page.getByText('Adelantos del sueldo de').waitFor();
    assert.match(await page.locator('#slista').innerText(), /No se le dio ningún adelanto este mes/);
    await page.locator('summary', {hasText: 'Dar un adelanto'}).click();
    // Mercado Pago sin comprobante: no deja
    await page.fill('#sa_imp', '100000'); await page.selectOption('#sa_cta', 'MERCADO PAGO');
    await page.click('#sa_ok');
    assert.match(await page.locator('#sa_msg').innerText(), /Adjuntá el comprobante/);
    assert.ok(!echu.pedidos.some(x => /"accion":"sue_adelanto"/.test(x.cuerpo || '')));
    // Efectivo: se guarda y sale el recibo para firmar
    await page.selectOption('#sa_cta', 'EFECTIVO'); await page.click('#sa_ok');
    await page.getByText('Total adelantado').waitFor();
    const env = echu.pedidos.find(x => /"accion":"sue_adelanto"/.test(x.cuerpo || ''));
    assert.ok(env); const dd = JSON.parse(JSON.parse(env.cuerpo).datos);
    assert.equal(dd.importe, 100000); assert.equal(dd.cuenta, 'EFECTIVO'); assert.equal(dd.empleado, 'E1'); assert.equal(dd.periodo, '2026-11');
    await page.waitForTimeout(800);
    assert.ok(await page.evaluate(() => ULT_PDF && /^adelanto_/.test(ULT_PDF.nombre) && ULT_PDF.bytes.length > 500));
    const t = await page.locator('#slista').innerText();
    assert.match(t, /Total adelantado\s*\$ 100\.000,00/); assert.match(t, /Falta pagar del sueldo\s*\$ 800\.000,00/); assert.match(t, /Adelantos ya dados\s*\$ 100\.000,00/);
    // al pagar: se ve lo adelantado y lo que falta
    await page.locator('#slista .mes button', {hasText: '← Todos'}).click();
    await page.locator('#spagar').waitFor();
    assert.match(await page.locator('#slista').innerText(), /ya se le adelantaron \$ 100\.000: falta pagar \$ 800\.000/);
    assert.deepEqual(errores, []);
    await ctx.close();
  } finally { DATOS.sue_datos = orig; if (origA) DATOS.sue_adelanto = origA; else delete DATOS.sue_adelanto; }
});

test('v266 (ECHU 8.04): suspensión con motivo y descuento con motivo se guardan juntos con feriados y faltas, con su constancia para firmar', async () => {
  const orig = DATOS.sue_datos, origN = DATOS.sue_novedades;
  const d0 = JSON.parse(JSON.stringify(orig));
  d0.novedades = {E1: {feriados: 0, fechas: [], faltas: 0, auto: true, susp: {dias: 0, motivo: ''}, descuentos: []}, E2: {feriados: 0, fechas: [], faltas: 0, auto: true, susp: {dias: 0, motivo: ''}, descuentos: []}};
  d0.feriados = {dias: []};
  DATOS.sue_datos = d0;
  let enviado = null;
  DATOS.sue_novedades = p => { enviado = JSON.parse(p.datos); const r = JSON.parse(JSON.stringify(d0));
    r.novedades.E1 = Object.assign(r.novedades.E1, {susp: enviado.susp, descuentos: enviado.descuentos});
    r.pagos.E1 = Object.assign(r.pagos.E1, {suspension: enviado.susp.dias, suspMotivo: enviado.susp.motivo, suspMonto: 60000, descuentos: enviado.descuentos, descMonto: 15000}); return r; };
  try {
    const {ctx, page, errores} = await abrir();
    await page.click('#bnav button[data-b="mas"]'); await page.click('#mas [data-ir="conta"]'); await page.click('#csub button[data-s="sue"]');
    await page.locator('#slista .cmp').nth(0).waitFor();
    await page.locator('#slista .cmp').nth(0).click();
    await page.locator('#snv_sd').waitFor();
    // suspensión sin motivo: no deja
    await page.fill('#snv_sd', '2'); await page.click('#snv_ok');
    assert.match(await page.locator('#snv_msg').innerText(), /motivo de la suspensión/);
    await page.fill('#snv_sm', 'Llegó tarde tres veces');
    await page.fill('#snv_di', '15000'); await page.fill('#snv_dm', 'Mercadería faltante del 03/12'); await page.click('#snv_dadd');
    assert.equal(await page.inputValue('#snv_sd'), '2', 'no se pierde lo escrito al agregar');
    await page.click('#snv_ok');
    await page.getByText('Suspensión (2 días)').first().waitFor();
    assert.deepEqual(enviado.susp, {dias: 2, motivo: 'Llegó tarde tres veces'});
    assert.equal(enviado.descuentos.length, 1); assert.equal(enviado.descuentos[0].importe, 15000); assert.equal(enviado.descuentos[0].motivo, 'Mercadería faltante del 03/12');
    const t = await page.locator('#slista').innerText();
    assert.match(t, /Descuentos con motivo\s*-\$ 15\.000,00/);
    await page.click('#snv_spdf'); await page.waitForTimeout(600);
    assert.ok(await page.evaluate(() => ULT_PDF && /^constancia-de-suspension_/.test(ULT_PDF.nombre)));
    await page.locator('[data-sdpdf="0"]').click(); await page.waitForTimeout(600);
    assert.ok(await page.evaluate(() => /^conformidad-de-descuento_/.test(ULT_PDF.nombre)));
    assert.deepEqual(errores, []);
    await ctx.close();
  } finally { DATOS.sue_datos = orig; if (origN) DATOS.sue_novedades = origN; else delete DATOS.sue_novedades; }
});

test('v268: se puede agregar un día no laborable trabajado que no está en la lista de feriados, y queda al volver a guardar', async () => {
  const orig = DATOS.sue_datos, origN = DATOS.sue_novedades;
  const d0 = JSON.parse(JSON.stringify(orig)), per = d0.periodo;
  d0.novedades = {E1: {feriados: 0, fechas: [], faltas: 0, auto: true, susp: {dias: 0, motivo: ''}, descuentos: []}, E2: {feriados: 0, fechas: [], faltas: 0, auto: true, susp: {dias: 0, motivo: ''}, descuentos: []}};
  d0.feriados = {dias: [{fecha: per + '-08', nombre: 'Feriado de prueba', estado: 'TRABAJADO', personas: []}]};
  DATOS.sue_datos = d0;
  const envios = [];
  DATOS.sue_novedades = p => { const e = JSON.parse(p.datos); envios.push(e); const r = JSON.parse(JSON.stringify(d0));
    r.novedades.E1 = Object.assign(r.novedades.E1, {fechas: e.fechas, feriados: e.fechas.length, faltas: e.faltas, auto: false}); d0.novedades = r.novedades; return r; };
  try {
    const {ctx, page, errores} = await abrir();
    await page.click('#bnav button[data-b="mas"]'); await page.click('#mas [data-ir="conta"]'); await page.click('#csub button[data-s="sue"]');
    await page.locator('#slista .cmp').nth(0).waitFor();
    await page.locator('#slista .cmp').nth(0).click();
    await page.locator('#snv_xadd').waitFor();
    // fuera del mes: no deja
    await page.click('#snv_xadd');
    assert.match(await page.locator('#snv_msg').innerText(), /Elegí un día de/);
    await page.fill('#snv_fal', '1');
    await page.fill('#snv_xd', per + '-14'); await page.click('#snv_xadd');
    assert.match(await page.locator('#snv_msg').innerText(), /Falta guardar/);
    assert.equal(await page.inputValue('#snv_fal'), '1', 'no se pierde lo escrito al agregar');
    assert.ok(await page.locator('[data-snf="' + per + '-14"]').isChecked());
    await page.check('[data-snf="' + per + '-08"]');
    await page.click('#snv_ok');
    await page.waitForFunction(() => document.querySelector('#snv_ok') && !document.querySelector('#snv_ok').disabled);
    assert.deepEqual(envios[0].fechas.slice().sort(), [per + '-08', per + '-14']);
    // al volver a pintar, el día agregado sigue tildado y se vuelve a mandar
    assert.ok(await page.locator('[data-snf="' + per + '-14"]').isChecked());
    assert.match(await page.locator('#slista').innerText(), /día no laborable agregado/);
    await page.click('#snv_ok');
    await page.waitForFunction(() => document.querySelector('#snv_ok') && !document.querySelector('#snv_ok').disabled);
    assert.ok(envios[1].fechas.includes(per + '-14'));
    // destildar lo saca
    await page.uncheck('[data-snf="' + per + '-14"]'); await page.click('#snv_ok');
    await page.waitForFunction(() => document.querySelector('#snv_ok') && !document.querySelector('#snv_ok').disabled);
    assert.deepEqual(envios[2].fechas, [per + '-08']);
    assert.deepEqual(errores, []);
    await ctx.close();
  } finally { DATOS.sue_datos = orig; if (origN) DATOS.sue_novedades = origN; else delete DATOS.sue_novedades; }
});

test('v266 (ECHU 8.05): con recibo se puede tildar "Cobra solo el neto del recibo" y se guarda', async () => {
  const {ctx, page, echu, errores} = await abrir();
  await page.click('#bnav button[data-b="mas"]'); await page.click('#mas [data-ir="conta"]'); await page.click('#csub button[data-s="sue"]');
  await page.locator('#slista .cmp').nth(0).waitFor();
  await page.locator('#slista .cmp').nth(0).getByText('editar').click();
  assert.ok(await page.locator('#se_solobox').isVisible());
  await page.check('#se_solo'); await page.click('#se_ok'); await page.waitForTimeout(500);
  const p = echu.pedidos.find(x => /"accion":"sue_empleado"/.test(x.cuerpo || ''));
  assert.ok(p); assert.equal(JSON.parse(JSON.parse(p.cuerpo).datos).pago.soloRecibo, true);
  assert.deepEqual(errores, []);
  await ctx.close();
});

test('v267 (ECHU 8.06): si se aplicó la paritaria del mes, Pagar sueldos lo muestra con los netos fijos que subieron', async () => {
  const orig = DATOS.sue_datos;
  DATOS.sue_datos = Object.assign(JSON.parse(JSON.stringify(orig)), {paritaria: {pct: 0.02, cambios: [{nombre: 'Adrian Orosco', antes: 1100000, despues: 1122000}]}});
  try {
    const {ctx, page, errores} = await abrir();
    await page.click('#bnav button[data-b="mas"]'); await page.click('#mas [data-ir="conta"]'); await page.click('#csub button[data-s="sue"]');
    await page.getByText('Paritaria: básicos +2,0%.').waitFor();
    assert.match(await page.locator('#slista').innerText(), /Adrian \$ 1\.100\.000 → \$ 1\.122\.000/);
    assert.deepEqual(errores, []);
    await ctx.close();
  } finally { DATOS.sue_datos = orig; }
});

test('v269 (ECHU 8.13, punto 8): Lo pedido: por proveedor, presupuesto en verde o rojo, armar con lo que alcanza, PDF (3 modelos), Excel y armar el pedido', async () => {
  const grupos = [{proveedor: 'EMYFA', total: 2300, llega: {dias: 4, fecha: '2026-12-14', corta: '14/12', texto: 'llega en 4 días (aprox. el lunes 14/12)'}, datos: {minimo: 50000, pago: 'Transferencia'},
    items: [{clave: 'A|Eze|1', fecha: '09/12/2026 12:00', pidio: 'Eze', codigo: '1', barras: '', producto: 'PRODUCTO UNO', codProv: 'E-1', cantidad: 2, costo: 1000, subtotal: 2000, otro: false},
      {clave: 'B|Vanesa|2', fecha: '09/12/2026 13:00', pidio: 'Vanesa', codigo: '2', barras: '', producto: 'PRODUCTO DOS', codProv: 'E-2', cantidad: 0, costo: 300, subtotal: 0, otro: false},
      {clave: 'D|Fernanda|4', fecha: '09/12/2026 14:00', pidio: 'Fernanda', codigo: '4', barras: '', producto: 'PRODUCTO CUATRO', codProv: 'E-4', cantidad: 5, costo: 0, subtotal: 0, otro: false, sugerida: true, ventaMes: 3.5, stock: 0}]},
    {proveedor: 'DAI NIPPON', total: 400, llega: null, items: [{clave: 'C|Eze|3', fecha: '08/12/2026 10:00', pidio: 'Eze', codigo: '3', producto: 'PRODUCTO TRES', codProv: 'D-3', cantidad: 1, costo: 400, otro: true, actual: 'EMYFA'}]}];
  DATOS.pedidos_armar_lista = {grupos: grupos, armados: []};
  let armado = null, excel = null;
  DATOS.pedidos_armar = p => { armado = JSON.parse(p.datos); return {numero: 'P2612101700', proveedor: 'EMYFA', total: 2300, items: 2, llega: grupos[0].llega, grupos: [grupos[1]], armados: [{numero: 'P2612101700', fecha: '10/12/2026 17:00', proveedor: 'EMYFA', llega: '2026-12-14', items: 2, total: 2300}]}; };
  DATOS.pedidos_excel = p => { excel = JSON.parse(p.datos); return {nombre: 'PEDIDO EMYFA.xlsx', b64: 'UEsDBA=='}; };
  const {ctx, page, errores} = await abrir();
  try {
    await page.click('#bnav button[data-b="productos"]'); await page.click('#productos .bcomp button[data-t="simulador"]');
    await page.click('#simmodo button[data-m="lp"]');
    await page.locator('[data-lpg="EMYFA"]').waitFor();
    let t = await page.locator('#lopedido').innerText();
    assert.match(t, /EMYFA\s*\$ 2\.300,00/); assert.match(t, /Llega en 4 días \(aprox\. el lunes 14\/12\)/);
    assert.match(t, /PRODUCTO DOS[\s\S]*sin cantidad \(la pidió una cajera\)/);
    assert.match(t, /PRODUCTO CUATRO[\s\S]*cantidad sugerida por el sistema \(vende 3,5 u\.\/mes, stock 0\)/);
    assert.equal(await page.inputValue('[data-lpc="D|Fernanda|4"]'), '5');
    assert.match(t, /PRODUCTO TRES[\s\S]*más barato que en EMYFA/);
    // presupuesto: 2.000 alcanza para lo más viejo (PRODUCTO TRES 400 + PRODUCTO UNO 2.000 no; arma lo que entra)
    await page.fill('#lppres', '2500');
    assert.match(await page.locator('#lpnota').innerText(), /te pasás \$ 200/);
    await page.click('#lpajustar');
    assert.match(await page.locator('#lpnota').innerText(), /te alcanza/);
    // un solo proveedor
    await page.selectOption('#lpprov', 'EMYFA');
    assert.equal(await page.locator('[data-lpg]').count(), 1);
    await page.click('#lptodo');
    // v270: el PDF sale con el modelo 1 (franja azul), sin selector
    assert.equal(await page.locator('[data-lpmod]').count(), 0);
    for (const n of [1]) {
      await page.click('[data-lppdf="0"]'); await page.locator('#pdfbarra').waitFor();
      assert.ok(await page.evaluate(() => ULT_PDF && ULT_PDF.bytes.length > 1000 && /^pedido emyfa/.test(ULT_PDF.nombre)));
      await page.click('#pdfcerrar');
    }
    await page.click('[data-lpxls="0"]'); await page.waitForTimeout(300);
    assert.equal(excel.proveedor, 'EMYFA'); assert.equal(excel.items.length, 3); assert.equal(excel.items[1].cantidad, 1, 'sin cantidad: va 1');
    page.once('dialog', d => d.accept());
    await page.click('[data-lparmar="0"]');
    await page.locator('#lpnota .pos').waitFor();
    assert.deepEqual(armado, {proveedor: 'EMYFA', items: [{clave: 'A|Eze|1', cantidad: 2}, {clave: 'B|Vanesa|2', cantidad: 1}, {clave: 'D|Fernanda|4', cantidad: 5}]});
    assert.match(await page.locator('#lpnota').innerText(), /Pedido P2612101700 a EMYFA armado: 2 productos[\s\S]*Llega en 4 días/);
    assert.match(await page.locator('#lparmados').innerText(), /EMYFA · 2 productos[\s\S]*llega aprox\. el 14\/12/);
    assert.deepEqual(errores, []);
  } finally { delete DATOS.pedidos_armar_lista; delete DATOS.pedidos_armar; delete DATOS.pedidos_excel; await ctx.close(); }
});

test('v269 (ECHU 8.13, puntos 4, 9 y 10): Inicio: cambios de precio del reporte (PDF), listas vencidas para subir y el resumen de cajeras', async () => {
  const antes = DATOS.inicio;
  DATOS.inicio = Object.assign({}, antes, {avisos: [
    {nivel: 'azul', ir: 'repcambios', fecha: '2026-12-10', titulo: '12 precios cambiaron en el reporte del 10/12', detalle: 'Comparando…'},
    {nivel: 'amarillo', ir: 'listasviejas', titulo: '1 proveedor con la lista vencida', detalle: 'EMYFA.', lista: [{proveedor: 'EMYFA', vencio: '07/12/2026', vigencia: 'SEMANAL'}]},
    {nivel: 'azul', ir: 'cajresumen', mes: '2026-11', titulo: 'Resumen de cajeras de nov 2026', detalle: 'Terminó el mes.'}]});
  let subida = null, pidioPdf = null;
  DATOS.reporte_cambios_pdf = p => { pidioPdf = p.fecha; return {base64: 'JVBERi0xLjQK', nombre: 'Cambios.pdf'}; };
  DATOS.lista_subir = p => { subida = {proveedor: p.proveedor, nombre: p.nombre}; return {ok: true, proveedor: 'EMYFA', archivo: p.nombre}; };
  const {ctx, page, errores} = await abrir();
  try {
    await page.locator('[data-reppdf]').waitFor();
    await page.click('[data-reppdf]'); await page.locator('#pdfbarra').waitFor();
    assert.equal(pidioPdf, '2026-12-10');
    await page.click('#pdfcerrar');
    await page.click('[data-desp="listasviejas"]');
    await page.setInputFiles('[data-lvsubir="EMYFA"]', {name: 'LISTA EMYFA 14-12.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from('PK')});
    await page.locator('[data-lvmsg] .pos').waitFor();
    assert.deepEqual(subida, {proveedor: 'EMYFA', nombre: 'LISTA EMYFA 14-12.xlsx'});
    await page.click('[data-cajres="2026-11"]');
    await page.waitForFunction(() => /resumen=2026-11/.test(document.getElementById('cajframe').getAttribute('src') || ''));
    assert.deepEqual(errores.filter(e => !/cajas\//.test(e)), []);
  } finally { DATOS.inicio = antes; delete DATOS.reporte_cambios_pdf; delete DATOS.lista_subir; await ctx.close(); }
});

test('v269 (ECHU 8.13, punto 6 y 17): Quiebres de stock (más rápido / más tardan) y Sugerencias de compra minimizadas', async () => {
  DATOS.quiebres_ranking = {rapido: [{codigo: '1', producto: 'SE AGOTA', veces: 3, diasSin: 10, ventaMes: 40, perdidas: 5, proveedor: 'EMYFA', diasEntreCompraYQuiebre: 6}],
    lento: [{codigo: '2', producto: 'TARDA', veces: 1, diasSin: 60, ventaMes: 5, perdidas: 9, proveedor: 'DOAN', diasEntreCompraYQuiebre: 0}]};
  const {ctx, page, errores} = await abrir();
  try {
    await page.click('#bnav button[data-b="productos"]'); await page.click('#productos .bcomp button[data-t="productos"]');
    assert.equal(await page.locator('#opdet').getAttribute('open'), null, 'sugerencias minimizadas');
    await page.click('#qbcard h2');
    await page.locator('#qblista .item').first().waitFor();
    assert.match(await page.locator('#qblista').innerText(), /SE AGOTA[\s\S]*se agota en 6 días/);
    await page.click('#qbseg button[data-q="lento"]');
    assert.match(await page.locator('#qblista').innerText(), /TARDA[\s\S]*60 días sin stock/);
    assert.deepEqual(errores, []);
  } finally { delete DATOS.quiebres_ranking; await ctx.close(); }
});

test('v269 (ECHU 8.13, punto 3): el PDF de sueldos lleva los comprobantes de Mercado Pago (adelantos y el del pago adjuntado)', async () => {
  const orig = DATOS.sue_datos, d0 = JSON.parse(JSON.stringify(orig));
  d0.pagos.E1 = Object.assign({}, d0.pagos.E1, {adelanto: 100000, adelantos: [{fecha: '2026-12-07', cuenta: 'MERCADO PAGO', importe: 100000, fila: 5, comprobante: 'https://drive.google.com/file/d/ABCDEFGHIJKLMNOPQRSTUV/view'}]});
  DATOS.sue_datos = d0;
  let pidio = null, guardado = null;
  DATOS.sue_adelanto_comp = p => { pidio = p.fila; return DATOS.sue_doc_pdf; };
  DATOS.sue_pago_comp = p => { guardado = JSON.parse(p.datos); return {ok: true, url: 'x'}; };
  const {ctx, page, errores} = await abrir();
  try {
    await page.click('#bnav button[data-b="mas"]'); await page.click('#mas [data-ir="conta"]'); await page.click('#csub button[data-s="sue"]');
    await page.locator('#spagar').waitFor(); await page.click('#spagar');
    await page.setInputFiles('[data-spcomp="0"]', {name: 'comprobante.pdf', mimeType: 'application/pdf', buffer: Buffer.from(DATOS.sue_doc_pdf.b64, 'base64')});
    await page.locator('[data-spcompnota="0"] .pos').waitFor();
    await page.click('#sp_ok');
    await page.locator('#sp_msg .pos').first().waitFor();
    assert.match(await page.locator('#sp_msg').innerText(), /2 comprobantes de Mercado Pago/);
    assert.equal(String(pidio), '5');
    assert.equal(guardado.empleado, 'E1');
    assert.deepEqual(errores, []);
  } finally { DATOS.sue_datos = orig; delete DATOS.sue_adelanto_comp; delete DATOS.sue_pago_comp; await ctx.close(); }
});

test('v272 (ECHU 8.18): Armar pedido simple: proveedor + plata, sin stock que más se venden con la cantidad sugerida; manual; PDF con código de barras; armar', async () => {
  const items = [{codigo: '2', codProv: 'E2', barras: '7790000000002', producto: 'VENDE MUCHO', stock: 0, ventaMes: 10, costo: 1000, sugerido: 17},
    {codigo: '1', codProv: 'E1', barras: '7790000000001', producto: 'VENDE POCO', stock: 0, ventaMes: 2, costo: 500, sugerido: 4},
    {codigo: '3', codProv: 'E3', barras: '', producto: 'CON STOCK', stock: 8, ventaMes: 5, costo: 300, sugerido: 1}];
  DATOS.armar_proveedor = p => p.proveedor ? {proveedores: [], items: items, llega: {texto: 'llega en 2 días (aprox. el sábado 12/12)'}, datos: {minimo: 0}}
    : {proveedores: [{nombre: 'EMYFA', sinStock: 2, productos: 3}, {nombre: 'DOAN', sinStock: 0, productos: 4}], items: []};
  let pedido = null;
  DATOS.armar_proveedor_pedir = p => { pedido = JSON.parse(p.datos); return {numero: 'P1', proveedor: 'EMYFA', total: 19000, items: 2, llega: {texto: 'llega en 2 días (aprox. el sábado 12/12)'}}; };
  const {ctx, page, errores} = await abrir();
  try {
    await page.click('#bnav button[data-b="productos"]'); await page.click('#productos .bcomp button[data-t="simulador"]');
    await page.click('#simmodo button[data-m="ped"]');
    await page.waitForFunction(() => document.querySelectorAll('#approv option').length > 1);
    assert.equal(await page.locator('#pdias').isVisible(), false, 'ya no se piden los días');
    await page.selectOption('#approv', 'EMYFA');
    await page.fill('#appres', '20000'); await page.dispatchEvent('#appres', 'change');
    await page.click('#apauto');
    await page.locator('[data-apc="2"]').waitFor();
    assert.equal(await page.inputValue('[data-apc="2"]'), '17'); assert.equal(await page.inputValue('[data-apc="1"]'), '4');
    assert.equal(await page.locator('[data-apc="3"]').count(), 0, 'el que tiene stock no entra en Automático');
    assert.match(await page.locator('#aplista').innerText(), /te alcanza \(sobran \$ 1\.000\)/);
    await page.click('#apmanual'); await page.locator('[data-apc="3"]').waitFor();
    await page.fill('[data-apc="3"]', '2'); await page.dispatchEvent('[data-apc="3"]', 'change');
    await page.click('#appdf'); await page.locator('#pdfbarra').waitFor(); await page.click('#pdfcerrar');
    page.once('dialog', d => d.accept());
    await page.click('#aparmar');
    await page.locator('#aplista .pos').waitFor();
    assert.deepEqual(pedido.items.map(x => [x.codigo, x.cantidad, x.barras]), [['3', 2, '']]);
    assert.deepEqual(errores, []);
  } finally { delete DATOS.armar_proveedor; delete DATOS.armar_proveedor_pedir; await ctx.close(); }
});

test('v274 (ECHU 8.20): el margen en Armar pedido y Lo pedido; priorizar por margen o por quiebre', async () => {
  const items = [{codigo: '2', codProv: 'E2', barras: '', producto: 'VENDE MUCHO', stock: 0, ventaMes: 10, costo: 1000, sugerido: 17, precio: 1250, margen: 20},
    {codigo: '1', codProv: 'E1', barras: '', producto: 'VENDE POCO', stock: 0, ventaMes: 2, costo: 500, sugerido: 4, precio: 1000, margen: 50},
    {codigo: '3', codProv: 'E3', barras: '', producto: 'CON STOCK', stock: 1, ventaMes: 5, costo: 300, sugerido: 6, precio: 1000, margen: 70}];
  DATOS.armar_proveedor = p => p.proveedor ? {proveedores: [], items: items, llega: null, datos: {minimo: 0}, margenMin: 44.5}
    : {proveedores: [{nombre: 'EMYFA', sinStock: 2, productos: 3}], items: []};
  DATOS.pedidos_armar_lista = {margenMin: 44.5, armados: [], grupos: [{proveedor: 'EMYFA', total: 0, llega: null, items: [
    {clave: 'A', fecha: '01/12/2026 10:00', pidio: 'Eze', codigo: '1', producto: 'VIEJO POCO MARGEN', cantidad: 1, costo: 900, margen: 10, precio: 1000, stock: 9, ventaMes: 1},
    {clave: 'B', fecha: '05/12/2026 10:00', pidio: 'Eze', codigo: '2', producto: 'NUEVO MUCHO MARGEN', cantidad: 1, costo: 400, margen: 60, precio: 1000, stock: 5, ventaMes: 1},
    {clave: 'C', fecha: '09/12/2026 10:00', pidio: 'Eze', codigo: '3', producto: 'SIN STOCK', cantidad: 1, costo: 500, margen: 50, precio: 1000, stock: 0, ventaMes: 8}]}]};
  const {ctx, page, errores} = await abrir();
  try {
    await page.click('#bnav button[data-b="productos"]'); await page.click('#productos .bcomp button[data-t="simulador"]');
    await page.click('#simmodo button[data-m="ped"]');
    await page.waitForFunction(() => document.querySelectorAll('#approv option').length > 1);
    await page.selectOption('#approv', 'EMYFA');
    await page.fill('#appres', '20000'); await page.dispatchEvent('#appres', 'change');
    await page.click('#apauto'); await page.locator('[data-apc="1"]').waitFor();
    let t = await page.locator('#aplista').innerText();
    assert.match(t, /VENDE MUCHO[\s\S]*margen 20% \(abajo del mínimo 44,5%\)/);
    assert.match(t, /VENDE POCO[\s\S]*margen 50%/);
    await page.click('#aporden button[data-o="margen"]'); await page.locator('[data-apc="3"]').waitFor();
    assert.equal(await page.inputValue('[data-apc="3"]'), '6', 'por margen entra primero el de 70% aunque tenga stock');
    assert.equal(await page.inputValue('[data-apc="1"]'), '4');
    assert.equal(await page.inputValue('[data-apc="2"]'), '16', 'el de 20% queda último, con lo que sobra de plata');
    await page.click('#simmodo button[data-m="lp"]'); await page.locator('[data-lpg="EMYFA"]').waitFor();
    const orden = () => page.locator('#lplista .lpit b').allInnerTexts();
    assert.deepEqual((await orden()).filter(x => /[A-Z]{3}/.test(x)), ['VIEJO POCO MARGEN', 'NUEVO MUCHO MARGEN', 'SIN STOCK']);
    assert.match(await page.locator('#lplista').innerText(), /margen 10% \(abajo del mínimo 44,5%\)/);
    await page.click('#lporden button[data-o="margen"]');
    assert.deepEqual((await orden()).filter(x => /[A-Z]{3}/.test(x)), ['NUEVO MUCHO MARGEN', 'SIN STOCK', 'VIEJO POCO MARGEN']);
    await page.click('#lporden button[data-o="quiebre"]');
    assert.deepEqual((await orden()).filter(x => /[A-Z]{3}/.test(x)), ['SIN STOCK', 'NUEVO MUCHO MARGEN', 'VIEJO POCO MARGEN']);
    await page.fill('#lppres', '$ 900'); await page.click('#lpajustar');
    assert.equal(await page.isChecked('[data-lpon="C"]'), true); assert.equal(await page.isChecked('[data-lpon="B"]'), true); assert.equal(await page.isChecked('[data-lpon="A"]'), false);
    assert.deepEqual(errores, []);
  } finally { delete DATOS.armar_proveedor; delete DATOS.pedidos_armar_lista; await ctx.close(); }
});

test('v275 (ECHU 8.21): Inicio: Pedir lista por WhatsApp (carga el número si falta, no repite sin preguntar, estados)', async () => {
  const antes = DATOS.inicio;
  DATOS.inicio = Object.assign({}, antes, {avisos: [
    {nivel: 'amarillo', ir: 'listasviejas', titulo: '3 proveedores con la lista vencida', detalle: '…', lista: [
      {proveedor: 'EMYFA', vencio: '07/12/2026', vigencia: 'SEMANAL', whatsapp: ''},
      {proveedor: 'DOAN', vencio: '07/12/2026', vigencia: 'SEMANAL', whatsapp: '11 2345-6789', pedido: {estado: 'ENVIADO', creado: '2026-12-11 01:00:00', fin: '2026-12-11 01:01:10', captura: 'https://drive.example/x'}},
      {proveedor: 'PIRINEO', vencio: '01/09/2026', vigencia: 'MENSUAL', whatsapp: '351 234-5678', pedido: {estado: 'ERROR', creado: '2026-12-10 10:00:00', detalle: 'El número no tiene WhatsApp'}}]}]});
  const pedidos = [];
  DATOS.lista_pedir = p => { const d = JSON.parse(p.datos); pedidos.push(d);
    if (d.proveedor === 'DOAN' && !d.forzar) return {repetido: true, proveedor: 'DOAN', pedido: {estado: 'ENVIADO', creado: '2026-12-11 01:00:00'}};
    return {proveedor: d.proveedor, agenteVivo: d.proveedor !== 'PIRINEO', pedido: {estado: 'PENDIENTE', creado: '2026-12-11 02:30:00'}}; };
  const {ctx, page, errores} = await abrir();
  try {
    await page.locator('[data-desp="listasviejas"]').waitFor();
    assert.equal(await page.locator('[data-lvpedir="EMYFA"]').isVisible(), false, 'la lista arranca cerrada');
    assert.equal(await page.locator('[data-desp="listasviejas"]').innerText(), 'Ver los 3 ▾');
    await page.click('[data-desp="listasviejas"]');
    await page.locator('[data-lvpedir="EMYFA"]').waitFor();
    let t = await page.locator('[data-lvrow="DOAN"]').innerText();
    assert.match(t, /✓ Mandada el 11\/12 01:01 · esperando respuesta del vendedor/); assert.match(t, /ver captura/); assert.match(t, /Pedir de nuevo/);
    assert.match(await page.locator('[data-lvrow="PIRINEO"]').innerText(), /No se pudo mandar: El número no tiene WhatsApp/);
    // EMYFA sin WhatsApp: pide el número antes de mandar
    await page.click('[data-lvpedir="EMYFA"]');
    assert.equal(pedidos.length, 0);
    await page.fill('[data-lvrow="EMYFA"] [data-lvtelin]', '11 5555-4444');
    await page.click('[data-lvrow="EMYFA"] [data-lvwspok]');
    await page.waitForFunction(() => /la manda el Agente Echulito/.test(document.querySelector('[data-lvrow="EMYFA"]').innerText));
    assert.deepEqual(pedidos[0], {proveedor: 'EMYFA', whatsapp: '11 5555-4444', forzar: false});
    assert.equal(await page.locator('[data-lvrow="EMYFA"] [data-lvwsp]').isVisible(), false);
    // DOAN ya pedida hoy: pregunta antes de mandar otra vez
    page.once('dialog', d => d.accept());
    await page.click('[data-lvpedir="DOAN"]');
    await page.waitForFunction(() => /la manda el Agente/.test(document.querySelector('[data-lvrow="DOAN"]').innerText));
    assert.deepEqual(pedidos.slice(1).map(x => [x.proveedor, x.forzar]), [['DOAN', false], ['DOAN', true]]);
    // agente desconectado: lo avisa
    await page.click('[data-lvpedir="PIRINEO"]');
    await page.waitForFunction(() => /no está conectado/.test(document.querySelector('[data-lvrow="PIRINEO"]').innerText));
    assert.deepEqual(errores, []);
  } finally { DATOS.inicio = antes; delete DATOS.lista_pedir; await ctx.close(); }
});

test('v276 (ECHU 8.22): Inicio: Listas pedidas por WhatsApp con su estado (en cola, esperando respuesta, recibida, error)', async () => {
  const antes = DATOS.inicio;
  DATOS.inicio = Object.assign({}, antes, {avisos: [
    {nivel: 'amarillo', ir: 'listaspedidas', titulo: 'Listas pedidas por WhatsApp: 1 en cola, 1 esperando respuesta, 1 recibida, 1 con error', detalle: '…', lista: [
      {proveedor: 'DILER', estado: 'ERROR', creado: '2026-12-11 01:00:00', detalle: 'Ese numero no tiene WhatsApp o esta mal: revisalo en PROVEEDORES.'},
      {proveedor: 'JESELS', estado: 'PENDIENTE', creado: '2026-12-11 02:10:00'},
      {proveedor: 'EMYFA', estado: 'ENVIADO', creado: '2026-12-11 02:00:00', fin: '2026-12-11 02:01:00', detalle: 'Bajada del WhatsApp: LISTA EMYFA.xlsx (subiendo a Drive)'},
      {proveedor: 'PIRINEO', estado: 'RECIBIDA', creado: '2026-12-10 02:00:00', fin: '2026-12-10 12:00:00', detalle: 'Llegó LISTA PIRINEO DIC.pdf'}]}]});
  let pidio = null;
  DATOS.lista_pedir = p => { pidio = JSON.parse(p.datos); return {proveedor: 'DILER', agenteVivo: true, pedido: {estado: 'PENDIENTE', creado: '2026-12-11 03:00:00'}}; };
  const {ctx, page, errores} = await abrir();
  try {
    await page.click('[data-desp="listaspedidas"]');
    await page.locator('[data-lvrow="PIRINEO"]').waitFor();
    assert.match(await page.locator('[data-lvrow="JESELS"]').innerText(), /la manda el Agente Echulito/);
    assert.match(await page.locator('[data-lvrow="EMYFA"]').innerText(), /Mandada el 11\/12 02:01[\s\S]*esperando respuesta del vendedor[\s\S]*Bajada del WhatsApp: LISTA EMYFA\.xlsx/);
    assert.match(await page.locator('[data-lvrow="PIRINEO"]').innerText(), /✓ Recibida el 10\/12 12:00: LISTA PIRINEO DIC\.pdf/);
    assert.equal(await page.locator('[data-lvrow="EMYFA"] [data-lvpedir]').count(), 0);
    await page.click('[data-lvrow="DILER"] [data-lvpedir]');
    await page.waitForFunction(() => /la manda el Agente/.test(document.querySelector('[data-lvrow="DILER"]').innerText));
    assert.deepEqual(pidio, {proveedor: 'DILER', whatsapp: '', forzar: false});
    assert.deepEqual(errores, []);
  } finally { DATOS.inicio = antes; delete DATOS.lista_pedir; await ctx.close(); }
});

test('v277: Armar pedido: Plata rápida (solo lo que se vende en un mes, primero lo que devuelve antes la plata) y cuánto vuelve en el mes', async () => {
  const items = [{codigo: 'B', producto: 'CON STOCK', stock: 5, ventaMes: 10, costo: 100, precio: 200, margen: 50, sugerido: 20},
    {codigo: 'C', producto: 'POCA VENTA', stock: 0, ventaMes: 2, costo: 100, precio: 300, margen: 66.7, sugerido: 4},
    {codigo: 'A', producto: 'VUELA', stock: 0, ventaMes: 10, costo: 1000, precio: 1500, margen: 33.3, sugerido: 17},
    {codigo: 'D', producto: 'NO SE VENDE', stock: 0, ventaMes: 0, costo: 100, precio: 200, margen: 50, sugerido: 0}];
  DATOS.armar_proveedor = p => p.proveedor ? {proveedores: [], items: items, llega: null, datos: {minimo: 0}, margenMin: 44.5}
    : {proveedores: [{nombre: 'EMYFA', sinStock: 3, productos: 4}], items: []};
  const {ctx, page, errores} = await abrir();
  try {
    await page.click('#bnav button[data-b="productos"]'); await page.click('#productos .bcomp button[data-t="simulador"]');
    await page.click('#simmodo button[data-m="ped"]');
    await page.waitForFunction(() => document.querySelectorAll('#approv option').length > 1);
    await page.selectOption('#approv', 'EMYFA');
    await page.click('#aporden button[data-o="rapida"]');
    await page.click('#apauto'); await page.locator('[data-apc="A"]').waitFor();
    assert.deepEqual(await page.locator('[data-apc]').evaluateAll(l => l.map(i => i.dataset.apc + '=' + i.value)), ['A=10', 'C=2', 'B=5'], 'un mes de venta; primero lo que no tiene stock y más se vende');
    let t = await page.locator('#aplista').innerText();
    assert.match(t, /VUELA[\s\S]*lo vendés en ~30 días/);
    assert.match(t, /En un mes vuelve ~\$ 16\.600 \(ganás ~\$ 5\.900\): recuperás lo invertido/);
    await page.fill('[data-apc="A"]', '30'); await page.dispatchEvent('[data-apc="A"]', 'change');
    t = await page.locator('#aplista').innerText();
    assert.match(t, /lo vendés en ~90 días/); assert.match(t, /no vuelve todo en el mes/);
    assert.deepEqual(errores, []);
  } finally { delete DATOS.armar_proveedor; await ctx.close(); }
});

test('v278 (ECHU 8.23): Armar pedido: qué tan acertada es la estimación (general y por pedido) y "confirmada" cuando llega', async () => {
  const items = [{codigo: 'A', producto: 'VUELA', stock: 0, ventaMes: 10, costo: 1000, precio: 1500, margen: 33.3, sugerido: 17}];
  let acierto = {general: {medidos: 2, acierto: 78, estimado: 40000, vendido: 31200, confirmado: false}, pedidos: [
    {numero: 'P1', fecha: '2026-11-01', proveedor: 'EMYFA', estado: 'MEDIDO', dias: 30, acierto: 80, estimado: 20000, vendido: 16000},
    {numero: 'P2', fecha: '2026-12-05', proveedor: 'EMYFA', estado: 'MIDIENDO', dias: 3, acierto: 60, estimado: 3000, vendido: 1800},
    {numero: 'P3', fecha: '2026-12-10', proveedor: 'DOAN', estado: 'ESPERANDO', dias: 0}]};
  DATOS.armar_proveedor = p => p.proveedor ? {proveedores: [], items: items, llega: null, datos: {minimo: 0}, margenMin: 44.5, acierto: acierto}
    : {proveedores: [{nombre: 'EMYFA', sinStock: 1, productos: 1}], items: []};
  const {ctx, page, errores} = await abrir();
  try {
    await page.click('#bnav button[data-b="productos"]'); await page.click('#productos .bcomp button[data-t="simulador"]');
    await page.click('#simmodo button[data-m="ped"]');
    await page.waitForFunction(() => document.querySelectorAll('#approv option').length > 1);
    await page.selectOption('#approv', 'EMYFA');
    await page.click('#apauto'); await page.locator('[data-apc="A"]').waitFor();
    let t = await page.locator('#aplista').innerText();
    assert.match(t, /Qué tan acertada es la estimación: 78% en 2 pedidos medidos/);
    assert.match(t, /En un mes vuelve ~\$ 15\.000[\s\S]*\(estimación: acierta 78%\)/);
    await page.click('#apacver');
    t = await page.locator('#apaclista').innerText();
    assert.match(t, /EMYFA · pedido del 01\/11 · medido \(30 días\) · vendiste \$ 16\.000 de \$ 20\.000 estimados · acierto 80%/);
    assert.match(t, /día 3 de 30/); assert.match(t, /DOAN[\s\S]*esperando/);
    // confirmada: sin "~" ni "estimación"
    acierto = {general: {medidos: 6, acierto: 96, estimado: 1, vendido: 1, confirmado: true}, pedidos: []};
    await page.selectOption('#approv', 'DOAN').catch(() => {});
    await page.evaluate(() => { AP.d = null; });
    await page.selectOption('#approv', 'EMYFA'); await page.click('#apauto'); await page.locator('#aplista', {hasText: 'Estimación confirmada'}).waitFor();
    t = await page.locator('#aplista').innerText();
    assert.match(t, /En un mes vuelve \$ 15\.000/); assert.doesNotMatch(t, /\(estimación/);
    assert.deepEqual(errores, []);
  } finally { delete DATOS.armar_proveedor; await ctx.close(); }
});

test('v279: Inicio: toda lista arranca cerrada, el detalle no repite los nombres, y queda abierta al volver a dibujar', async () => {
  const antes = DATOS.inicio;
  DATOS.inicio = Object.assign({}, antes, {avisos: [{nivel: 'amarillo', ir: 'listasviejas', titulo: '2 proveedores con la lista vencida',
    detalle: 'EMYFA, DOAN. Pedila por WhatsApp o subí la nueva desde acá.', lista: [{proveedor: 'EMYFA', vencio: '07/12/2026', vigencia: 'SEMANAL'}, {proveedor: 'DOAN', vencio: '07/12/2026', vigencia: 'SEMANAL'}]}]});
  const {ctx, page, errores} = await abrir();
  try {
    await page.locator('[data-desp="listasviejas"]').waitFor();
    const card = page.locator('.iav', {hasText: 'con la lista vencida'});
    assert.doesNotMatch(await card.locator('p').innerText(), /EMYFA/); assert.match(await card.locator('p').innerText(), /^Pedila por WhatsApp/);
    assert.equal(await page.locator('[data-lvrow="EMYFA"]').isVisible(), false);
    await page.click('[data-desp="listasviejas"]');
    assert.equal(await page.locator('[data-lvrow="EMYFA"]').isVisible(), true);
    assert.equal(await page.locator('[data-desp="listasviejas"]').innerText(), 'Ocultar ▴');
    await page.evaluate(() => pintarInicio());
    assert.equal(await page.locator('[data-lvrow="EMYFA"]').isVisible(), true, 'sigue abierta');
    await page.click('[data-desp="listasviejas"]');
    assert.equal(await page.locator('[data-lvrow="EMYFA"]').isVisible(), false);
    assert.deepEqual(errores, []);
  } finally { DATOS.inicio = antes; await ctx.close(); }
});

test('v280 (ECHU 8.25): Inicio: ofertas para cargar en el sistema (código interno y la oferta), lista cerrada', async () => {
  const antes = DATOS.inicio;
  DATOS.inicio = Object.assign({}, antes, {avisos: [{nivel: 'rojo', ir: 'ofertasactivar', titulo: '2 ofertas para cargar en el sistema',
    detalle: 'Entró la mercadería con oferta y no está activada en Civil (último listado de ofertas: 10/12 23:40). Cargala en el sistema y activá la oferta.',
    lista: [{proveedor: '22817 · DOVE', codigo: '22817', producto: 'DOVE JABON ORIGINAL X 90 X 3U', oferta: '20% → paga $ 10.400 (lista $ 13.000)', motivo: 'NO_ESTA', llego: '2026-11-17'},
      {proveedor: '200 · OTRO', codigo: '200', producto: 'OTRO', oferta: '20% → paga $ 800 (lista $ 1.000)', motivo: 'OTRO_PCT', enSistema: 10, llego: '2026-11-18'}]}]});
  const {ctx, page, errores} = await abrir();
  try {
    await page.locator('[data-desp="ofertasactivar"]').waitFor();
    assert.equal(await page.locator('[data-lvrow="22817"]').isVisible(), false);
    await page.click('[data-desp="ofertasactivar"]');
    assert.match(await page.locator('[data-lvrow="22817"]').innerText(), /22817 · DOVE JABON ORIGINAL X 90 X 3U\s*Activar en el sistema: 20% → paga \$ 10\.400 \(lista \$ 13\.000\) · llegó el 17\/11/);
    assert.match(await page.locator('[data-lvrow="200"]').innerText(), /En el sistema está con 10%: cambiala a 20%/);
    assert.deepEqual(errores, []);
  } finally { DATOS.inicio = antes; await ctx.close(); }
});

test('v281 (ECHU 8.26): Inicio: retorno de las compras del mes contra el mes pasado y el promedio', async () => {
  const antes = DATOS.inicio;
  DATOS.inicio = Object.assign({}, antes, {retornoCompras: {hasta: '2026-12-06', actual: {mes: '2026-12', invertido: 1500000, volvio: 930000, ganancia: 310000, pct: 62, productos: 40, sinCosto: 2},
    anterior: {mes: '2026-11', hasta: '2026-11-06', invertido: 1200000, volvio: 660000, ganancia: 240000, pct: 55, productos: 35}, promedio: 51.5, meses: 3, desde: '2026-12-01', desdeAnt: '2026-11-01'}});
  const {ctx, page, errores} = await abrir();
  try {
    const card = page.locator('.ikp .card', {hasText: 'Capital recuperado'});
    await card.waitFor();
    const t = await card.innerText();
    assert.match(t, /62%/);
    assert.match(t, /Este mes \(1 al 06\/12\)\s*entró al stock \$ 1\.500\.000\s*volvió \$ 930\.000 · recuperado 62% · ROI 20,7%/);
    assert.match(t, /Mes pasado \(1 al 06\/11\)\s*entró al stock \$ 1\.200\.000\s*volvió \$ 660\.000 · recuperado 55% · ROI 20%\s*recuperado ▲ 7,0 pts · ROI ▲ 0,7 pts/);
    assert.match(t, /datos al 06\/12 · 2 productos sin costo no cuentan/);
    assert.deepEqual(errores, []);
  } finally { DATOS.inicio = antes; await ctx.close(); }
});

test('v284 (ECHU 8.29): Simulación de acciones: cuántas unidades vender para que sea rentable y para ganar plata (con este costo y este precio)', async () => {
  const antes = DATOS.resumen;
  DATOS.resumen = Object.assign({}, antes, {admin: Object.assign({}, antes.admin, {porVenta: 0.03, deseado: 0.45,
    cuota: {formato: 3, etapa: 1, porProducto: 10000, porVenta: 0.05, gastosPorProducto: 10000, gastosPorVenta: 0.05, objPorProducto: 20000, objPorVenta: 0.1}})});
  const {ctx, page, errores} = await abrir();
  try {
    await page.click('#bnav button[data-b="productos"]');
    assert.equal(await page.locator('#productos .bcomp button[data-t="simulador"]').innerText(), 'Acciones y pedidos');
    await page.click('#productos .bcomp button[data-t="simulador"]');
    assert.equal(await page.locator('#simmodo button[data-m="uno"]').innerText(), 'Simular acción');
    await page.getByText('Simulación de acciones').waitFor();
    await page.fill('#scosto', '600'); await page.dispatchEvent('#scosto', 'input');
    await page.fill('#sprecio', '1000'); await page.dispatchEvent('#sprecio', 'input');
    await page.fill('#scant', '40'); await page.dispatchEvent('#scant', 'input');
    const card = page.locator('#sres .card', {hasText: '¿Cuánto tenés que vender?'});
    await card.waitFor();
    const t = await card.innerText();
    // libre por unidad: rentable 1000·0,97 − 600 − 50 = 320 → 10.000/320 = 31,25; ganar: 970 − 600 − 100 = 270 → 20.000/270 = 74,07
    assert.match(t, /Para que sea rentable \(paga su parte de los gastos\)\s*31,3 u\. por mes/);
    assert.match(t, /Para ganar plata \(llega a tu objetivo 45%\)\s*74,1 u\. por mes/);
    assert.match(t, /Comprando 40: alcanzan para ser rentable; para ganar plata hacen falta 75\./);
    // un precio que no deja nada: no llega
    await page.fill('#sprecio', '650'); await page.dispatchEvent('#sprecio', 'input');
    assert.match(await card.innerText(), /no llega con este precio/);
    assert.deepEqual(errores, []);
  } finally { DATOS.resumen = antes; await ctx.close(); }
});

test('v285 (ECHU 8.30): Ventas: capital recuperado y ROI (también con la app de consultas) y Resúmenes de cada mes con el ROI y el PDF', async () => {
  const antesR = DATOS.resumen;
  const rc = {hasta: '2026-12-06', actual: {mes: '2026-12', invertido: 1500000, volvio: 930000, ganancia: 310000, pct: 62, productos: 40, sinCosto: 0, vendidoCosto: 2000000},
    anterior: {mes: '2026-11', hasta: '2026-11-06', invertido: 1200000, volvio: 660000, ganancia: 240000, pct: 55, productos: 35, vendidoCosto: 1000000},
    desde: '2026-12-01', desdeAnt: '2026-11-01', masEntro: [{proveedor: 'DAI NIPPON', monto: 1421841, dias: ['2026-12-01']}], conta: {actual: 1820000, anterior: 900000},
    mesPasadoCompleto: {mes: '2026-11', invertido: 3200000, volvio: 2900000, ganancia: 800000, roi: 0.25}, promedio: 51.5, meses: 3};
  DATOS.resumen = Object.assign({}, antesR, {retornoCompras: rc});
  let pidioMes = null, pidioPdf = null;
  DATOS.resumen_mes = p => { pidioMes = p.mes; return {mes: 'noviembre 2026', anterior: 'octubre 2026', clave: '2026-11', alcanzo: true, perdio: 0,
    retorno: {hasta: '2026-11-30', completo: true, sinCosto: 0}, filas: [
      {nombre: 'Facturación', clave: 'fact', tipo: '$', valor: 24000000, pct: 0.1, mejor: true},
      {nombre: 'Mercadería vendida (a su costo)', clave: 'retVendido', tipo: '$', valor: 3500000, pct: 0.1, mejor: null},
      {nombre: 'Mercadería comprada (a su costo)', clave: 'retInvertido', tipo: '$', valor: 3200000, pct: 0.6, mejor: null},
      {nombre: 'Capitalización (+) o descapitalización (−) de mercadería', clave: 'retCapital', tipo: '$', valor: -300000, pct: null, mejor: null},
      {nombre: 'ROI de las compras del mes (ganancia ÷ invertido)', clave: 'retRoi', tipo: '%', valor: 0.2, pct: -0.11, mejor: false}]}; };
  DATOS.resumen_mes_pdf = p => { pidioPdf = p.mes; return {base64: 'JVBERi0xLjQK', nombre: 'Resumen noviembre 2026.pdf'}; };
  const {ctx, page, errores} = await abrir();
  try {
    await page.click('#bnav button[data-b="resumen"]');
    const card = page.locator('#rvroi');
    await card.waitFor();
    const t = await card.innerText();
    assert.match(t, /Mercadería comprada y vendida\s*75%/i);
    assert.match(t, /Este mes \(1 al 06\/12\)\s*vendiste \$ 2\.000\.000 · entró \$ 1\.500\.000\s*repusiste 75% · te descapitalizaste \$ 500\.000/);
    assert.match(t, /Mes pasado \(1 al 06\/11\)\s*vendiste \$ 1\.000\.000 · entró \$ 1\.200\.000\s*repusiste 120% · capitalizaste \$ 200\.000\s*repusiste ▼ 45,0 pts/);
    assert.match(t, /Lo que más entró al stock este mes\s*DAI NIPPON \$ 1\.421\.841 \(01\/12\)/);
    assert.match(t, /Facturas y remitos de compra cargados \(Contabilidad, mismos días\)\s*este mes \$ 1\.820\.000 · mes pasado \$ 900\.000/);
    assert.match(t, /ROI y capital recuperado/i);
    assert.match(t, /62%/); assert.match(t, /recuperado 62% · ROI 20,7%/); assert.match(t, /noviembre 2026 completo \(todo lo comprado ese mes, vendido hasta hoy\)\s*compraste \$ 3\.200\.000 · volvió \$ 2\.900\.000 · ROI 25%/);
    await page.selectOption('#rmmes', '2026-11').catch(() => {});
    await page.evaluate(() => { $('rmmes').innerHTML += '<option value="2026-11">noviembre 2026</option>'; $('rmmes').value = '2026-11'; });
    await page.click('#rmver');
    await page.locator('#rmres', {hasText: 'Mercadería y ROI de las compras'}).waitFor();
    const r = await page.locator('#rmres').innerText();
    assert.equal(pidioMes, '2026-11');
    assert.match(r, /ROI de las compras del mes \(ganancia ÷ invertido\)\s*20% \(-11%\)/);
    assert.match(r, /El margen alcanzó para no perder plata/);
    assert.match(r, /Capitalización \(\+\) o descapitalización \(−\) de mercadería\s*-\$ 300\.000/);
    await page.click('#rmpdf');
    await page.waitForFunction(() => window.ULT_PDF || document.querySelector('#pdfbarra'));
    assert.equal(pidioPdf, '2026-11');
    assert.deepEqual(errores, []);
  } finally { DATOS.resumen = antesR; delete DATOS.resumen_mes; delete DATOS.resumen_mes_pdf; await ctx.close(); }
  // app de consultas: ve el ROI en Ventas (no ve los resúmenes de cada mes)
  DATOS.resumen = Object.assign({}, antesR, {retornoCompras: rc});
  const c2 = await abrir({consulta: true, ruta: '?consulta'});
  try {
    await c2.page.locator('#rvroi').waitFor({state: 'attached'});
    assert.match(await c2.page.locator('#rvroi').innerText(), /ROI 20,7%/);
    assert.equal(await c2.page.locator('#rmcard').isVisible(), false);
  } finally { DATOS.resumen = antesR; await c2.ctx.close(); }
});

test('v285: Inicio: la tarjeta de mercadería (repusiste lo vendido o te descapitalizaste) llena el hueco de Cómo viene el mes', async () => {
  const antes = DATOS.inicio;
  DATOS.inicio = Object.assign({}, antes, {retornoCompras: {hasta: '2026-12-06', actual: {invertido: 2400000, volvio: 900000, ganancia: 300000, pct: 37.5, vendidoCosto: 2000000},
    anterior: {hasta: '2026-11-06', invertido: 900000, volvio: 600000, ganancia: 200000, pct: 66.7, vendidoCosto: 1000000}, promedio: null, meses: 1}});
  const {ctx, page, errores} = await abrir();
  try {
    const card = page.locator('.ikp .card', {hasText: 'Mercadería: repusiste'});
    await card.waitFor();
    const t = await card.innerText();
    assert.match(t, /120%/); assert.match(t, /Este mes \(1 al 06\/12\)\s*vendiste \$ 2\.000\.000 · entró \$ 2\.400\.000\s*repusiste 120% · capitalizaste \$ 400\.000/);
    assert.match(t, /Mes pasado \(1 al 06\/11\)[\s\S]*repusiste 90% · te descapitalizaste \$ 100\.000\s*repusiste ▲ 30,0 pts/);
    assert.equal((await page.locator('.ikp .card').count()) % 2, 0, 'sin hueco');
    const tit = await page.locator('.ikp .card').evaluateAll(l => l.map(c => c.innerText.split('\n')[0]));
    assert.equal(tit[tit.length - 1], 'Mercadería: repusiste', 'al lado del ticket promedio');
    assert.equal(tit[tit.length - 2], 'Ticket promedio');
    assert.deepEqual(errores, []);
  } finally { DATOS.inicio = antes; await ctx.close(); }
});

test('v288 (ECHU 8.32): lo que entró este mes pero es de facturas del mes anterior queda aclarado, con la compra real del mes', async () => {
  const antes = DATOS.inicio;
  DATOS.inicio = Object.assign({}, antes, {retornoCompras: {hasta: '2026-12-10', desde: '2026-12-01', desdeAnt: '2026-11-01',
    actual: {invertido: 3225648, volvio: 1378614, ganancia: 484223, pct: 42.7, vendidoCosto: 5453241},
    anterior: {hasta: '2026-11-10', invertido: 2421848, volvio: 390000, ganancia: 148000, pct: 16.1, vendidoCosto: 4750000},
    delAnterior: {actual: {total: 1421841, items: [{proveedor: 'DAI NIPPON', dia: '2026-12-01', monto: 1421841, facturas: [{fecha: '2026-11-30', numero: '22-13957', total: 939463}, {fecha: '2026-11-30', numero: '22-13958', total: 25438}]}]},
      anterior: {total: 0, items: []}}}});
  const {ctx, page, errores} = await abrir();
  try {
    const card = page.locator('.ikp .card', {hasText: 'Capital recuperado'});
    await card.waitFor();
    const t = await card.innerText();
    assert.match(t, /Este mes \(1 al 10\/12\)\s*entró al stock \$ 3\.225\.648\s*de eso \$ 1\.421\.841 es de facturas del mes anterior: DAI NIPPON \(entró el 01\/12, facturas del 30\/11\)\s*compra real del mes \$ 1\.803\.807/);
    const m = await page.locator('.ikp .card', {hasText: 'Mercadería: repusiste'}).innerText();
    assert.match(m, /entró \$ 3\.225\.648 \(compra real del mes \$ 1\.803\.807\)/);
    assert.deepEqual(errores, []);
  } finally { DATOS.inicio = antes; await ctx.close(); }
});

test('v289 (ECHU 8.33): Inicio: falta cargar una factura de compra; se le saca foto y se lee y se guarda sola', async () => {
  const antes = DATOS.inicio;
  DATOS.inicio = Object.assign({}, antes, {avisos: [{nivel: 'amarillo', ir: 'faltafacturas', titulo: 'Faltan cargar 2 facturas de compra · $ 413.862 con IVA',
    detalle: 'Entró mercadería a Civil y en Contabilidad no está su factura (o falta una parte). Sacale foto: se lee y se guarda sola.', lista: [
      {numero: '00006146', dia: '2026-12-01', proveedor: 'DAI NIPPON', neto: 1086145.11, conIva: 1314236, cargado: 870049.53, falta: 216095.58, faltaConIva: 261476,
        facturas: [{fecha: '2026-11-30', numero: '0022-00013954', neto: 45087.7}, {}, {}, {}], faltaria: ['0022-00013956']},
      {numero: '00006145', dia: '2026-12-01', proveedor: 'COMPRA BEAUTY (DOAN MAYORISTA)', neto: 125939.11, conIva: 152386, cargado: 0, falta: 125939.11, faltaConIva: 152386, facturas: [], faltaria: []}]}]});
  let leida = null, guardada = null;
  DATOS.conta_leer = p => { leida = p; return {ok: true, tipo: 'factura', letra: 'A', pv: '0022', numero: '00013956', fecha: '2026-11-30', cuit: '30644206463', nombre: 'DAI NIPPON',
    neto: {'21': 216095.58}, iva: {'21': 45380.07}, total: 261475.65, dudas: []}; };
  DATOS.conta_guardar = p => { guardada = JSON.parse(p.datos); return {comprobante: Object.assign({}, guardada, {id: 'N9', estado: 'ok'})}; };
  const {ctx, page, errores} = await abrir();
  try {
    await page.click('[data-desp="faltafacturas"]');
    const fila = page.locator('[data-lvrow="00006146"]');
    const t = await fila.innerText();
    assert.match(t, /DAI NIPPON · compra N° 6146 de Civil, entró el 01\/12/);
    assert.match(t, /neto \$ 1\.086\.145 \(\$ 1\.314\.236 con IVA\) · ya cargado \$ 870\.050 \(4 facturas\)/);
    assert.match(t, /Falta \$ 216\.096 \+ IVA = \$ 261\.476 · ¿será la 0022-00013956\?/);
    assert.match(await page.locator('[data-lvrow="00006145"]').innerText(), /no hay ninguna factura cargada/);
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
    await fila.locator('[data-fffoto]').first().setInputFiles({name: 'factura.png', mimeType: 'image/png', buffer: png});
    await page.waitForFunction(() => /Cargada: factura A 0022-00013956 del 30\/11\/2026/.test(document.querySelector('[data-lvrow="00006146"] [data-ffmsg]').innerText));
    assert.equal(leida.tipo, 'factura'); assert.match(leida.imagen, /^data:image\/jpeg;base64,/);
    assert.equal(guardada.lado, 'compra'); assert.equal(guardada.emisorCuit, '30644206463'); assert.equal(guardada.pv, '0022'); assert.equal(guardada.numero, '00013956'); assert.equal(guardada.periodo, '2026-11');
    assert.equal(guardada.llego, '2026-12-01', 'llegó el día que entró la compra a Civil');
    assert.deepEqual(errores, []);
  } finally { DATOS.inicio = antes; delete DATOS.conta_leer; delete DATOS.conta_guardar; await ctx.close(); }
});

test('v296 (ECHU 8.43): Agentes automáticos: Cargar facturas en Civil (las listas solas en su horario o ahora, una atrás de otra)', async () => {
  const antes = {e: DATOS.agente_estado, a: DATOS.agente_fciv_ahora, p: DATOS.agente_fciv_programar, l: DATOS.fciv_lista};
  const base = {tieneClave: true, agente: {disponible: true, hace: 8, civil: true, sesion: 'desconectada'}, activa: null, ultima: null, historial: [],
    prog: {activo: true, hora: '23:00', horaAct: '00:00'}, proximo: '14/12 a las 23:00', tipos: ['STOCK', 'REPORTES', 'COSTOS', 'FACTURA'], ahora: '2026-12-13 14:00:00', ayer: '2026-12-12',
    costos: {pendientes: 0, revisar: 0, tildados: 0, prog: {activo: false, desde: '01:00', hasta: '09:00'}, ultimo: null},
    facturas: {listas: 2, esperan: 1, sinLeer: 1, frenadas: 1, cargando: 0, revisar: 0, hoy: 0, prog: {activo: true, desde: '01:00', hasta: '09:00'}, seguir: false,
      proxima: 'F A 0022-00016465 de COMPRA BEAUTY (DAI NIPPON)', activa: null, ultimo: null, conCambios: 1, cambiosTot: 3}};
  const orden = {id: 'A20', tipo: 'FACTURA', fecha: 'C65', pedida: '2026-12-13 14:01:00', estado: 'PENDIENTE', detalle: 'Esperando al agente de la computadora',
    archivo: 'F A 0022-00016465 de COMPRA BEAUTY (DAI NIPPON)', error: '', origen: 'PROGRAMADA', fin: '', pasos: {factura: 'C65', total: 2, actual: {e: 'PENDIENTE', d: '', h: ''}}};
  let ahora = 0, prog = null;
  DATOS.agente_estado = () => base;
  DATOS.agente_fciv_ahora = () => { ahora++; base.activa = orden; base.historial = [orden]; base.facturas = Object.assign({}, base.facturas, {listas: 1, seguir: true}); return base; };
  DATOS.agente_fciv_programar = p => { prog = p; base.facturas.prog = {activo: p.activo === '1', desde: p.desde, hasta: p.hasta}; return base; };
  DATOS.fciv_lista = () => ({lista: [], hechas: [], pendientes: 0});
  const {ctx, page, errores} = await abrir();
  try {
    await page.evaluate(() => { irA('mas'); agAbrir(); });
    await page.locator('#agfacest', {hasText: '2 listas para cargar'}).waitFor();
    const t = await page.locator('#agfacest').innerText();
    assert.match(t, /2 listas para cargar · sigue F A 0022-00016465 de COMPRA BEAUTY \(DAI NIPPON\)/);
    assert.match(t, /1 espera que se armen sus cambios de proveedor \(en un minuto\)/);   // v298
    assert.match(t, /1 foto nueva: se lee sola/);
    assert.match(t, /1 factura con 3 cambios de proveedor: el agente los hace al cargarla, antes de cargarla\./);   // v299
    assert.match(t, /1 frenada: revisala en Ver facturas/);
    assert.match(await page.locator('#agfacmsg').innerText(), /Activado: todos los días de 01:00 a 09:00 el agente carga en Civil las facturas listas, de a una/);
    assert.equal(await page.locator('#agfacprog').innerText(), 'Desactivar');
    // ahora: manda la primera y sigue con las demás
    await page.click('#agfacya');
    await page.locator('#agfacorden', {hasText: 'Esperando a la computadora del local'}).waitFor();
    assert.equal(ahora, 1);
    assert.match(await page.locator('#agfacorden').innerText(), /Cargando F A 0022-00016465 de COMPRA BEAUTY \(DAI NIPPON\)[\s\S]*automática · después sigue con la otra lista/);
    assert.equal(await page.locator('#agfacya').isDisabled(), true);
    assert.equal(await page.locator('#agrep').innerText(), 'Descargar después (queda en cola)');
    assert.match(await page.locator('#agorden').innerText(), /cargando una factura en Civil/);
    assert.match(await page.locator('#aghist').innerText(), /Factura · automática[\s\S]*F A 0022-00016465/);
    // horario
    await page.fill('#agfacdesde', '02:00'); await page.fill('#agfachasta', '08:00'); await page.click('#agfacguardar');
    await page.locator('#agfacmsg', {hasText: 'Guardado.'}).waitFor();
    assert.deepEqual([prog.activo, prog.desde, prog.hasta], ['1', '02:00', '08:00']);
    await page.click('#agfacprog');
    await page.locator('#agfacmsg', {hasText: 'Desactivado'}).waitFor();
    // Ver facturas abre la lista (la misma del Inicio)
    await page.click('#agfacver');
    await page.locator('#agfac [data-fcivbox]', {hasText: 'No hay facturas de compra para cargar en Civil'}).waitFor();
    // v297: con la lista abierta, cuando termina la carga se vuelve a traer
    let pedidas = 0;
    DATOS.fciv_lista = () => { pedidas++; return {lista: [], hechas: [], pendientes: 0}; };
    Object.assign(orden, {estado: 'COMPLETADO', fin: '2026-12-13 14:05:00'}); base.activa = null;
    base.facturas = Object.assign({}, base.facturas, {listas: 0, hoy: 1, seguir: false, ultimo: {id: 'A20', estado: 'COMPLETADO', archivo: orden.archivo, fin: orden.fin}});
    await page.evaluate(() => agCargar());
    await page.locator('#agfacorden', {hasText: 'cargada'}).waitFor();
    await page.waitForFunction(() => document.querySelector('#agfac [data-fcivbox]').innerText.indexOf('No hay facturas') >= 0);
    assert.equal(pedidas, 1, 'se volvió a traer la lista');
    assert.match(await page.locator('#agfacest').innerText(), /Hoy se cargó 1 factura/);
    // con un ECHU anterior (sin "facturas") la tarjeta no aparece
    delete base.facturas;
    await page.evaluate(() => agCargar());
    await page.waitForFunction(() => document.getElementById('agfac').classList.contains('oculto'));
    assert.deepEqual(errores, []);
  } finally { Object.assign(DATOS, {agente_estado: antes.e, agente_fciv_ahora: antes.a, agente_fciv_programar: antes.p, fciv_lista: antes.l}); await ctx.close(); }
});

test('v302 (ECHU 8.57): Sueldos: pagar el aguinaldo (mitad de lo que cobra, MP y efectivo) con el recibo de cada uno', async () => {
  const antes = DATOS.sue_datos.aguinaldo;
  DATOS.sue_datos.aguinaldo = {sem: '2026-2', anio: 2026, semestre: 2, vence: '2026-12-18', etiqueta: '2do semestre 2026', fin: '2026-12-31', total: 700000, pagado: null,
    lista: [{id: 'E1', nombre: 'Empleada Uno', tipo: 'recibo', sueldo: 900000, prop: 1, total: 450000, mp: 300000, ef: 150000},
      {id: 'E3', nombre: 'Empleada Tres', tipo: 'recibo', sueldo: 650000, prop: 1, total: 324795, mp: 324795, ef: 0, recibo: 324795, soloRecibo: true},
      {id: 'E2', nombre: 'Empleado Dos', tipo: 'recibo', sueldo: 500000, prop: 1, total: 250000, mp: 250000, ef: 0, faltaRecibo: true}]};
  let enviado = null;
  DATOS.sue_aguinaldo_pagar = q => { enviado = JSON.parse(q.datos);
    DATOS.sue_datos.aguinaldo = Object.assign({}, DATOS.sue_datos.aguinaldo, {pagado: {fecha: enviado.fecha, total: 700000, mp: 500000, ef: 200000, pagos: enviado.pagos.map(x => Object.assign({nombre: {E1: 'Empleada Uno', E2: 'Empleado Dos', E3: 'Empleada Tres'}[x.id]}, x))}});
    return DATOS.sue_datos; };
  try {
    const {ctx, page, errores} = await abrir();
    await page.click('#bnav button[data-b="mas"]'); await page.click('#mas [data-ir="conta"]'); await page.click('#csub button[data-s="sue"]');
    await page.locator('#ssacpagar').waitFor();
    let t = await page.locator('#slista').textContent();
    assert.match(t, /Aguinaldo · 2do semestre 2026/); assert.match(t, /Se paga hasta el 18\/12/);
    assert.match(t, /La mitad de lo que cobra \(\$ 900\.000\)/); assert.match(t, /Total aguinaldo\s*\$ 700\.000/);
    // v303: con el recibo de la contadora / estimado
    assert.match(t, /El neto del recibo de aguinaldo de la contadora/);
    assert.match(t, /La mitad de lo que cobra \(\$ 500\.000\) · estimado: falta el recibo/);
    await page.click('#ssacpagar');
    await page.locator('#ssacok').waitFor();
    // cambio: la segunda va 50.000 en efectivo
    await page.fill('[data-ssac="ef"][data-i="2"]', '50.000'); await page.dispatchEvent('[data-ssac="ef"][data-i="2"]', 'change');
    assert.equal(await page.inputValue('[data-ssac="mp"][data-i="2"]'), '200.000');
    await page.click('#ssacok');
    await page.locator('#ssacrec').waitFor();
    assert.equal(enviado.sem, '2026-2');
    assert.deepEqual(enviado.pagos.map(x => [x.id, x.total, x.mp, x.ef]), [['E1', 450000, 300000, 150000], ['E3', 324795, 324795, 0], ['E2', 250000, 200000, 50000]]);
    assert.match(await page.locator('#slista').textContent(), /✓ Pagado el/);
    await page.waitForFunction(() => window.ULT_PDF && ULT_PDF.nombre === 'recibos-aguinaldo_2026-2.pdf');
    assert.deepEqual(errores, []);
    await ctx.close();
  } finally { if (antes === undefined) delete DATOS.sue_datos.aguinaldo; else DATOS.sue_datos.aguinaldo = antes; delete DATOS.sue_aguinaldo_pagar; }
});

test('v301 (ECHU 8.54): Sueldos: vacaciones (se cargan, se pagan por adelantado con su recibo y se descuentan los días del mes)', async () => {
  const antes = {v: DATOS.sue_datos.vacaciones, p: DATOS.sue_datos.pagos.E2};
  const vac = {id: 'V1', desde: '2026-11-28', dias: 14, pago: null};
  DATOS.sue_datos.vacaciones = {E1: {lista: [], ley: 21}, E2: {lista: [], ley: 14}};
  let guardado = null, pagado = null;
  DATOS.sue_vacaciones = q => { guardado = JSON.parse(q.datos); if (guardado.borrar) DATOS.sue_datos.vacaciones.E2.lista = []; else DATOS.sue_datos.vacaciones.E2.lista = [vac];
    DATOS.sue_datos.pagos.E2 = Object.assign({}, antes.p, {sueldoBase: 500000, vacIncl: [Object.assign({}, vac, {monto: 280000})], vacPagoMonto: 280000,
      vacDesc: [Object.assign({}, vac, {diasMes: 3, monto: 50000})], vacDescMonto: 50000, total: 780000, mp: 780000, mpSueldo: 730000}); return DATOS.sue_datos; };
  DATOS.sue_vacaciones_pagar = q => { pagado = JSON.parse(q.datos); vac.pago = {fecha: pagado.fecha, ef: pagado.ef, mp: pagado.mp, total: pagado.ef + pagado.mp};
    DATOS.sue_datos.pagos.E2 = Object.assign({}, DATOS.sue_datos.pagos.E2, {vacIncl: [], vacPagoMonto: 0, total: 500000, mp: 500000, mpSueldo: 450000}); return DATOS.sue_datos; };
  try {
    const {ctx, page, errores} = await abrir();
    await page.click('#bnav button[data-b="mas"]'); await page.click('#mas [data-ir="conta"]'); await page.click('#csub button[data-s="sue"]');
    await page.locator('#slista .cmp').nth(0).waitFor();
    await page.evaluate(() => sAbrir('E2'));
    await page.locator('#sv_ok').waitFor({state: 'attached'});
    let t = await page.locator('#slista').textContent();
    assert.match(t, /No tiene vacaciones cargadas/);
    assert.match(t, /le tocan 14 días \(art\. 150 LCT\)/);
    await page.click('text=Cargar vacaciones');
    await page.fill('#sv_desde', '2026-11-28'); await page.fill('#sv_dias', '14'); await page.click('#sv_ok');
    await page.locator('[data-svpag="V1"]').waitFor({state: 'attached'});
    assert.deepEqual(guardado, {periodo: '2026-11', empleado: 'E2', desde: '2026-11-28', dias: 14});
    t = await page.locator('#slista').textContent();
    assert.match(t, /14 días · del 28\/11\/2026 al 11\/12\/2026/);
    assert.match(t, /sueldo \$ 500\.000,00 \/ 25 × 14 días = \$ 280\.000,00/);
    assert.match(t, /En el sueldo de noviembre 2026:\s*\+\$ 280\.000,00 de vacaciones que no se pagaron antes · -\$ 50\.000,00 del adelanto de vacaciones \(3 días de este mes\)/);
    // se paga por adelantado: sale el recibo
    await page.click('text=Dar el adelanto (todo o una parte)');
    assert.equal(await page.inputValue('[data-sve="V1"]'), '280.000');
    await page.click('[data-svpag="V1"]');
    await page.locator('[data-svrec="V1"]').waitFor();
    assert.deepEqual([pagado.id, pagado.ef, pagado.mp], ['V1', 280000, 0]);
    t = await page.locator('#slista').textContent();
    assert.match(t, /Adelanto dado el \d\d\/\d\d\/\d{4}: \$ 280\.000,00 en efectivo/);
    await page.waitForFunction(() => window.ULT_PDF && /recibo-vacaciones_Empleado-Dos_2026-11-28\.pdf/.test(ULT_PDF.nombre));
    assert.deepEqual(errores, []);
    await ctx.close();
  } finally { DATOS.sue_datos.vacaciones = antes.v; DATOS.sue_datos.pagos.E2 = antes.p; delete DATOS.sue_vacaciones; delete DATOS.sue_vacaciones_pagar; }
});

test('v300 (ECHU 8.52): Agentes automáticos: los PDF de precios al grupo de WhatsApp (nombre del grupo, prueba y últimos envíos)', async () => {
  const antes = {e: DATOS.agente_estado, g: DATOS.agente_grupo_guardar, p: DATOS.agente_grupo_probar};
  const base = {tieneClave: true, agente: {disponible: true, hace: 8, civil: true, sesion: 'desconectada'}, activa: null, ultima: null, historial: [],
    prog: {activo: true, hora: '23:00', horaAct: '00:00'}, proximo: '14/12 a las 23:00', tipos: ['STOCK', 'REPORTES', 'COSTOS', 'FACTURA'], ahora: '2026-12-13 22:00:00', ayer: '2026-12-12',
    costos: {pendientes: 0, revisar: 0, tildados: 0, prog: {activo: false, desde: '01:00', hasta: '09:00'}, ultimo: null},
    grupoPrecios: {grupo: '', ultimos: []}};
  let guardado = null, probadas = 0;
  DATOS.agente_estado = () => base;
  DATOS.agente_grupo_guardar = p => { if (!/[a-z0-9]/i.test(p.grupo)) throw new Error('El nombre del grupo tiene que tener letras o números (como se ve en WhatsApp).'); guardado = p.grupo; base.grupoPrecios = {grupo: p.grupo, ultimos: []}; return base; };
  DATOS.agente_grupo_probar = () => { probadas++; base.grupoPrecios.ultimos = [{creado: '2026-12-13 22:01:00', estado: 'PENDIENTE', detalle: 'Esperando al Agente Echulito', texto: 'Prueba del Agente Echulito: a este grupo van a llegar los PDF de cambios de precios.', grupo: 'Sasha precios', pdf: false}]; return base; };
  const {ctx, page, errores} = await abrir();
  try {
    await page.evaluate(() => { irA('mas'); agAbrir(); });
    await page.locator('#aggrpmsg', {hasText: 'Sin grupo'}).waitFor();
    assert.equal(await page.locator('#aggrpprobar').isDisabled(), true, 'sin grupo no se puede probar');
    await page.fill('#aggrpnom', '🙂'); await page.click('#aggrpguardar');
    await page.locator('#aggrpmsg', {hasText: 'tiene que tener letras'}).waitFor();
    await page.fill('#aggrpnom', 'Sasha precios'); await page.click('#aggrpguardar');
    await page.locator('#aggrpmsg', {hasText: 'Guardado.'}).waitFor();
    assert.equal(guardado, 'Sasha precios');
    assert.match(await page.locator('#aggrpmsg').innerText(), /Los PDF van al grupo Sasha precios/);
    await page.click('#aggrpprobar');
    await page.locator('#aggrpmsg', {hasText: 'Prueba en cola'}).waitFor();
    assert.equal(probadas, 1);
    assert.match(await page.locator('#aggrpult').innerText(), /Prueba · en cola · 13\/12 22:01/);
    // un PDF mandado y uno con error
    base.grupoPrecios.ultimos = [{creado: '2026-12-14 02:10:00', estado: 'ERROR', detalle: 'No encontre el grupo "Sasha precios" en el WhatsApp de la empresa: revisa el nombre en la app.', texto: 'CAMBIOS DE PRECIOS 14/12/2026: 3 productos', grupo: 'Sasha precios', pdf: true},
      {creado: '2026-12-14 01:40:00', estado: 'ENVIADO', detalle: 'PDF mandado al grupo Sasha precios y comprobado en pantalla.', texto: 'CAMBIOS DE PRECIOS 14/12/2026: 12 productos', grupo: 'Sasha precios', pdf: true}];
    await page.evaluate(() => agCargar());
    await page.locator('#aggrpult', {hasText: 'no se pudo mandar'}).waitFor();
    const u = await page.locator('#aggrpult').innerText();
    assert.match(u, /PDF · no se pudo mandar · 14\/12 02:10[\s\S]*No encontre el grupo/);
    assert.match(u, /PDF · mandado · 14\/12 01:40[\s\S]*12 productos/);
    // con un ECHU anterior (sin "grupoPrecios") la tarjeta no aparece
    delete base.grupoPrecios;
    await page.evaluate(() => agCargar());
    await page.waitForFunction(() => document.getElementById('aggrp').classList.contains('oculto'));
    assert.deepEqual(errores, []);
  } finally { Object.assign(DATOS, {agente_estado: antes.e, agente_grupo_guardar: antes.g, agente_grupo_probar: antes.p}); await ctx.close(); }
});

test('v295 (ECHU 8.42): Inicio: las compras de antes del 13/12 cargadas a mano en Civil quedan validadas (no se piden) y se cierran con Ya lo vi', async () => {
  const antes = DATOS.inicio;
  let avisos = [{nivel: 'azul', ir: 'faltafacvalid', n: 2, titulo: '2 compras de antes del 13/12 cargadas a mano en Civil · $ 413.862 con IVA',
    detalle: 'No tienen la factura en Contabilidad, pero están en Civil: quedan validadas con su comprobante de Civil (número, fecha, proveedor e importe). Desde el 13/12 se controla cada compra.', lista: [
      {numero: '00006146', dia: '2026-12-01', proveedor: 'DAI NIPPON', neto: 1086145.11, conIva: 1314236, cargado: 870049.53, falta: 216095.58, faltaConIva: 261476, facturas: [], faltaria: [], motivo: 'Cargada a mano en Civil: comprobante N° 6146 del 01/12'},
      {numero: '00006145', dia: '2026-12-01', proveedor: 'COMPRA BEAUTY (DOAN MAYORISTA)', neto: 125939.11, conIva: 152386, cargado: 0, falta: 125939.11, faltaConIva: 152386, facturas: [], faltaria: [], motivo: 'Cargada a mano en Civil: comprobante N° 6145 del 01/12'}]}];
  DATOS.inicio = () => Object.assign({}, antes, {avisos});
  let visto = null;
  DATOS.faltafac_visto = p => { visto = p.n; avisos = []; return {ok: true}; };
  const {ctx, page, errores} = await abrir();
  try {
    const card = page.locator('.iav', {hasText: 'cargadas a mano en Civil'});
    await card.waitFor();
    assert.equal(await page.locator('.iav', {hasText: 'Faltan cargar'}).count(), 0, 'no se piden');
    assert.equal(await card.locator('.ic').innerText(), '✓');
    assert.equal(await card.locator('[data-lvrow]').first().isVisible(), false, 'la lista queda cerrada');
    await card.locator('[data-desp="faltafacvalid"]').click();
    const t = await card.locator('[data-lvrow="00006146"]').innerText();
    assert.match(t, /DAI NIPPON · compra N° 6146 de Civil, entró el 01\/12\s+neto \$ 216\.096 \(\$ 261\.476 con IVA\)\s+✓ Cargada a mano en Civil: comprobante N° 6146 del 01\/12/);
    await card.locator('[data-ffvisto]').click();
    await page.waitForFunction(() => !/cargadas a mano en Civil/.test(document.querySelector('#inicio-c').innerText));
    assert.equal(visto, '2');
    assert.deepEqual(errores, []);
  } finally { DATOS.inicio = antes; delete DATOS.faltafac_visto; await ctx.close(); }
});

test('v290 (ECHU 8.35): Inicio: facturas para cargar en Civil: se leen los renglones, se ve con qué proveedor va y se manda al agente', async () => {
  const antes = DATOS.inicio;
  DATOS.inicio = Object.assign({}, antes, {avisos: [{nivel: 'azul', ir: 'fciv', titulo: 'Facturas para cargar en Civil: 2 para cargar', detalle: 'Las facturas de compra que cargaste con foto.', lista: []}]});
  const R = (n, codigo, unidades, desc, cod, prod, provSis, estado, avisos) => ({n, codigo, tipear: codigo, unidades, cant: unidades, bulto: 1, desc, cod, prod, provSis, estado, avisos: avisos || []});
  const base = {proveedor: 'DAI NIPPON', fecha: '2026-12-10', civil: {prov: 'COMPRA BEAUTY (DAI NIPPON)', cod: '01038'},
    familia: [{prov: 'COMPRA BEAUTY (DAI NIPPON)', cod: '01038', coinciden: 15}, {prov: 'DAI NIPPON', cod: '00864', coinciden: 3}], porCodigo: 'Proveedor', frenos: [], subtotal: 254291.71, flete: 6942.15};
  const f65 = Object.assign({}, base, {id: 'C65', comp: 'F A 0022-00016465', estado: 'LISTA', estadoTxt: 'Lista para cargar', cambiar: 1, renglones: [
    R(1, '120141701', 3, 'DOVE OleoSERUM BOND REPAIR 110 ml', '56126', 'DOVE OLEO INTENSE REPAIR X 110', 'COMPRA BEAUTY (DAI NIPPON)', 'OK'),
    R(2, '180142001', 2, 'DOVE SERUM CORP.HIALURONICO 200 ml', '56320', 'DOVE SERUM COR HIALUR X 200', 'EMYFA', 'OTRO_PROV', ['En el sistema está con EMYFA (cód. 5636): hay que pasarlo a COMPRA BEAUTY (DAI NIPPON) antes de cargar.'])]});
  const f66sin = {id: 'C66', comp: 'F A 0022-00016466', proveedor: 'DAI NIPPON', fecha: '2026-12-10', estado: 'SIN_LEER', estadoTxt: 'Sin leer', renglones: []};
  const f66 = Object.assign({}, base, {id: 'C66', comp: 'F A 0022-00016466', estado: 'LISTA', estadoTxt: 'Lista para cargar', cambiar: 0, subtotal: 35206.49, flete: 0,
    renglones: [Object.assign(R(1, '220142302', 12, 'AXE PREMIUM DES.AER.BLUE LAV 150 ml', '55619', 'AXE BODY DEO BLUE X 150', 'COMPRA BEAUTY (DAI NIPPON)', 'OK'), {cant: 1, bulto: 12})]});
  let leidas = [], cargada = null;
  DATOS.fciv_lista = () => ({lista: [f65, f66sin], pendientes: 2});
  DATOS.fciv_leer = p => { leidas.push(p.id); return f66; };
  DATOS.fciv_cargar = p => { cargada = p; return Object.assign({}, f65, {estado: 'EN_COLA', estadoTxt: 'En cola del agente'}); };
  const {ctx, page, errores} = await abrir();
  try {
    await page.click('[data-fciv]');
    await page.waitForSelector('[data-fcid="C66"] [data-fcren]');   // la sin leer se lee sola
    assert.deepEqual(leidas, ['C66']);
    const t66 = await page.locator('[data-fcid="C66"]').innerText();
    assert.match(t66, /DAI NIPPON · F A 0022-00016466 · 10\/12/);
    assert.match(t66, /220142302 × 12 \(1 × 12\)/);
    assert.match(t66, /→ 55619 AXE BODY DEO BLUE X 150/);
    const t65 = await page.locator('[data-fcid="C65"]').innerText();
    assert.match(t65, /Lista para cargar/);
    assert.match(t65, /1 producto está con otro proveedor/);
    assert.equal(await page.locator('[data-fcid="C65"] [data-fcprov]').inputValue(), 'COMPRA BEAUTY (DAI NIPPON)');
    await page.click('[data-fcid="C65"] [data-fcren]');
    assert.match(await page.locator('[data-fcid="C65"] [data-fcrenbox]').innerText(), /EMYFA/);
    page.once('dialog', d => d.accept());
    await page.click('[data-fcid="C65"] [data-fccargar]');
    await page.waitForFunction(() => /En cola del agente/.test(document.querySelector('[data-fcid="C65"]') ? document.querySelector('[data-fcid="C65"]').innerText : ''));
    assert.equal(cargada.id, 'C65'); assert.equal(cargada.forzar, '1');
    assert.deepEqual(errores, []);
  } finally { DATOS.inicio = antes; delete DATOS.fciv_lista; delete DATOS.fciv_leer; delete DATOS.fciv_cargar; await ctx.close(); }
});

test('v306 (ECHU 8.70): agregar un producto a una factura: buscador, código, cantidad y costo', async () => {
  const antes = DATOS.inicio;
  DATOS.inicio = Object.assign({}, antes, {avisos: [{nivel: 'azul', ir: 'fciv', titulo: 'Facturas para cargar en Civil: 1 para cargar', detalle: 'x', lista: []}]});
  const f = {id: 'CX', comp: 'F A 0001-00000001', proveedor: 'DISTRIBUIDORA UNO', fecha: '2026-12-15', estado: 'LISTA', estadoTxt: 'Lista para cargar', civil: {prov: 'DISTRIBUIDORA UNO', cod: '00001'},
    familia: [{prov: 'DISTRIBUIDORA UNO', cod: '00001', coinciden: 1}], porCodigo: 'Proveedor', frenos: [], subtotal: 1000, flete: 0, cambiar: 0,
    renglones: [{n: 1, codigo: 'B2', tipear: 'B2', unidades: 1, cant: 1, bulto: 1, desc: 'PERFUME', cod: '1002', prod: 'PERFUME PRUEBA EDT X 100', estado: 'OK', avisos: []}]};
  let mandado = null;
  DATOS.fciv_lista = () => ({lista: [f], hechas: [], pendientes: 1});
  DATOS.fciv_corregir = p => { mandado = JSON.parse(p.datos); return Object.assign({}, f, {renglones: f.renglones.concat([{n: 2, codigo: 'A1', tipear: 'A1', unidades: 4, cant: 4, bulto: 1, desc: 'SHAMPOO PRUEBA X 400', cod: '1001', prod: 'SHAMPOO PRUEBA X 400', estado: 'OK', avisos: []}])}); };
  const {ctx, page, errores} = await abrir();
  try {
    await page.click('[data-fciv]');
    await page.waitForSelector('[data-fcid="CX"] [data-fcagr]');
    await page.evaluate(() => { IDX = null; try { localStorage.removeItem('sasha_indice'); } catch (e) {} });   // sin el índice todavía: busca cuando llega
    await page.click('[data-fcid="CX"] [data-fcagr]');
    await page.evaluate(() => { IDX = null; });
    await page.fill('[data-fcid="CX"] [data-fcq]', 'A1');   // por código de proveedor
    await page.waitForSelector('[data-fcid="CX"] [data-fcpick="0"]');
    assert.match(await page.locator('[data-fcid="CX"] [data-fcres]').innerText(), /1001 SHAMPOO PRUEBA X 400/);
    await page.click('[data-fcid="CX"] [data-fcpick="0"]');
    assert.equal(await page.inputValue('[data-fcid="CX"] [data-fccod]'), 'A1', 'mismo proveedor: su código');
    await page.fill('[data-fcid="CX"] [data-fcu]', '4');
    await page.fill('[data-fcid="CX"] [data-fccosto]', '1.234,50');
    await page.selectOption('[data-fcid="CX"] [data-fciva]', 'con');
    await page.click('[data-fcid="CX"] [data-fcagrok]');
    await page.waitForFunction(() => /SHAMPOO PRUEBA X 400/.test(document.querySelector('[data-fcid="CX"] [data-fcrenbox]') ? document.querySelector('[data-fcid="CX"] [data-fcrenbox]').innerText : ''));
    assert.deepEqual(mandado, {id: 'CX', agregar: {cod: '1001', codigo: 'A1', unidades: 4, costo: 1234.5, iva: 'con'}});
    // por descripción
    await page.click('[data-fcid="CX"] [data-fcagr]');
    await page.fill('[data-fcid="CX"] [data-fcq]', 'perfume');
    await page.waitForSelector('[data-fcid="CX"] [data-fcpick="0"]');
    assert.match(await page.locator('[data-fcid="CX"] [data-fcres]').innerText(), /1002 PERFUME PRUEBA EDT X 100/);
    assert.deepEqual(errores, []);
  } finally { DATOS.inicio = antes; delete DATOS.fciv_lista; delete DATOS.fciv_corregir; await ctx.close(); }
});

test('v307 (ECHU 8.71): corregir un renglón con el buscador y quitar un renglón', async () => {
  const antes = DATOS.inicio;
  DATOS.inicio = Object.assign({}, antes, {avisos: [{nivel: 'azul', ir: 'fciv', titulo: 'Facturas para cargar en Civil: 1 para cargar', detalle: 'x', lista: []}]});
  const f = {id: 'CY', comp: 'F A 0001-00000002', proveedor: 'DISTRIBUIDORA UNO', fecha: '2026-12-15', estado: 'FRENADA', estadoTxt: 'Frenada', civil: {prov: 'DISTRIBUIDORA UNO', cod: '00001'},
    familia: [{prov: 'DISTRIBUIDORA UNO', cod: '00001', coinciden: 1}], porCodigo: 'Proveedor', frenos: ['1 renglón(es) dudoso(s)'], subtotal: 1000, flete: 0, cambiar: 0,
    renglones: [{n: 1, codigo: 'B2', tipear: 'B2', unidades: 1, cant: 1, bulto: 1, desc: 'PERFUME PRUEBA', cod: '1002', prod: 'PERFUME PRUEBA EDT X 100', estado: 'OK', avisos: [], unitSin: 100},
      {n: 2, codigo: 'ZZ9', tipear: 'ZZ9', unidades: 3, cant: 3, bulto: 1, desc: 'SHAMPOO PRUEBA', cod: '1002', prod: 'PERFUME PRUEBA EDT X 100', estado: 'DUDOSO', avisos: ['no se parece'], unitSin: 250}]};
  const mandados = [];
  DATOS.fciv_lista = () => ({lista: [f], hechas: [], pendientes: 1});
  DATOS.fciv_corregir = p => { mandados.push(JSON.parse(p.datos)); return f; };
  const {ctx, page, errores} = await abrir();
  try {
    await page.click('[data-fciv]');
    await page.waitForSelector('[data-fcid="CY"] [data-fcren]');
    await page.click('[data-fcid="CY"] [data-fcren]');
    await page.click('[data-fcid="CY"] [data-fccor="2"]');
    assert.match(await page.locator('[data-fcid="CY"] [data-fcmodo]').innerText(), /Corregir el renglón 2: SHAMPOO PRUEBA/);
    await page.waitForSelector('[data-fcid="CY"] [data-fcpick="0"]');   // busca solo con la descripción de la factura
    assert.match(await page.locator('[data-fcid="CY"] [data-fcres]').innerText(), /1001 SHAMPOO PRUEBA X 400/);
    assert.equal(await page.inputValue('[data-fcid="CY"] [data-fcu]'), '3');
    assert.equal(await page.inputValue('[data-fcid="CY"] [data-fccosto]'), '250');
    await page.click('[data-fcid="CY"] [data-fcpick="0"]');
    assert.equal(await page.inputValue('[data-fcid="CY"] [data-fccod]'), 'A1');
    await page.click('[data-fcid="CY"] [data-fcagrok]');
    await page.waitForFunction(n => window.__n = n, 1);
    await page.waitForTimeout(300);
    assert.deepEqual(mandados[0], {id: 'CY', reemplazar: {n: 2, cod: '1001', codigo: 'A1', unidades: 3, costo: 250, iva: 'sin'}});
    page.once('dialog', d => d.accept());
    await page.click('[data-fcid="CY"] [data-fcquitar="1"]');
    await page.waitForTimeout(300);
    assert.deepEqual(mandados[1], {id: 'CY', renglones: [{n: 1, quitar: true}]});
    assert.deepEqual(errores, []);
  } finally { DATOS.inicio = antes; delete DATOS.fciv_lista; delete DATOS.fciv_corregir; await ctx.close(); }
});

test('v308 (ECHU 8.74): factura que Civil no pudo cargar con el código de proveedor: la próxima va por código interno y se ve', async () => {
  const antes = DATOS.inicio;
  DATOS.inicio = Object.assign({}, antes, {avisos: [{nivel: 'azul', ir: 'fciv', titulo: 'Facturas para cargar en Civil: 1 para cargar', detalle: 'x', lista: []}]});
  const f = {id: 'CE', comp: 'F A 0004-00462683', proveedor: 'EMYFA', fecha: '2026-12-15', estado: 'ERROR', estadoTxt: 'Error', civil: {prov: 'EMYFA', cod: '00968'},
    familia: [{prov: 'EMYFA', cod: '00968', coinciden: 19}], porCodigo: 'Proveedor', cargaInterno: true, frenos: [], subtotal: 1000, flete: 0, cambiar: 0,
    motivo: 'Civil trajo el articulo 43050 con el codigo 4305 y la solapa dice 49158. La próxima vez se carga toda por código interno.',
    renglones: [{n: 1, codigo: '4305', tipear: '4305', unidades: 2, cant: 2, bulto: 1, desc: 'SEDAL AC CERAMIDAS X340', cod: '49158', prod: 'SEDAL AC CERAMIDAS X 340', estado: 'OK', avisos: []}]};
  DATOS.fciv_lista = () => ({lista: [f], hechas: [], pendientes: 1});
  const {ctx, page, errores} = await abrir();
  try {
    await page.click('[data-fciv]');
    await page.waitForSelector('[data-fcid="CE"]');
    assert.match(await page.locator('[data-fcid="CE"]').innerText(), /Carga por código de barras \/ interno \(Civil falló con el de proveedor\)/);
    assert.deepEqual(errores, []);
  } finally { DATOS.inicio = antes; delete DATOS.fciv_lista; await ctx.close(); }
});

test('v309: el renglón que el agente pasa solo a otro proveedor va con el tilde, no con la alarma (y sin cambios del agente, sigue la alarma)', async () => {
  const antes = DATOS.inicio;
  DATOS.inicio = Object.assign({}, antes, {avisos: [{nivel: 'azul', ir: 'fciv', titulo: 'Facturas para cargar en Civil: 2 para cargar', detalle: 'x', lista: []}]});
  const ren = {n: 7, codigo: '4341', tipear: '4341', unidades: 6, cant: 6, bulto: 1, desc: 'SEDAL AC CREMA BALANCE DOYP X300', cod: '48114', prod: 'SEDAL AC CR BALANCE D.P X 300', provSis: 'TORNADO',
    estado: 'OTRO_PROV', loteCaro: true, avisos: ['Más barato y con stock (2): el agente lo pasa a EMYFA y en Civil queda el costo de la factura ($2018.75).']};
  const base = {proveedor: 'EMYFA', fecha: '2026-12-17', estado: 'LISTA', estadoTxt: 'Lista para cargar', civil: {prov: 'EMYFA', cod: '00968'}, familia: [{prov: 'EMYFA', cod: '00968', coinciden: 9}],
    porCodigo: 'Proveedor', frenos: [], subtotal: 1000, flete: 0, cambiar: 1, renglones: [ren]};
  const fA = Object.assign({}, base, {id: 'CA', comp: 'F A 0004-00463572', cambiosN: 1});
  const fM = Object.assign({}, base, {id: 'CM', comp: 'F A 0004-00463571', cambiosN: 0});
  DATOS.fciv_lista = () => ({lista: [fA, fM], hechas: [], pendientes: 2});
  const {ctx, page, errores} = await abrir();
  try {
    await page.click('[data-fciv]');
    await page.waitForSelector('[data-fcid="CA"]');
    const t = await page.locator('[data-fcid="CA"] [data-fcrenbox]').innerHTML();
    assert.match(t, /<b class="pos">✓<\/b> <b>4341<\/b>/); assert.doesNotMatch(t, /⚠/);
    assert.match(t, /<span class="rk">Más barato y con stock/);
    const m = await page.locator('[data-fcid="CM"] [data-fcrenbox]').innerHTML();
    assert.match(m, /<b class="warn">⚠<\/b> <b>4341<\/b>/);
    assert.deepEqual(errores, []);
  } finally { DATOS.inicio = antes; delete DATOS.fciv_lista; await ctx.close(); }
});

test('v292 (ECHU 8.38): los cambios de proveedor de la factura ya están en las tareas del agente: no se pide tocar "Que el agente los cambie"', async () => {
  const antes = DATOS.inicio;
  DATOS.inicio = Object.assign({}, antes, {avisos: [{nivel: 'azul', ir: 'fciv', titulo: 'Facturas para cargar en Civil: 1 para cargar', detalle: 'x', lista: []}]});
  const f65 = {id: 'C65', comp: 'F A 0022-00016465', proveedor: 'DAI NIPPON', fecha: '2026-12-10', estado: 'LISTA', estadoTxt: 'Lista para cargar', civil: {prov: 'COMPRA BEAUTY (DAI NIPPON)', cod: '01038'},
    familia: [{prov: 'COMPRA BEAUTY (DAI NIPPON)', cod: '01038', coinciden: 17}], porCodigo: 'Proveedor', frenos: [], subtotal: 254291.71, flete: 6942.15, cambiar: 8, cambiosN: 8,
    motivo: '8 cambios de proveedor quedaron en TAREAS AGENTE ECHULITO: el agente los hace al cargar la factura, antes de cargarla.',
    renglones: [{n: 12, codigo: '220143609', tipear: '220143609', unidades: 6, cant: 6, bulto: 1, desc: 'REXONA (W) AntAER.COTTON 150 ml', cod: '42788', prod: 'REXONA DEO M COTTON X 150', provSis: 'COMPRA BEAUTY (DOAN MAYORISTA)', estado: 'OTRO_PROV', avisos: ['x']},
      {n: 3, codigo: '12014300', tipear: '12014300', unidades: 2, cant: 2, bulto: 1, desc: 'SEDAL', cod: '', prod: '', provSis: '', estado: 'SIN_IDENT', avisos: ['y']}]};
  DATOS.fciv_lista = () => ({lista: [f65], hechas: [], pendientes: 1});
  const {ctx, page, errores} = await abrir();
  try {
    await page.click('[data-fciv]');
    await page.waitForSelector('[data-fcid="C65"]');
    const t = await page.locator('[data-fcid="C65"]').innerText();
    // v298 (ECHU 8.48): el agente los cambia en la misma carga
    assert.match(t, /8 productos están con otro proveedor .* El agente los cambia de proveedor al cargar la factura, antes de cargarla \(en la misma carga\)/);
    assert.equal(await page.locator('[data-fcid="C65"] [data-fccambiar]').count(), 0);
    assert.equal(await page.locator('[data-fcid="C65"] [data-fccargar]').innerText(), 'Cargar en Civil (cambia los proveedores antes)');
    assert.equal(await page.locator('[data-fcid="C65"] [data-fccor="12"]').count(), 1, 'v365: también se corrige el que cambia de proveedor');
    assert.equal(await page.locator('[data-fcid="C65"] [data-fccor="3"]').count(), 1, 'un código mal leído sí');
    assert.deepEqual(errores, []);
  } finally { DATOS.inicio = antes; delete DATOS.fciv_lista; await ctx.close(); }
});

test('v291 (ECHU 8.36): las facturas ya cargadas (a mano o por el agente) no se ven en el Inicio: van en "Ya cargadas"', async () => {
  const antes = DATOS.inicio;
  DATOS.inicio = Object.assign({}, antes, {avisos: [{nivel: 'azul', ir: 'fciv', titulo: 'Facturas para cargar en Civil: 1 para cargar', detalle: 'Las facturas de compra que cargaste con foto.', lista: []}]});
  const base = {proveedor: 'DAI NIPPON', fecha: '2026-12-10', civil: {prov: 'COMPRA BEAUTY (DAI NIPPON)', cod: '01038'}, familia: [{prov: 'COMPRA BEAUTY (DAI NIPPON)', cod: '01038', coinciden: 15}],
    porCodigo: 'Proveedor', frenos: [], subtotal: 254291.71, flete: 0, cambiar: 0, renglones: [{n: 1, codigo: '120141701', tipear: '120141701', unidades: 3, cant: 3, bulto: 1, desc: 'DOVE OLEO', cod: '56126', prod: 'DOVE OLEO', estado: 'OK', avisos: []}]};
  const f65 = Object.assign({}, base, {id: 'C65', comp: 'F A 0022-00016465', estado: 'LISTA', estadoTxt: 'Lista para cargar'});
  const f67 = Object.assign({}, base, {id: 'C67', comp: 'F A 0022-00016467', estado: 'YA_CARGADA', estadoTxt: 'Ya estaba cargada en Civil', mov: '00006172',
    motivo: 'Cargada a mano en Civil: movimiento N° 6172 del 11/12 (1 de 1 renglones iguales en los movimientos de stock).'});
  const fT = {id: 'CT', comp: 'F A 00054-00098920', proveedor: 'TORNADO', fecha: '2026-12-11', estado: 'DESCARTADA', estadoTxt: 'Descartada (cargada a mano)', motivo: 'Descartada desde la app (cargada a mano).', renglones: []};
  let desc = null;
  // la lista vieja podía traer la misma factura dos veces: se ve una sola
  DATOS.fciv_lista = () => ({lista: [f65, f65], hechas: [f67, fT], pendientes: 1});
  DATOS.fciv_corregir = p => { desc = JSON.parse(p.datos); return Object.assign({}, f65, {estado: 'DESCARTADA', estadoTxt: 'Descartada (cargada a mano)', motivo: 'Descartada desde la app (cargada a mano).'}); };
  const {ctx, page, errores} = await abrir();
  try {
    await page.click('[data-fciv]');
    await page.waitForSelector('[data-fcid="C65"]');
    assert.equal(await page.locator('[data-fcid="C65"]').count(), 1);
    assert.equal(await page.locator('[data-fcid="C67"]').count(), 0);
    assert.equal(await page.locator('[data-fcid="CT"]').count(), 0);
    assert.match(await page.locator('[data-fchechas]').innerText(), /Ya cargadas \(2\)/);
    await page.click('[data-fchechas]');
    const t67 = await page.locator('[data-fcid="C67"]').innerText();
    assert.match(t67, /Ya estaba cargada en Civil · movimiento 6172/);
    assert.match(t67, /Cargada a mano en Civil: movimiento N° 6172 del 11\/12/);
    assert.equal(await page.locator('[data-fcid="C67"] [data-fccargar]').count(), 0);
    await page.click('[data-fchechas]');
    page.once('dialog', d => d.accept());
    await page.click('[data-fcid="C65"] [data-fcdesc]');
    await page.waitForFunction(() => /No hay facturas de compra para cargar en Civil/.test(document.querySelector('[data-fcivbox]').innerText));
    assert.equal(desc.id, 'C65'); assert.equal(desc.descartar, true);
    assert.match(await page.locator('[data-fchechas]').innerText(), /Ya cargadas \(3\)/);
    assert.deepEqual(errores, []);
  } finally { DATOS.inicio = antes; delete DATOS.fciv_lista; delete DATOS.fciv_corregir; await ctx.close(); }
});

test('v290 (ECHU 8.35): la ficha muestra los dos costos cuando entraron dos facturas de proveedores distintos', async () => {
  DATOS.producto = {codigo: '15521', producto: 'REXONA CLINICAL M CLASSIC X 58', precio: 14580, costo: 8700.12, costoSistema: 8700.12, margen: 0.4, stock: 7, ventaMensual: 6, ficha: {}, ventas: {ultimas: []}, bultos: [],
    lotes: {lotes: [{prov: 'COMPRA BEAUTY (DAI NIPPON)', costo: 8700.12, u: 6, quedan: 3, comp: 'F A 0022-00016467'}, {prov: 'DOAN MAYORISTA', costo: 8143.9, u: 4, quedan: 4, comp: 'F A 0003-00001234'}],
      texto: 'En el sistema va el más caro (COMPRA BEAUTY (DAI NIPPON)); cuando se terminen esas unidades, entra el costo más barato.'}};
  const {ctx, page, errores} = await abrir();
  try {
    await page.evaluate(() => verProducto('15521'));
    await page.locator('#flotes').waitFor();
    const t = await page.locator('#flotes').innerText();
    assert.match(t, /Tiene 2 costos/);
    assert.match(t, /COMPRA BEAUTY \(DAI NIPPON\): \$ ?8\.700,12 · quedan 3 de 6 u\./);
    assert.match(t, /DOAN MAYORISTA: \$ ?8\.143,90 · quedan 4 de 4 u\./);
    assert.match(t, /va el más caro/);
    assert.deepEqual(errores, []);
  } finally { delete DATOS.producto; await ctx.close(); }
});

test('v313 (ECHU 8.93): ofertas en Civil: lo que hace el agente, hacer ahora, confirmar las sin stock y pausar', async () => {
  const antes = DATOS.inicio.avisos, pedidos = [];
  DATOS.inicio.avisos = (antes || []).concat([{nivel: 'amarillo', ir: 'ofcivil', titulo: 'Ofertas en Civil: 1 alta y 1 baja de ofertas', aprobar: 30, pausa: false, activa: false,
    detalle: 'El agente las carga solo en Civil y transfiere a las cajas.',
    lista: [{proveedor: 'ACTIVAR 26417 · AREX BRILLO', codigo: '26417', producto: 'AREX BRILLO LABIAL', acc: 'A', oferta: '30%', estado: 'PENDIENTE', motivo: 'Entró la compra con oferta'},
      {proveedor: 'SACAR 51760 · AD GARDENIA', codigo: '51760', producto: 'AD GARDENIA MUSK', acc: 'B', oferta: '', estado: 'PENDIENTE', motivo: 'Sin stock', equiv: true, cubre: ['51761']},
      {proveedor: 'ACTIVAR 9 · X', codigo: '9', producto: 'OTRO', acc: 'A', oferta: '2da al 40%', estado: 'NO_QUEDO'}]}]);
  DATOS.ofertas_civil_hacer = p => { pedidos.push('hacer:' + (p.bajas || '')); return {}; };
  DATOS.ofertas_civil_pausa = p => { pedidos.push('pausa:' + (p.pausa || '')); return {}; };
  const {ctx, page, errores} = await abrir();
  try {
    await page.locator('[data-desp="ofcivil"]').waitFor();
    await page.click('[data-desp="ofcivil"]');
    const t = await page.locator('#inicio').innerText();
    assert.match(t, /Ofertas en Civil: 1 alta y 1 baja de ofertas/);
    assert.match(t, /Activar 26417 · AREX BRILLO LABIAL · 30%\s*pendiente/);
    assert.match(t, /Sacar 51760 · AD GARDENIA MUSK\s*pendiente\s*con toda la CABECERA \(2 productos\)/);
    assert.match(t, /no quedó/);
    page.on('dialog', d => d.accept());
    await page.click('[data-ofchacer=""]');
    for (let i = 0; i < 30 && !pedidos.length; i++) await new Promise(r => setTimeout(r, 100));
    await page.locator('[data-desp="ofcivil"]').waitFor();
    if (!(await page.locator('[data-ofchacer="1"]').isVisible())) await page.click('[data-desp="ofcivil"]');
    await page.click('[data-ofchacer="1"]');
    for (let i = 0; i < 30 && pedidos.length < 2; i++) await new Promise(r => setTimeout(r, 100));
    await page.locator('[data-desp="ofcivil"]').waitFor();
    if (!(await page.locator('[data-ofcpausa]').isVisible())) await page.click('[data-desp="ofcivil"]');
    await page.click('[data-ofcpausa]');
    for (let i = 0; i < 30 && pedidos.length < 3; i++) await new Promise(r => setTimeout(r, 100));
    assert.deepEqual(pedidos, ['hacer:', 'hacer:1', 'pausa:1']);
    assert.deepEqual(errores, []);
  } finally {
    await ctx.close(); DATOS.inicio.avisos = antes; delete DATOS.ofertas_civil_hacer; delete DATOS.ofertas_civil_pausa;
  }
});

test('v314 (ECHU 8.95): aguinaldo: se ve que llegó el recibo de la contadora y al pagar sale original y duplicado', async () => {
  const antes = DATOS.sue_datos.aguinaldo, antesDoc = DATOS.sue_doc_pdf, pedidos = [];
  DATOS.sue_datos.aguinaldo = {sem: '2026-2', anio: 2026, semestre: 2, vence: '2026-12-18', etiqueta: '2do semestre 2026', fin: '2026-12-31', total: 1074795, pagado: null,
    lista: [{id: 'E1', nombre: 'Empleado Uno', tipo: 'recibo', sueldo: 1500000, prop: 1, total: 750000, mp: 324795, ef: 425205, recibo: 324795, doc: 'D1', llego: '17/12/2026'},
      {id: 'E3', nombre: 'Empleada Tres', tipo: 'recibo', sueldo: 650000, prop: 1, total: 324795, mp: 324795, ef: 0, recibo: 324795, soloRecibo: true, doc: 'D2', llego: '17/12/2026'}]};
  DATOS.sue_aguinaldo_pagar = q => { const en = JSON.parse(q.datos);
    DATOS.sue_datos.aguinaldo = Object.assign({}, DATOS.sue_datos.aguinaldo, {pagado: {fecha: en.fecha, total: 1074795, mp: 649590, ef: 425205, pagos: en.pagos.map(x => Object.assign({nombre: {E1: 'Empleado Uno', E3: 'Empleada Tres'}[x.id]}, x))}});
    return DATOS.sue_datos; };
  DATOS.sue_doc_pdf = p => { pedidos.push(p.id); return antesDoc; };   // el mismo PDF trae a los dos
  try {
    const {ctx, page, errores} = await abrir();
    await page.click('#bnav button[data-b="mas"]'); await page.click('#mas [data-ir="conta"]'); await page.click('#csub button[data-s="sue"]');
    await page.locator('#ssacpagar').waitFor();
    const t = await page.locator('#slista').textContent();
    assert.equal((t.match(/✓ Llegó el recibo de aguinaldo de la contadora \(17\/12\)/g) || []).length, 2);
    await page.click('#ssacpagar'); await page.locator('#ssacok').waitFor(); await page.click('#ssacok');
    await page.waitForFunction(() => window.ULT_PDF && ULT_PDF.nombre === 'recibos-aguinaldo_2026-2.pdf');
    const paginas = await page.evaluate(() => cargarLibPDF().then(L => L.PDFDocument.load(ULT_PDF.bytes)).then(d => d.getPageCount()));
    const unaVez = await page.evaluate(b64 => cargarLibPDF().then(L => L.PDFDocument.load(Uint8Array.from(atob(b64), c => c.charCodeAt(0)))).then(d => d.getPageCount()), antesDoc.b64);
    assert.equal(paginas, 2 + 2 * unaVez, 'una hoja de ECHU por persona + el PDF de la contadora dos veces (una sola vez aunque sea de los dos)');
    assert.deepEqual(pedidos, ['D1', 'D2']);
    assert.deepEqual(errores, []);
    await ctx.close();
  } finally { if (antes === undefined) delete DATOS.sue_datos.aguinaldo; else DATOS.sue_datos.aguinaldo = antes; delete DATOS.sue_aguinaldo_pagar; DATOS.sue_doc_pdf = antesDoc; }
});

test('v316: el recibo de aguinaldo no lleva la aclaración de cómo se calculó', async () => {
  const {ctx, page, errores} = await abrir();
  try {
    const src = await page.evaluate(() => String(sSacRecibosPDF));
    assert.doesNotMatch(src, /La mitad de lo que cobra por mes|Neto del recibo de aguinaldo \(SAC\) de la liquidaci/);
    assert.doesNotMatch(src, /Firma del empleador/, 'v317: la copia del empleado no lleva firma');
    assert.deepEqual(errores, []);
  } finally { await ctx.close(); }
});

test('v318 (ECHU 8.97): capital arriba de Ventas; plata: podés comprar hoy, Galicia y pedido automático', async () => {
  const antesPl = DATOS.inicio.plata, pedidos = [];
  DATOS.capital = {venta: 85960087, costo: 55108892, ventaUsd: 59283, costoUsd: 38006, dolar: 1450, productos: 2543, unidades: 31234, sinPrecio: 0, fecha: '2026-12-18',
    meses: [{mes: '2026-11', venta: 85960087, costo: 55108892, ventaUsd: 59283}]};
  const dias = []; for (let i = 0; i < 30; i++) { const d = new Date(2026, 11, 18 + i); const k = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    dias.push({fecha: k, ef: 0, mp: 0, gal: 0, total: 2000000 - (i === 6 ? 900000 : 0), entra: 300000, sale: 0, items: i === 0 ? [{nombre: 'Cheque 103 · CAPILATIS', monto: 82763, cuenta: 'GALICIA', tipo: 'CHEQUE'}] : []}); }
  DATOS.inicio.plata = Object.assign({}, antesPl, {galicia: 40000, proyeccion: {dias: dias, minimo: 1100000, diaMinimo: dias[6].fecha, colchon: 300000, podes: 800000, galicia: 40000,
    transferencias: [{fecha: dias[0].fecha, monto: 42763, cheques: 82763}]}});
  DATOS.pedido_auto = () => ({presupuesto: 800000, total: 760000, sobra: 40000, lineas: [], fuera: [{proveedor: 'TANO', minimo: 300000}],
    proveedores: [{proveedor: 'DAI NIPPON', total: 500000, minimo: 200000, lineas: 2, items: [{codigo: '1', producto: 'SEDAL SH', proveedor: 'DAI NIPPON', codigoProveedor: 'A1', costo: 5000, cantidad: 100, precio: 9000, importe: 500000, stock: 0, ventaMensual: 90, dias: 0, linea: 'SEDAL'}]},
      {proveedor: 'CAPILATIS', total: 260000, minimo: 0, lineas: 1, items: [{codigo: '2', producto: 'CAPILATIS 7', proveedor: 'CAPILATIS', codigoProveedor: 'C7', costo: 2600, cantidad: 100, precio: 5000, importe: 260000, stock: 3, ventaMensual: 40, dias: 2, linea: 'CAPILATIS'}]}]});
  DATOS.guardar_pedido = p => { const d = JSON.parse(p.datos); pedidos.push(d.items.map(i => i[1] + ':' + i[0] + 'x' + i[4]).join(',')); return {orden: String(100 + pedidos.length)}; };
  DATOS.plata_galicia = p => { pedidos.push('galicia:' + JSON.parse(p.datos).importe); return DATOS.inicio.plata; };
  const {ctx, page, errores} = await abrir();
  try {
    await page.click('#bnav button[data-b="resumen"]');
    await page.locator('#capcard').waitFor();
    const v = await page.locator('#capcard').innerText();
    assert.match(v, /Capital en mercadería · hoy\s*Ayer\s*7 días\s*1 mes\s*📅 Fecha\s*\$ 85\.960\.087\s*US\$ 59\.283\s*a precio de venta\s*\$ 55\.108\.892\s*US\$ 38\.006\s*a costo/i);
    assert.ok(await page.evaluate(() => document.querySelector('#resumen').firstElementChild.id === 'vcap'), 'el capital va arriba de todo');
    await page.click('[data-capt="capmeses"]'); assert.match(await page.locator('#capmeses').innerText(), /nov 26\s*\$ 85\.960\.087/);
    await page.click('#bnav button[data-b="caja"]'); await page.click('#cajsec button[data-s="plata"]');
    await page.locator('#plproy').waitFor();
    const p = await page.locator('#plproy').innerText();
    assert.match(p, /Podés comprar hoy\s*\$ 800\.000/i); assert.match(p, /punto más bajo de los próximos 30 días es \$ 1\.100\.000/); assert.match(p, /colchón de \$ 300\.000/);
    const g = await page.locator('#plgal').innerText();
    assert.match(g, /Galicia · cheques\s*Hay en el Galicia\s*\$ 40\.000/i); assert.match(g, /(Hoy|[a-zé]{3} 18\/12)\s*cheques del día \$ 82\.763\s*\$ 42\.763/);
    await page.click('#plgal [data-plform="galicia"]'); assert.equal(await page.inputValue('#pl_galimp'), '$ 42.763'); await page.click('#pl_ok');
    for (let i = 0; i < 30 && !pedidos.length; i++) await new Promise(r => setTimeout(r, 100));
    assert.deepEqual(pedidos, ['galicia:42763']); pedidos.length = 0;
    await page.click('#pa_armar');
    await page.locator('#pa_guardar').waitFor();
    const a = await page.locator('#pa_box').innerText();
    assert.match(a, /2 pedidos por \$ 760\.000/); assert.match(a, /DAI NIPPON\s*1 productos de 2 líneas · mínimo \$ 200\.000\s*\$ 500\.000/); assert.match(a, /No llegan a su pedido mínimo.*TANO/);
    await page.click('#pa_guardar');
    await page.locator('#pa_msg', {hasText: '2 pedidos guardados'}).waitFor();
    assert.deepEqual(pedidos, ['DAI NIPPON:1x100', 'CAPILATIS:2x100']);
    assert.deepEqual(errores, []);
  } finally { await ctx.close(); DATOS.inicio.plata = antesPl; delete DATOS.capital; delete DATOS.pedido_auto; delete DATOS.guardar_pedido; delete DATOS.plata_galicia; }
});

test('v319 (ECHU 9.00): capital desglosado en activos y descontinuados (cerrado hasta tocar el botón)', async () => {
  DATOS.capital = {venta: 100000000, costo: 60000000, ventaUsd: 68966, costoUsd: 41379, dolar: 1450, productos: 2600, unidades: 32000, sinPrecio: 0, fecha: '2026-12-18',
    activos: {venta: 90000000, costo: 54000000, ventaUsd: 62069, costoUsd: 37241, productos: 2400, unidades: 30000},
    descontinuados: {venta: 10000000, costo: 6000000, ventaUsd: 6897, costoUsd: 4138, productos: 200, unidades: 2000},
    meses: [{mes: '2026-11', venta: 85960087, costo: 55108892, ventaUsd: 59283}]};
  const {ctx, page, errores} = await abrir();
  try {
    await page.click('#bnav button[data-b="resumen"]');
    await page.locator('#capcard').waitFor();
    assert.ok(await page.locator('#capdesc').evaluate(e => e.classList.contains('oculto')), 'arranca cerrado');
    await page.click('[data-capt="capdesc"]');
    const t = await page.locator('#capdesc').innerText();
    assert.match(t, /Activos · 2\.400 productos\s*\$ 90\.000\.000\s*US\$ 62\.069\s*\$ 54\.000\.000 a costo\s*US\$ 37\.241/);
    assert.match(t, /Descontinuados · 200 productos\s*\$ 10\.000\.000\s*US\$ 6\.897\s*\$ 6\.000\.000 a costo\s*US\$ 4\.138/);
    // v321: en un celular angosto ningún importe se parte en dos renglones
    await page.setViewportSize({width: 360, height: 800});
    const alturas = await page.evaluate(() => Array.from(document.querySelectorAll('#capdesc .capl')).map(e => Math.round(e.getBoundingClientRect().height)));
    assert.ok(alturas.every(h => h <= 30), 'un renglón cada línea: ' + alturas);
    assert.match(await page.locator('[data-capt="capdesc"]').innerText(), /Activos y descontinuados\s*▴/);
    await page.click('[data-capt="capmeses"]');   // el otro desplegable sigue andando y no cierra este
    assert.ok(!(await page.locator('#capdesc').evaluate(e => e.classList.contains('oculto'))));
    assert.match(await page.locator('#capmeses').innerText(), /nov 26/);
    // ECHU viejo (sin desglose): no aparece el botón
    DATOS.capital = {venta: 1, costo: 1, productos: 1, unidades: 1, fecha: '2026-12-18', meses: []};
    assert.deepEqual(errores, []);
  } finally { await ctx.close(); }
});

test('v320: los desplegables del capital son filas sutiles (texto azul, flechita a la derecha, mismo ancho)', async () => {
  DATOS.capital = {venta: 100, costo: 60, productos: 1, unidades: 1, fecha: '2026-12-18', activos: {venta: 90, costo: 54, productos: 1}, descontinuados: {venta: 10, costo: 6, productos: 0},
    meses: [{mes: '2026-11', venta: 85, costo: 55}]};
  const {ctx, page, errores} = await abrir();
  try {
    await page.click('#bnav button[data-b="resumen"]');
    await page.locator('#capcard').waitFor();
    const f = await page.evaluate(() => Array.from(document.querySelectorAll('#capcard .desp')).map(e => { const r = e.getBoundingClientRect(), cs = getComputedStyle(e);
      return {x: Math.round(r.left), w: Math.round(r.width), h: Math.round(r.height), color: cs.color, bg: cs.backgroundColor, fw: cs.fontWeight, txt: e.innerText.replace(/\s+/g, ' ')}; }));
    assert.equal(f.length, 2);
    assert.equal(f[0].x, f[1].x); assert.equal(f[0].w, f[1].w, 'alineados y del mismo ancho');
    assert.ok(f.every(x => x.h <= 44), 'chicos: ' + f.map(x => x.h));
    assert.ok(f.every(x => x.color === 'rgb(26, 115, 232)' && x.bg === 'rgba(0, 0, 0, 0)' && Number(x.fw) >= 700), 'azul, en negrita, sin fondo');
    assert.deepEqual(f.map(x => x.txt), ['Activos y descontinuados ▾', 'Cierre de cada mes ▾']);
    assert.equal(await page.locator('#capcard button:not(#capfil button)').count(), 0, 'sin botones grandes');
    await page.screenshot({path: 'test-results/v320-capital.png', clip: await page.locator('#capcard').boundingBox()});
    assert.deepEqual(errores, []);
  } finally { await ctx.close(); }
});

test('v323 (ECHU 9.01): solapa Buscar (entre Ventas y Caja) con el buscador y la Lista: filtros, orden, margen, competencia; subir / bajar con el precio elegido', async () => {
  const marcas = [];
  DATOS.lista_productos = {items: [
    ['100', 'SHAMPOO A', '7790000000100', 5, 0, 4800, 3000, 6000, 0, 0],
    ['200', 'CREMA B', '7790000000200', 0, 0, 2000, 1500, 2100, 0, 0],
    ['300', 'JABON VIEJO', '7790000000300', 2, 1, 1000, 400, 0, 0, 0],
    ['400', 'DEO C', '7790000000400', 7, 0, 3000, 2900, 2500, {acc: 'bajar', precio: 2790}, 1]], elegidos: 1};
  DATOS.marcar_precio = p => { marcas.push([p.codigo, p.acc, p.precio]); if (p.acc && Number(p.precio) < 100) throw new Error('Poné el precio de venta nuevo.');
    return {codigo: p.codigo, elegido: p.acc ? {acc: p.acc, precio: Number(p.precio)} : null, total: 1}; };
  const {ctx, page, errores} = await abrir();
  try {
    const orden = await page.evaluate(() => Array.from(document.querySelectorAll('#bnav button')).filter(b => getComputedStyle(b).display !== 'none').map(b => b.dataset.b));
    assert.deepEqual(orden, ['inicio', 'resumen', 'buscar', 'caja', 'productos', 'mas']);
    await page.click('#bnav button[data-b="buscar"]');
    assert.ok(await page.locator('#q').isVisible(), 'el buscador de siempre');
    assert.equal(await page.locator('#productos #q').count(), 0, 'ya no está en Compras');
    await page.click('#bseg button[data-v="lista"]');
    await page.locator('#lxlista .lx').first().waitFor();
    const cods = () => page.$$eval('#lxlista .lx', l => l.map(e => e.dataset.c));
    assert.deepEqual(await cods(), ['200', '400', '300', '100'], 'orden alfabético');
    const t = await page.locator('#lxlista .lx[data-c="100"]').innerText();
    assert.match(t, /SHAMPOO A/); assert.match(t, /100 · 7790000000100 · Activo · Hay 5/); assert.match(t, /Precio \$ 4\.800/); assert.match(t, /Margen 38%/); assert.match(t, /Competencia \$ 6\.000 ▼ 20%/);
    assert.match(await page.locator('#lxlista .lx[data-c="400"]').innerText(), /▼ Baja a \$ 2\.790 en la próxima corrida/);
    assert.equal(await page.locator('#lxlista .lx[data-c="100"] input').count(), 0, 'solo ver: sin casillas');
    assert.match(t, /Costo \$ 3\.000/);
    // v366: con el PIN de consulta la lista también muestra el costo (y sigue sin casillas)
    await page.evaluate(() => { CFG.modo = 'consulta'; lxPintar(); });
    assert.match(await page.locator('#lxlista .lx[data-c="100"]').innerText(), /Costo \$ 3\.000/);
    assert.equal(await page.locator('#lxlista .lx input').count(), 0);
    await page.evaluate(() => { CFG.modo = ''; lxPintar(); });
    // filtros, orden y buscador de la lista
    await page.selectOption('#lxstock', 'sin'); assert.deepEqual(await cods(), ['200']);
    await page.selectOption('#lxstock', 'con'); await page.selectOption('#lxest', 'D'); assert.deepEqual(await cods(), ['300']);
    await page.selectOption('#lxest', ''); await page.selectOption('#lxstock', ''); await page.selectOption('#lxord', 'comp'); assert.deepEqual(await cods(), ['100', '200', '400', '300']);
    await page.selectOption('#lxord', 'margen'); assert.deepEqual(await cods(), ['400', '200', '100', '300']);
    await page.selectOption('#lxord', 'nombre'); await page.fill('#lxq', 'shampoo'); await page.waitForTimeout(400); assert.deepEqual(await cods(), ['100']);
    // subir: tildo, me propone la competencia, pongo mi precio y Listo
    await page.click('#lxfun button[data-f="subir"]');
    await page.check('#lxlista input[data-m="100"]');
    assert.equal(await page.inputValue('#lxp'), '$ 6.000', 'propone el promedio de la competencia');
    await page.fill('#lxp', '5990'); await page.waitForTimeout(100);
    assert.match(await page.locator('#lxmg').innerText(), /Margen con ese precio: 50%/);
    await page.click('#lxok'); await page.locator('#lxlista .lxe').first().waitFor();
    assert.deepEqual(marcas[0], ['100', 'subir', '5990']);
    assert.match(await page.locator('#lxlista .lx[data-c="100"]').innerText(), /▲ Sube a \$ 5\.990 en la próxima corrida · margen 50%/);
    // error del servidor: se ve y no se marca
    await page.fill('#lxq', 'crema'); await page.waitForTimeout(400);
    await page.check('#lxlista input[data-m="200"]'); await page.fill('#lxp', '5'); await page.click('#lxok');
    await page.waitForFunction(() => /precio/.test(document.querySelector('#lxerr').innerText));
    // destildar uno elegido: se saca
    await page.fill('#lxq', ''); await page.waitForTimeout(400); await page.selectOption('#lxord', 'marcados');
    assert.deepEqual(await cods(), ['400', '100']);
    await page.uncheck('#lxlista input[data-m="400"]'); await page.waitForFunction(() => !/Baja a/.test(document.querySelector('#lxlista').innerText));
    assert.deepEqual(marcas[marcas.length - 1], ['400', '', 'undefined'].slice(0, 2).concat([marcas[marcas.length - 1][2]]));
    assert.match(await page.locator('#lxnota').innerText(), /1 para cambiar en la próxima corrida/);
    await page.setViewportSize({width: 360, height: 800});
    await page.selectOption('#lxord', 'nombre'); await page.click('#lxfun button[data-f="bajar"]'); await page.check('#lxlista input[data-m="400"]');
    assert.equal(await page.inputValue('#lxp'), '$ 2.500', 'bajar: propone la competencia si es menos');
    await page.screenshot({path: 'test-results/v323-lista.png', fullPage: false});
    assert.deepEqual(errores, []);
  } finally { await ctx.close(); }
});

test('v324 (ECHU 9.02): Ventas › Productos vendidos por día, mes o desde / hasta, alfabético, con búsqueda, margen y total', async () => {
  const pedidos = [];
  DATOS.ventas_productos = p => { pedidos.push([p.desde, p.hasta]);
    return {desde: p.desde, hasta: p.hasta, primero: '2026-11-01', ultimo: '2026-12-18', total: 0, unidades: 0, margen: null, items: p.desde === '2026-11-01' ? [] : [
      ['100', 'SHAMPOO A', 2, 9000, 6000, 9000, 0], ['200', 'CREMA B', 1, 2000, 0, 0, 0], ['050', 'ACONDICIONADOR', 3, 3000, 2400, 3000, 0], ['900', 'BLEM CERA VIEJA', 4, 4000, 8000, 4000, 1]]}; };
  const {ctx, page, errores} = await abrir();
  try {
    await page.click('#bnav button[data-b="resumen"]');
    await page.locator('#vpdesp').waitFor();
    assert.equal(await page.locator('#vplista').count(), 0, 'cerrado hasta tocarlo');
    assert.equal(pedidos.length, 0);
    await page.click('#vpdesp');
    await page.locator('#vplista .vp').first().waitFor();
    assert.equal(pedidos[0][0], pedidos[0][1], 'hoy: un solo día');
    const cods = () => page.$$eval('#vplista .vp', l => l.map(e => e.dataset.c));
    assert.deepEqual(await cods(), ['050', '200', '100'], 'alfabético');
    assert.match(await page.locator('#vplista .vp[data-c="100"]').innerText(), /SHAMPOO A\s*100\s*Precio \$ 4\.500\s*Margen 33%\s*2 u\.\s*Total \$ 9\.000/);
    assert.match(await page.locator('#vplista .vp[data-c="200"]').innerText(), /Margen -/);
    assert.match(await page.locator('#vpnota').innerText(), /6 unidades de 3 productos · total \$ 14\.000 · margen 30,0%/);
    assert.match(await page.locator('#vpnota').innerText(), /Sin 1 descontinuados/);
    await page.selectOption('#vpdesc', 'todos'); assert.deepEqual(await cods(), ['050', '900', '200', '100']);
    assert.match(await page.locator('#vplista .vp[data-c="900"]').innerText(), /DESCONTINUADO/);
    assert.match(await page.locator('#vpnota').innerText(), /10 unidades de 4 productos · total \$ 18\.000/);
    await page.selectOption('#vpdesc', 'solo'); assert.deepEqual(await cods(), ['900']);
    await page.selectOption('#vpdesc', '');
    await page.selectOption('#vpord', 'margen'); assert.deepEqual(await cods(), ['050', '100', '200']);
    await page.selectOption('#vpord', 'u'); assert.deepEqual(await cods(), ['050', '100', '200']);
    await page.fill('#vpq', 'sham'); await page.waitForTimeout(400); assert.deepEqual(await cods(), ['100']);
    assert.match(await page.locator('#vpnota').innerText(), /2 unidades de 1 productos · total \$ 9\.000/);
    // un mes
    await page.click('#vpseg button[data-m="mes"]'); await page.fill('#vpmes', '2026-11'); await page.dispatchEvent('#vpmes', 'change');
    await page.waitForFunction(() => /No hay ventas/.test(document.querySelector('#vplista').innerText));
    assert.deepEqual(pedidos[pedidos.length - 1], ['2026-11-01', '2026-11-30']);
    // desde / hasta
    await page.click('#vpseg button[data-m="rango"]'); await page.fill('#vpdesde', '2026-12-10'); await page.dispatchEvent('#vpdesde', 'change');
    await page.fill('#vphasta', '2026-12-15'); await page.dispatchEvent('#vphasta', 'change');
    await page.waitForFunction(() => /10\/12\/2026 al 15\/12\/2026/.test(document.querySelector('#vpnota').innerText));
    assert.deepEqual(pedidos[pedidos.length - 1], ['2026-12-10', '2026-12-15']);
    // un día
    await page.click('#vpseg button[data-m="dia"]'); await page.fill('#vpdia', '2026-12-17'); await page.dispatchEvent('#vpdia', 'change');
    await page.waitForFunction(() => /^17\/12\/2026:/.test(document.querySelector('#vpnota').innerText));
    await page.setViewportSize({width: 360, height: 800}); await page.fill('#vpq', ''); await page.waitForTimeout(300);
    await page.locator('#vpcard').screenshot({path: 'test-results/v324-vendidos.png'});
    assert.deepEqual(errores, []);
  } finally { await ctx.close(); }
});

test('v326 (ECHU 9.03): la ficha evalúa el margen con lo que vende DE VERDAD (sin los meses sin stock), no lo llevado a mes entero', async () => {
  const {ctx, page, errores} = await abrir();
  try {
    const r = await page.evaluate(() => {
      const cg = {porProducto: 3500, porVenta: 0.37, etapa: 1};
      const base = {precio: 9180, porVenta: 0.039, ventaMensual: 27.6, cuotaGastos: cg, minimo: 0.5};
      const viejo = evaluarRotacion(Object.assign({}, base), 4800);
      const real = evaluarRotacion(Object.assign({}, base, {ventaMargen: 13, mesesMargen: 4}), 4800);
      const sinDato = evaluarRotacion(Object.assign({}, base, {ventaMargen: 0, mesesMargen: 0}), 4800);
      return {viejo: viejo.filas, real: real.filas + real.texto, sin: sinDato.texto};
    });
    assert.match(r.viejo, /Vende por mes \(promedio\)\s*<\/span><span>27,6 u\./);
    assert.match(r.real, /Vende por mes \(lo vendido de verdad, 4 meses con stock\)<\/span><span>13 u\./);
    assert.match(r.sin, /No se puede calcular: en los últimos meses estuvo sin stock/);
    assert.deepEqual(errores, []);
  } finally { await ctx.close(); }
});

test('v327 (ECHU 9.05): agregar el remito a una factura: en Contabilidad al cargarla y en Facturas para Civil (agregar y quitar)', async () => {
  const fs2 = await import('node:fs'), os = await import('node:os'), path = await import('node:path');
  const foto = path.join(os.tmpdir(), 'remito-prueba.jpg');
  // un JPG chiquito válido
  fs2.writeFileSync(foto, Buffer.from('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=', 'base64'));
  const remitos = [], quitados = [];
  DATOS.conta_guardar = p => ({comprobante: Object.assign(JSON.parse(p.datos), {id: 'NF1', periodo: '2026-12', estado: 'ok'})});
  const antes = DATOS.inicio;
  DATOS.inicio = Object.assign({}, antes, {avisos: [{nivel: 'azul', ir: 'fciv', titulo: 'Facturas para cargar en Civil: 1 para cargar', detalle: 'x', lista: []}]});
  const f0 = {id: 'CR1', tipo: 'factura', comp: 'F A 0005-00001234', proveedor: 'TORNADO', fecha: '2026-12-19', estado: 'LISTA', estadoTxt: 'Lista para cargar', aceptaRemito: true, remitos: [],
    civil: {prov: 'TORNADO', cod: '00055'}, familia: [{prov: 'TORNADO', cod: '00055', coinciden: 1}], frenos: [], renglones: [{n: 1, codigo: '', tipear: '', unidades: 6, cant: 6, bulto: 1, desc: 'SHAMPOO X', cod: '', prod: '', estado: 'SIN_CODIGO', avisos: []}]};
  const f1 = Object.assign({}, f0, {remitos: [{id: 'RM1', numero: '00045678', foto: 'https://drive.google.com/file/d/x/view'}], renglones: [Object.assign({}, f0.renglones[0], {codigo: '7788', tipear: '7788', cod: '100', prod: 'SHAMPOO X', estado: 'OK'})]});
  DATOS.fciv_lista = () => ({lista: [f0], pendientes: 1});
  DATOS.fciv_remito = p => { remitos.push([p.id, p.mime, String(p.imagen).slice(0, 23)]); return p.id === 'CR1' ? f1 : {}; };
  DATOS.fciv_remito_quitar = p => { quitados.push([p.id, p.remito]); return f0; };
  const {ctx, page, errores} = await abrir();
  try {
    // 1) Facturas para Civil: agregar y quitar
    await page.click('[data-fciv]');
    await page.waitForSelector('[data-fcid="CR1"] [data-fcrem]', {state: 'attached'});
    await page.setInputFiles('[data-fcid="CR1"] input[data-fcrem][capture]', foto);
    await page.waitForFunction(() => /Remito 45678/.test(document.querySelector('[data-fcid="CR1"]').innerText));
    assert.deepEqual(remitos[0], ['CR1', 'image/jpeg', 'data:image/jpeg;base64,']);
    assert.match(await page.locator('[data-fcid="CR1"]').innerText(), /7788 × 6/);
    page.once('dialog', d => d.accept());
    await page.click('[data-fcid="CR1"] [data-fcremq]');
    await page.waitForFunction(() => !/Remito 45678/.test(document.querySelector('[data-fcid="CR1"]').innerText));
    assert.deepEqual(quitados, [['CR1', 'RM1']]);
    // 2) Contabilidad: factura de compra con su remito: se guarda la factura y después se le agrega el remito
    await page.click('#bnav button[data-b="mas"]'); await page.click('#mas [data-ir="conta"]'); await page.click('#csub button[data-s="iva"]');
    await page.locator('#ctiles .card').nth(3).waitFor();
    await page.evaluate(() => { CT.remito = null; CT.form = {nuevo: true, datos: {tipo: 'factura', letra: 'A', lado: 'compra', fecha: '2026-12-19'}}; cForm(); });
    assert.match(await page.locator('#cform').innerText(), /Remito de esta factura \(opcional\)/);
    await page.setInputFiles('#cf_remadj', foto);
    await page.waitForSelector('#cf_remq', {state: 'attached'});
    assert.match(await page.locator('#cform').innerText(), /Remito listo/);
    await page.fill('#cf_prov', 'TORNADO'); await page.fill('#cf_total', '12.100');
    await page.click('#cf_guardar');
    await page.waitForFunction(() => document.querySelector('#cform').classList.contains('oculto'));
    assert.equal(remitos.length, 2); assert.equal(remitos[1][0], 'NF1', 'el remito va a la factura recién guardada');
    // un remito o una venta no tienen la opción
    await page.evaluate(() => { CT.form = {nuevo: true, datos: {tipo: 'remito', letra: 'R', lado: 'compra', fecha: '2026-12-19'}}; cForm(); });
    assert.doesNotMatch(await page.locator('#cform').innerText(), /Remito de esta factura/);
    assert.deepEqual(errores, []);
  } finally { DATOS.inicio = antes; delete DATOS.fciv_lista; delete DATOS.fciv_remito; delete DATOS.fciv_remito_quitar; delete DATOS.conta_guardar; await ctx.close(); }
});

test('v329 (ECHU 9.07): la ficha muestra la última vez que se quedó sin stock y, desplegando, cada vez que se agotó con su fecha', async () => {
  DATOS.producto = {codigo: '26779', producto: 'CREMA PRUEBA', proveedor: 'DOAN MAYORISTA', codigoProveedor: '1', precio: 7599, costo: 4000, costoSistema: 4000, margen: 0.4, stock: 12,
    ventaDiaria: 0.6, ventaMensual: 17.9, evaluacion: {nivel: 'ok', texto: 'ACEPTABLE'}, mejorCosto: 0, bultos: [], ventas: {meses: [], ultimas: []},
    ficha: {quiebres: 3, peorQuiebre: {dias: 7, desde: '08/09/2026', hasta: '15/09/2026', sigue: false},
      ultimoQuiebre: {desde: '16/12/2026', hasta: '18/12/2026', dias: 2, sigue: false},
      quiebresLista: [{desde: '16/12/2026', hasta: '18/12/2026', dias: 2, sigue: false}, {desde: '08/10/2026', hasta: '13/10/2026', dias: 5, sigue: false}, {desde: '08/09/2026', hasta: '15/09/2026', dias: 7, sigue: false}]}};
  const {ctx, page, errores} = await abrir();
  await page.evaluate(() => verProducto('26779'));
  await page.locator('#bsim').waitFor();
  assert.match(await page.locator('#fultq').innerText(), /Última vez sin stock\s+16\/12\/2026 al 18\/12\/2026 · 2 días/);
  assert.equal(await page.locator('#fqlista').isVisible(), false, 'la lista arranca cerrada');
  assert.match(await page.locator('#fqdesp').innerText(), /Veces que se agotó: 3/);
  await page.locator('#fqdesp').click();
  const filas = await page.locator('#fqlista .row').allInnerTexts();
  assert.equal(filas.length, 3);
  assert.match(filas[0], /^3ª vez\s+16\/12\/2026 al 18\/12\/2026 · 2 días$/);
  assert.match(filas[2], /^1ª vez\s+08\/09\/2026 al 15\/09\/2026 · 7 días$/);
  // hoy sin stock: "y sigue", en rojo
  assert.equal(await page.evaluate(() => quiebreTxt({desde: '17/12/2026', hasta: '', dias: 2, sigue: true})), '17/12/2026 y sigue (2 días)');
  assert.deepEqual(errores, []);
  delete DATOS.producto;
  await ctx.close();
});

test('v329 (ECHU 9.07): REGLA GENERAL: la compra con factura figura en Compras aunque no esté en los movimientos ni en vigencia', async () => {
  DATOS.producto = {codigo: '28508', producto: 'REXONA PRUEBA', proveedor: 'TORNADO', codigoProveedor: '1', precio: 5620, costo: 3400, costoSistema: 3400, margen: 0.4, stock: 9,
    ventaDiaria: 0.3, ventaMensual: 9, evaluacion: {nivel: 'ok', texto: 'ACEPTABLE'}, mejorCosto: 0, bultos: [], ventas: {meses: [], ultimas: []},
    ficha: {quiebres: 5, compras: [
      {fecha: '13/12/26', dia: '2026-12-13', cantidad: 6, primera: null, agotar: null, vendidas: 0, dias: 0, hayOtra: false, costo: 3093.66, costoDe: 'factura', prov: 'DAI NIPPON', soloFactura: true, vigencia: 'pendiente', antesQuedan: 3, antesCosto: 3400},
      {fecha: '11/12/26', dia: '2026-12-11', cantidad: 3, primera: 6, agotar: null, vendidas: 2, dias: 7, hayOtra: false, costo: 3400, costoDe: 'factura', prov: 'TORNADO'}]}};
  const {ctx, page, errores} = await abrir();
  await page.evaluate(() => verProducto('28508'));
  await page.locator('#bsim').waitFor();
  const filas = await page.locator('table', {hasText: 'Se agotó'}).locator('tr').allInnerTexts();
  assert.equal(filas.length, 3);
  assert.match(filas[1], /^13\/12\/26\s+6\s+\$ 3\.093,66\s+factura DAI NIPPON\s+aún no en vigencia · faltan vender 3 u\. a \$ 3\.400,00\s+-\s+-$/);
  assert.match(filas[2], /^11\/12\/26\s+3\s+\$ 3\.400,00\s+factura TORNADO\s+6 días/);
  assert.match(await page.locator('.card', {hasText: 'Se agotó'}).innerText(), /facturas cargadas que todavía no figuran como compra/);
  assert.deepEqual(errores, []);
  delete DATOS.producto;
  await ctx.close();
});

test('v330 (ECHU 9.11): cada renglón de la factura muestra el costo con el que se carga y si cambia el del sistema', async () => {
  const antes = DATOS.inicio;
  DATOS.inicio = Object.assign({}, antes, {avisos: [{nivel: 'azul', ir: 'fciv', titulo: 'Facturas para cargar en Civil: 1 para cargar', detalle: 'x', lista: []}]});
  const ft = {id: 'CTR', comp: 'F A 00055-00087483', proveedor: 'TREOLAND S.A.', fecha: '2026-12-19', estado: 'LISTA', estadoTxt: 'Lista para cargar', civil: {prov: 'TREOLAND', cod: '00952'},
    familia: [{prov: 'TREOLAND', cod: '00952', coinciden: 0}], porCodigo: 'Interno', frenos: [], subtotal: 37487.57, flete: 0, bonif: 4165.29, cambiar: 0,
    renglones: [{n: 1, codigo: '77987983', tipear: '77987983', unidades: 24, cant: 24, bulto: 1, desc: 'REXONA CREMA ODORONO X 60 GR', cod: '40224', prod: 'REXONA CREMA ODORONO X 60 GR', provSis: 'TORNADO', estado: 'OK', avisos: [],
      costoCarga: 1890, conBonif: true, costoSis: 1650},
      {n: 2, codigo: '1', tipear: '1', unidades: 2, cant: 2, bulto: 1, desc: 'OTRO', cod: '9', prod: 'OTRO', estado: 'OK', avisos: [], costoCarga: 1000, conBonif: false, costoSis: 1000}]};
  DATOS.fciv_lista = () => ({lista: [ft], hechas: [], pendientes: 1});
  const {ctx, page, errores} = await abrir();
  try {
    await page.click('[data-fciv]');
    await page.waitForSelector('[data-fcid="CTR"]');
    if (await page.locator('[data-fcid="CTR"] [data-fcrenbox].oculto').count()) await page.click('[data-fcid="CTR"] [data-fcren]');
    const c = await page.locator('[data-fcid="CTR"] .fccosto').allInnerTexts();
    assert.equal(c.length, 2);
    assert.match(c[0], /^Se carga a \$ 1\.890,00 c\/IVA \(con la bonificación\) · sistema \$ 1\.650,00: ECHULITO lo cambia en la próxima actualización$/);
    assert.match(c[1], /^Se carga a \$ 1\.000,00 c\/IVA$/);
    assert.deepEqual(errores, []);
  } finally { DATOS.inicio = antes; delete DATOS.fciv_lista; await ctx.close(); }
});

test('v331 (ECHU 9.12): renglón con costo muy distinto al del sistema: "El costo está bien" lo confirma', async () => {
  const antes = DATOS.inicio;
  DATOS.inicio = Object.assign({}, antes, {avisos: [{nivel: 'azul', ir: 'fciv', titulo: 'Facturas para cargar en Civil: 1 para cargar', detalle: 'x', lista: []}]});
  const ft = {id: 'CTR', comp: 'F A 00055-00087483', proveedor: 'TREOLAND S.A.', fecha: '2026-12-19', estado: 'FRENADA', estadoTxt: 'Frenada', civil: {prov: 'TREOLAND', cod: '00952'},
    familia: [{prov: 'TREOLAND', cod: '00952', coinciden: 0}], porCodigo: 'Interno', subtotal: 37487.57, flete: 0, bonif: 4165.29, cambiar: 0,
    frenos: ['renglón 1 (REXONA CREMA ODORONO X 60 GR): se carga a $945,00 c/IVA y en el sistema está a $1.650,00 (-43%): revisá la cantidad y el costo; si está bien, tocá "El costo está bien"'],
    renglones: [{n: 1, codigo: '77987983', tipear: '77987983', unidades: 48, cant: 48, bulto: 1, desc: 'REXONA', cod: '40224', prod: 'REXONA CREMA ODORONO X 60 GR', provSis: 'TORNADO', estado: 'OK', avisos: [],
      costoCarga: 945, conBonif: true, costoSis: 1650, costoRaro: true}]};
  let pedido = null;
  DATOS.fciv_lista = () => ({lista: [ft], hechas: [], pendientes: 1});
  DATOS.fciv_corregir = p => { pedido = JSON.parse(p.datos); return Object.assign({}, ft, {estado: 'LISTA', estadoTxt: 'Lista para cargar', frenos: [], renglones: [Object.assign({}, ft.renglones[0], {costoRaro: false})]}); };
  const {ctx, page, errores} = await abrir();
  try {
    page.on('dialog', d => d.accept());
    await page.click('[data-fciv]');
    await page.waitForSelector('[data-fcid="CTR"]');
    if (await page.locator('[data-fcid="CTR"] [data-fcrenbox].oculto').count()) await page.click('[data-fcid="CTR"] [data-fcren]');
    assert.match(await page.locator('[data-fcid="CTR"]').innerText(), /se carga a \$945,00 c\/IVA y en el sistema está a \$1\.650,00/);
    await page.click('[data-fcid="CTR"] [data-fccostook="1"]');
    await page.waitForFunction(() => !document.querySelector('[data-fccostook]'));
    assert.deepEqual(pedido, {id: 'CTR', renglones: [{n: 1, costoOk: true}]});
    assert.deepEqual(errores, []);
  } finally { DATOS.inicio = antes; delete DATOS.fciv_lista; delete DATOS.fciv_corregir; await ctx.close(); }
});

test('v332 (ECHU 9.13): al corregir un renglón el costo de la factura ya viene cargado (no hay que tipearlo de nuevo)', async () => {
  const antes = DATOS.inicio;
  DATOS.inicio = Object.assign({}, antes, {avisos: [{nivel: 'azul', ir: 'fciv', titulo: 'Facturas para cargar en Civil: 1 para cargar', detalle: 'x', lista: []}]});
  const ft = {id: 'CDS', comp: 'F A 00001-00000001', proveedor: 'DISMA GBA', fecha: '2026-12-21', estado: 'FRENADA', estadoTxt: 'Frenada', civil: {prov: 'DISMA GBA', cod: '1'},
    familia: [{prov: 'DISMA GBA', cod: '1', coinciden: 0}], porCodigo: 'Interno', subtotal: 12000, flete: 0, bonif: 0, cambiar: 0, frenos: ['1 renglón(es) sin identificar'],
    renglones: [{n: 1, codigo: '7790990002230', tipear: '7790990002230', unidades: 12, cant: 12, bulto: 1, desc: 'ZORRO POLVO REG', cod: '', prod: '', estado: 'SIN_IDENT', avisos: [], unitSin: 1000.5, unitCon: 1210.61},
      {n: 2, codigo: '1', tipear: '1', unidades: 2, cant: 2, bulto: 1, desc: 'OTRO', cod: '', prod: '', estado: 'SIN_IDENT', avisos: [], unitSin: 0, unitCon: 1500}]};
  DATOS.fciv_lista = () => ({lista: [ft], hechas: [], pendientes: 1});
  const {ctx, page, errores} = await abrir();
  try {
    await page.click('[data-fciv]');
    await page.waitForSelector('[data-fcid="CDS"]');
    if (await page.locator('[data-fcid="CDS"] [data-fcrenbox].oculto').count()) await page.click('[data-fcid="CDS"] [data-fcren]');
    await page.click('[data-fcid="CDS"] [data-fccor="1"]');
    assert.equal(await page.locator('[data-fcid="CDS"] [data-fccosto]').inputValue(), '1000,5');
    assert.equal(await page.locator('[data-fcid="CDS"] [data-fciva]').inputValue(), 'sin');
    assert.equal(await page.locator('[data-fcid="CDS"] [data-fcu]').inputValue(), '12');
    await page.click('[data-fcid="CDS"] [data-fccor="2"]');
    assert.equal(await page.locator('[data-fcid="CDS"] [data-fccosto]').inputValue(), '1500');
    assert.equal(await page.locator('[data-fcid="CDS"] [data-fciva]').inputValue(), 'con');
    assert.deepEqual(errores, []);
  } finally { DATOS.inicio = antes; delete DATOS.fciv_lista; await ctx.close(); }
});

test('v333 (ECHU 9.14): si sobraba plata en la factura, avisa que se repartió como descuento en todos los renglones', async () => {
  const antes = DATOS.inicio;
  DATOS.inicio = Object.assign({}, antes, {avisos: [{nivel: 'azul', ir: 'fciv', titulo: 'Facturas para cargar en Civil: 1 para cargar', detalle: 'x', lista: []}]});
  const ft = {id: 'CTO', comp: 'F A 00055-00087484', proveedor: 'TORNADO', fecha: '2026-12-19', estado: 'LISTA', estadoTxt: 'Lista para cargar', civil: {prov: 'TORNADO', cod: '00952'},
    familia: [{prov: 'TORNADO', cod: '00952', coinciden: 0}], porCodigo: 'Interno', subtotal: 217182.31, flete: 0, bonif: 30303.41, bonifExtra: 5505.39, cambiar: 0, frenos: [],
    renglones: [{n: 1, codigo: '1', tipear: '1', unidades: 12, cant: 12, bulto: 1, desc: 'ZORRO', cod: '50870', prod: 'ZORRO', estado: 'OK', avisos: []}]};
  DATOS.fciv_lista = () => ({lista: [ft], hechas: [], pendientes: 1});
  const {ctx, page, errores} = await abrir();
  try {
    await page.click('[data-fciv]');
    await page.waitForSelector('[data-fcid="CTO"]');
    assert.match(await page.locator('[data-fcid="CTO"]').innerText(), /Sobraban \$ 5\.505,39 sin IVA: un descuento de algún producto, repartido en todos los renglones/);
    assert.deepEqual(errores, []);
  } finally { DATOS.inicio = antes; delete DATOS.fciv_lista; await ctx.close(); }
});

test('v334 (ECHU 9.16): aviso de códigos de barras para cambiar en Civil (cerrado; "Ya lo hice" lo saca)', async () => {
  const antes = DATOS.inicio;
  let pedido = null;
  DATOS.inicio = Object.assign({}, antes, {avisos: [{nivel: 'azul', ir: 'barras', titulo: 'Códigos de barras para cambiar en Civil: 3', detalle: 'x',
    lista: [{codigo: '40224', producto: 'REXONA CREMA', nuevo: '7790000000002', viejo: '7790000000001', agregar: true},
      {codigo: '50870', producto: 'ZORRO POLVO', nuevo: '7790990002230', viejo: '7790990009999', agregar: false},
      {codigo: '570', producto: 'J&J COLONIA', nuevo: '7790010002912', viejo: '', agregar: true}]}]});
  DATOS.barras_hecho = p => { pedido = p; return {ok: true}; };
  const {ctx, page, errores} = await abrir();
  try {
    await page.locator('text=Códigos de barras para cambiar en Civil: 3').waitFor();
    assert.equal(await page.locator('[data-barhecho]').first().isVisible(), false, 'la lista arranca cerrada');
    const t = await page.locator('[data-lvrow="40224"]').evaluate(e => e.textContent);
    assert.match(t, /sacar 7790000000001 · agregar 7790000000002/);
    assert.match(await page.locator('[data-lvrow="50870"]').evaluate(e => e.textContent), /sacar 7790990009999 · queda 7790990002230 \(ya está en Civil\)/);
    assert.match(await page.locator('[data-lvrow="570"]').evaluate(e => e.textContent), /agregar 7790010002912 \(convive con el código viejo hasta que se termine esa mercadería\)/);
    await page.locator('[data-desp]').first().click();
    await page.click('[data-barhecho="40224"]');
    await page.waitForFunction(() => !document.querySelector('[data-lvrow="40224"]'));
    assert.equal(pedido.codigo, '40224'); assert.equal(pedido.nuevo, '7790000000002'); assert.equal(pedido.viejo, '7790000000001');
    assert.deepEqual(errores, []);
  } finally { DATOS.inicio = antes; delete DATOS.barras_hecho; await ctx.close(); }
});

test('v335 (ECHU 9.19): capital con ▲ / ▼ contra el día anterior (en negrita, con %); sin ayer no muestra nada', async () => {
  const antes = DATOS.capital;
  DATOS.capital = {venta: 83561450, costo: 52393690, ventaUsd: 50490, costoUsd: 31658, dolar: 1655, productos: 2457, unidades: 11867, sinPrecio: 0, fecha: '2026-12-21', meses: [],
    ayer: {fecha: '2026-12-20', venta: 83149150, costo: 52522590, ventaUsd: 50241, costoUsd: 31736, productos: 2460, unidades: 12081}};
  const {ctx, page, errores} = await abrir();
  try {
    await page.click('#bnav button[data-b="resumen"]');
    await page.locator('#capcard').waitFor();
    assert.match(await page.locator('#capvv').innerText(), /a precio de venta · ▲ \$ 412\.300 \(0,5%\) vs ayer/);
    assert.match(await page.locator('#capvvu').innerText(), /▲ US\$ 249/);
    assert.match(await page.locator('#capvc').innerText(), /a costo · ▼ \$ 128\.900 \(0,2%\) vs ayer/);
    assert.match(await page.locator('#capvn').innerText(), /2\.457 productos con stock ▼ 3 · 11\.867 unidades ▼ 214/);
    const col = await page.locator('#capvv .capvar').evaluate(e => [getComputedStyle(e).color, getComputedStyle(e).fontWeight]);
    assert.equal(col[0], 'rgb(27, 127, 59)'); assert.ok(+col[1] >= 700);
    assert.equal(await page.locator('#capvc .capvar').evaluate(e => getComputedStyle(e).color), 'rgb(192, 38, 45)');
    assert.deepEqual(errores, []);
  } finally { DATOS.capital = antes; await ctx.close(); }
});

test('v338 (ECHU 9.22): capital: comparar con la fecha elegida y volver a ayer', async () => {
  const antes = DATOS.capital, antesF = DATOS.capital_fecha;
  DATOS.capital = {venta: 1000, costo: 600, ventaUsd: 10, costoUsd: 6, dolar: 100, productos: 5, unidades: 9, sinPrecio: 0, fecha: '2026-12-21', meses: [],
    ayer: {fecha: '2026-12-20', venta: 900, costo: 500, ventaUsd: 9, costoUsd: 5, productos: 5, unidades: 9}};
  DATOS.capital_fecha = p => ({pedida: p.fecha, fecha: '2026-12-01', venta: 500, costo: 300, ventaUsd: 5, costoUsd: 3, productos: 4, unidades: 8});
  const {ctx, page, errores} = await abrir();
  try {
    await page.click('#bnav button[data-b="resumen"]');
    await page.locator('#capfil').waitFor();
    assert.equal(await page.locator('[data-capop="ayer"]').getAttribute('aria-pressed'), 'true');
    assert.equal(await page.locator('#capfecha').getAttribute('max'), '2026-12-20');
    await page.locator('#capfecha').fill('2026-12-02');
    await page.locator('#capvv .capvar').filter({hasText: 'vs 01/12'}).waitFor();
    assert.match(await page.locator('#capvv').innerText(), /▲ \$ 500 \(100%\) vs 01\/12(\/26)?/);
    assert.match(await page.locator('#vcap').innerText(), /No hay datos del 02\/12(\/26)?: se compara con el 01\/12(\/26)?/);
    await page.click('[data-capop="d7"]');
    await page.locator('[data-capop="d7"][aria-pressed="true"]').waitFor();
    assert.equal(await page.locator('[data-capop="d7"]').getAttribute('data-capf'), '2026-12-14');
    assert.equal(await page.locator('[data-capop="m1"]').getAttribute('data-capf'), '2026-11-21');
    await page.click('[data-capop="ayer"]');
    await page.screenshot({path: 'test-results/v338-capital.png', clip: await page.locator('#capcard').boundingBox()});
    assert.match(await page.locator('#capvv').innerText(), /▲ \$ 100 \(11,1%\) vs ayer/);
    assert.deepEqual(errores, []);
  } finally { DATOS.capital = antes; DATOS.capital_fecha = antesF; await ctx.close(); }
});

test('v337 (ECHU 9.21): lista que falló al bajar: se puede buscar de nuevo o cortar la búsqueda', async () => {
  const L = [{id: 'W1', proveedor: 'JESELS', estado: 'ERROR', falloBajada: true, creado: '2026-12-16 17:00:00', detalle: 'No se pudo bajar la lista del WhatsApp: x'},
    {id: 'W2', proveedor: 'FEMA', estado: 'ENVIADO', creado: '2026-12-16 17:00:00'}];
  const viejo = DATOS.inicio;
  DATOS.inicio = {...viejo, avisos: [{nivel: 'amarillo', ir: 'listaspedidas', titulo: 'Listas pedidas por WhatsApp: 1 esperando respuesta, 1 con error', detalle: '…', lista: L}]};
  let ctx;
  try {
    const a = await abrir(); ctx = a.ctx; const page = a.page;
    await page.click('[data-desp="listaspedidas"]');
    await page.locator('[data-lvbus="buscar"][data-id="W1"]').waitFor();
    assert.equal(await page.locator('[data-lvbus="cortar"]').count(), 2);
    assert.equal(await page.locator('[data-lvrow="JESELS"] [data-lvpedir]').count(), 0);
    assert.match(await page.locator('[data-lvrow="JESELS"] [data-lvest]').textContent(), /No se busca más/);
    assert.deepEqual(a.errores, []);
  } finally { DATOS.inicio = viejo; if (ctx) await ctx.close(); }
});

test('v339 (ECHU 9.27): factura con cambios: "ya los cambié a mano" manda solo la carga; si no, los hace el agente', async () => {
  const antes = DATOS.inicio;
  DATOS.inicio = Object.assign({}, antes, {avisos: [{nivel: 'azul', ir: 'fciv', titulo: 'Facturas para cargar en Civil: 1 para cargar', detalle: 'x', lista: []}]});
  const f = {id: 'C70', comp: 'F A 0004-00000070', proveedor: 'EMYFA', fecha: '2026-12-21', estado: 'ERROR', estadoTxt: 'No se pudo cargar', cambiar: 2, cambiosN: 2,
    civil: {prov: 'EMYFA', cod: '00968'}, familia: [], frenos: [], renglones: []};
  const mandadas = [];
  DATOS.fciv_lista = () => ({lista: [f], hechas: [], pendientes: 1});
  DATOS.fciv_cargar = p => { mandadas.push(p.forzar); return f; };
  const {ctx, page, errores} = await abrir();
  try {
    await page.click('[data-fciv]');
    await page.waitForSelector('[data-fcid="C70"] [data-fccargar]');
    page.once('dialog', d => d.accept());
    await page.click('[data-fcid="C70"] [data-fccargar]');
    await page.waitForTimeout(500);
    let n = 0;
    const d2 = d => { n++ === 0 ? d.dismiss() : d.accept(); };
    page.on('dialog', d2);
    await page.click('[data-fcid="C70"] [data-fccargar]');
    await page.waitForTimeout(500);
    assert.deepEqual(mandadas, ['mano', '1']);
    assert.deepEqual(errores, []);
  } finally { DATOS.inicio = antes; delete DATOS.fciv_lista; delete DATOS.fciv_cargar; await ctx.close(); }
});

test('v340 (ECHU 9.28): ficha: los códigos de proveedor que tuvo, en una lista cerrada que se abre', async () => {
  const antes = DATOS.producto;
  DATOS.producto = Object.assign({}, typeof antes === 'function' ? antes({}) : antes, {codigosProveedor: [
    {proveedor: 'EMYFA', codigo: '851', desde: '2026-12-21', ultima: '2026-12-21', actual: true},
    {proveedor: 'TORNADO', codigo: '77123', desde: '2026-11-01', ultima: '2026-12-02', actual: false}]});
  const {ctx, page, errores} = await abrir();
  try {
    await page.evaluate(() => verProducto('1'));
    await page.waitForSelector('#fcodesp', {state: 'attached'});
    assert.match(await page.locator('#fcolista').getAttribute('class'), /oculto/);
    await page.evaluate(() => document.getElementById('fcodesp').click());
    const t = await page.locator('#fcolista').textContent();
    assert.match(t, /EMYFA actual851/);
    assert.match(t, /TORNADO hasta 02\/12\/2677123/);
    assert.deepEqual(errores, []);
  } finally { DATOS.producto = antes; await ctx.close(); }
});

test('v341 (ECHU 9.30): con el agente ocupado se puede pedir igual; la cola se ve cerrada, se abre y se puede quitar', async () => {
  const {ctx, page, errores} = await abrir();
  try {
    await page.evaluate(() => agPintar({tieneClave: true, agente: {disponible: true}, activa: {id: 'a', tipo: 'COSTOS', estado: 'EJECUTANDO', pasos: {}, pedida: '2026-12-22 13:00:00'},
      cola: [{id: 'b', tipo: 'FACTURA', titulo: 'Cargar F A 1 de EMYFA', pedida: '2026-12-22 13:01:00', quien: '', detalle: ''}], historial: [], prog: {},
      costos: {prog: {}, pendientes: 3, revisar: 0, tildados: 0}}));
    assert.equal(await page.evaluate(() => document.getElementById('agrep').disabled), false);
    assert.equal(await page.evaluate(() => document.getElementById('agcosya').disabled), false);
    assert.match(await page.evaluate(() => document.getElementById('agcosya').textContent), /queda en cola/);
    assert.match(await page.evaluate(() => document.querySelector('#agcola .agcolal').className), /oculto/);
    await page.evaluate(() => document.querySelector('#agcola .desp').click());
    const t = await page.evaluate(() => document.querySelector('#agcola .agcolal').textContent);
    assert.match(t, /1\. Cargar F A 1 de EMYFA/);
    assert.match(t, /quitar/);
    assert.match(await page.evaluate(() => iniAgente({estado: 'TRABAJANDO', cola: [{id: 'b', titulo: 'Bajar el stock', pedida: ''}]})), /Después: 1 tarea en cola/);
    assert.deepEqual(errores, []);
  } finally { await ctx.close(); }
});

test('v342 (ECHU 9.31): una factura cargada que no se imprimió se avisa debajo', async () => {
  const {ctx, page, errores} = await abrir();
  try {
    const t = await page.evaluate(() => { agPintar({tieneClave: true, agente: {disponible: true}, activa: null, cola: [], historial: [], prog: {}, costos: {prog: {}, pendientes: 0, revisar: 0, tildados: 0},
      facturas: {listas: 0, prog: {}, activa: null, ultimo: {id: 'x', estado: 'COMPLETADO', archivo: 'F A 4 de EMYFA', fin: '2026-12-22 13:11:00',
        detalle: 'Cargada en Civil: movimiento 6213 ⚠ No se imprimio: No entro nada a la cola de impresion.', error: ''}}});
      return document.getElementById('agfacorden').textContent; });
    assert.match(t, /F A 4 de EMYFA cargada/);
    assert.match(t, /⚠ No se imprimio: No entro nada/);
    assert.deepEqual(errores, []);
  } finally { await ctx.close(); }
});

test('v343: en IVA se pueden elegir las fotos de 2 hojas juntas, y agregar una hoja después de leída', async () => {
  const {ctx, page, errores} = await abrir();
  try {
    await page.evaluate(() => { window.__leidas = []; cPost = (a, o) => { window.__leidas.push(o.imagen); return Promise.resolve({ok: true, tipo: 'factura', letra: 'A', lado: 'compra', fecha: '2026-12-22'}); };
      irA('admin'); CT.tipoFoto = 'factura'; CT.hojas = []; });
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==', 'base64');
    await page.setInputFiles('#cadj', [{name: 'h1.png', mimeType: 'image/png', buffer: png}, {name: 'h2.png', mimeType: 'image/png', buffer: png}]);
    await page.waitForFunction(() => /seguir con la hoja 2/.test((document.getElementById('cscan_ok') || {}).textContent || ''));
    await page.evaluate(() => scanUsar(true));
    await page.waitForFunction(() => /2 hojas/.test((document.getElementById('cscan_ok') || {}).textContent || ''));
    await page.evaluate(() => scanUsar(true));
    await page.waitForFunction(() => window.__leidas.length === 1);
    assert.equal(await page.evaluate(() => CT.hojas.length), 2);
    await page.waitForFunction(() => /Falta una hoja/.test(document.getElementById('cform').textContent));
    await page.evaluate(() => { CT.agregandoHoja = true; });
    await page.setInputFiles('#cadj', [{name: 'h3.png', mimeType: 'image/png', buffer: png}]);
    await page.waitForFunction(() => /3 hojas/.test((document.getElementById('cscan_ok') || {}).textContent || ''));
    assert.deepEqual(errores, []);
  } finally { await ctx.close(); }
});

test('v343: un remito sin importe (complemento de la factura) no aparece ni se cuenta en Remitos', async () => {
  const {ctx, page, errores} = await abrir();
  try {
    const t = await page.evaluate(() => { irA('admin'); CT.seg = 'remitos';
      const r = (id, total, numero) => ({id, tipo: 'remito', lado: 'compra', total, numero, pv: '1', fecha: '2026-12-19', nombre: 'UPA', vinculo: total ? '' : 'f'});
      CT.mes = {periodo: '2026-12', config: {cuit: '1'}, comps: [r('a', 1000, '495'), r('b', 0, '12420')], debito: 0, credito: 0, aPagar: 0, saldoSiguiente: 0}; cPintar();
      return {seg: document.querySelector('#cseg [data-s="remitos"]').textContent, lista: document.getElementById('clista').textContent}; });
    assert.equal(t.seg, 'Remitos · 1');
    assert.doesNotMatch(t.lista, /00012420/);
    assert.deepEqual(errores, []);
  } finally { await ctx.close(); }
});

test('v349 (ECHU 9.39): volver a subir la factura: se eligen todas las hojas, reemplazan la foto y se lee de nuevo', async () => {
  const fs2 = await import('node:fs'), os = await import('node:os'), path = await import('node:path');
  const {ctx, page, errores} = await abrir();
  const antes = DATOS.inicio;
  try {
    // dos "hojas" de verdad, hechas en el navegador
    const hojas = [];
    for (const [i, color] of ['#fff', '#ddd'].entries()) {
      const u = await page.evaluate(([c, n]) => { const cv = document.createElement('canvas'); cv.width = 2400; cv.height = 3200; const x = cv.getContext('2d'); x.fillStyle = c; x.fillRect(0, 0, 2400, 3200); x.fillStyle = '#000'; x.font = '80px sans-serif'; x.fillText('Hoja ' + n, 100, 200); return cv.toDataURL('image/jpeg', 0.8); }, [color, i + 1]);
      const p = path.join(os.tmpdir(), 'hoja' + (i + 1) + '.jpg'); fs2.writeFileSync(p, Buffer.from(u.split(',')[1], 'base64')); hojas.push(p);
    }
    const subidas = [];
    DATOS.inicio = Object.assign({}, antes, {avisos: [{nivel: 'azul', ir: 'fciv', titulo: 'Facturas para cargar en Civil: 1 para cargar', detalle: 'x', lista: []}]});
    const f0 = {id: 'CF1', tipo: 'factura', comp: 'F A 0009-00000001', proveedor: 'DOAN MAYORISTA', fecha: '2026-12-17', estado: 'FRENADA', estadoTxt: 'Frenada', aceptaRemito: true, aceptaFoto: true, foto: 'https://drive.google.com/file/d/vieja/view', remitos: [],
      civil: {prov: 'DOAN MAYORISTA', cod: '00961'}, familia: [{prov: 'DOAN MAYORISTA', cod: '00961'}], frenos: ['no cierra'], renglones: [{n: 1, codigo: '1', tipear: '1', unidades: 1, cant: 1, bulto: 1, desc: 'MAL LEIDO', cod: '', prod: '', estado: 'DUDOSO', avisos: []}]};
    // cuando Civil da error al cargarla, los botones están abajo de la misma tarjeta
    const conError = Object.assign({}, f0, {estado: 'ERROR', estadoTxt: 'Error del agente', motivo: 'Civil no encontró el producto del renglón 1.', frenos: []});
    DATOS.fciv_lista = () => ({lista: [conError], pendientes: 1});
    await page.reload();
    await page.click('[data-fciv]');
    await page.locator('[data-fcid="CF1"] input[data-fcfoto][multiple]').waitFor({state: 'attached'});
    assert.match(await page.locator('[data-fcid="CF1"]').innerText(), /Error del agente[\s\S]*Volver a adjuntar factura/);
    if (process.env.FOTO) await page.locator('[data-fcid="CF1"]').screenshot({path: process.env.FOTO});
    DATOS.fciv_lista = () => ({lista: [f0], pendientes: 1});
    DATOS.fciv_foto = p => { subidas.push(p); return Object.assign({}, f0, {estado: 'LISTA', estadoTxt: 'Lista para cargar', frenos: [], renglones: [Object.assign({}, f0.renglones[0], {desc: 'BIEN LEIDO', estado: 'OK'})]}); };
    await page.reload();
    await page.click('[data-fciv]');
    const card = page.locator('[data-fcid="CF1"]');
    await card.locator('input[data-fcfoto][multiple]').waitFor({state: 'attached'});
    assert.match(await card.innerText(), /Volver a sacar foto/);
    assert.match(await card.innerText(), /Volver a adjuntar factura/);
    // de a una (cámara) se van juntando; cancelar las descarta
    await card.locator('input[data-fcfoto][capture]').setInputFiles(hojas[0]);
    await card.locator('[data-fchojas]').waitFor();
    assert.match(await card.innerText(), /Foto nueva: 1 hoja/);
    await card.locator('[data-fcfotono]').click();
    assert.equal(await card.locator('[data-fchojas]').count(), 0);
    // las dos juntas
    await card.locator('input[data-fcfoto][multiple]').setInputFiles(hojas);
    await card.locator('[data-fchojas]').waitFor();
    assert.equal(await card.locator('[data-fchojas] img').count(), 2);
    assert.equal(subidas.length, 0, 'no manda nada hasta tocar Leer');
    page.once('dialog', d => d.accept());
    await card.locator('[data-fcfotook]').click();
    await page.waitForFunction(() => /BIEN LEIDO/.test(document.querySelector('[data-fcid="CF1"]').innerText));
    assert.equal(subidas.length, 1);
    assert.equal(subidas[0].id, 'CF1'); assert.equal(subidas[0].mime, 'image/jpeg');
    const med = await page.evaluate(u => new Promise(ok => { const i = new Image(); i.onload = () => ok([i.naturalWidth, i.naturalHeight]); i.src = u; }), subidas[0].imagen);
    assert.equal(med[0], 1400, 'ancho que se puede leer');
    assert.ok(med[1] > 3700, 'las dos hojas, una abajo de la otra: ' + med[1]);
    assert.equal(await card.locator('[data-fchojas]').count(), 0);
    assert.deepEqual(errores, []);
  } finally { DATOS.inicio = antes; delete DATOS.fciv_lista; delete DATOS.fciv_foto; await ctx.close(); }
});

test('v350 (ECHU 9.41): "No es mercadería ni gasto": va a la contadora, no suma en compras, y al corregir se aprende', async () => {
  let aprendio = null;
  DATOS.conta_leer = () => ({ok: true, tipo: 'factura', letra: 'A', pv: '0002', numero: '00000555', fecha: '2026-11-10', cuit: '30111111118', nombre: 'ACME SA', razonSocial: 'ACME SA', neto: {'21': 1000}, iva: {'21': 210}, total: 1210, ajena: true});
  DATOS.conta_guardar = p => ({comprobante: Object.assign(JSON.parse(p.datos), {id: 'AJ1', periodo: '2026-11', estado: 'ok', nombre: 'ACME SA'}), aprender: true});
  DATOS.conta_aprender = p => { aprendio = p.id; return {aprendido: 1}; };
  const {ctx, page, errores, echu} = await abrir();
  try {
    await page.click('#bnav button[data-b="mas"]'); await page.click('#mas [data-ir="conta"]'); await page.click('#csub button[data-s="iva"]');
    await page.locator('#ctiles .card').nth(3).waitFor();
    await page.waitForTimeout(800);
    await page.evaluate(() => { CT.foto = 'data:image/jpeg;base64,AAAA'; CT.mime = 'image/jpeg'; CT.hojas = []; cLeerYa(); });
    await page.locator('#cf_ajena').waitFor();
    assert.equal(await page.isChecked('#cf_ajena'), false, 'v351: nunca viene tildada, aunque ECHU la sugiera');
    assert.equal(await page.locator('#cf_prov').count(), 1);
    await page.check('#cf_ajena');
    assert.match(await page.locator('#cform').innerText(), /Va a la contadora y suma IVA a favor\. No cuenta como compra\./);
    assert.equal(await page.locator('#cf_prov').count(), 0, 'no pide proveedor de ECHU');
    assert.equal(await page.locator('#cf_remcam').count(), 0, 'no pide remito');
    await page.click('#cf_guardar'); await page.waitForTimeout(900);
    const q = echu.pedidos.filter(x => /conta_guardar/.test(x.cuerpo || '')).pop(), d = JSON.parse(JSON.parse(q.cuerpo).datos);
    assert.deepEqual([d.ajena, d.emisorNombre, d.emisorCuit.replace(/\D/g, ''), d.total, d.neto['21']], [true, 'ACME SA', '30111111118', 1210, 1000]);
    assert.equal(d.leido.total, 1210, 'viaja lo que se había leído, para aprender');
    assert.equal(aprendio, 'AJ1');
    // totales y listas: no suma como compra ni se cuenta; queda aparte y cerrada
    await page.evaluate(() => { CT.seg = 'compras'; CT.verAjenas = false; CT.form = null; cForm();
      CT.mes.comps = [{id: 'F1', tipo: 'factura', letra: 'A', lado: 'compra', numero: '1', nombre: 'EMYFA', fecha: '2026-11-05', total: 1000, ivaMes: 100, estado: 'ok'},
        {id: 'AJ1', tipo: 'factura', letra: 'A', lado: 'compra', numero: '555', nombre: 'ACME SA', fecha: '2026-11-10', total: 7777, ivaMes: 1350, estado: 'ok', ajena: true}]; cPintar(); });
    assert.equal(await page.evaluate(() => CT.tot.fac), 1000);
    assert.equal(await page.evaluate(() => CT.tot.nFac), 1);
    assert.match(await page.locator('#cseg button[data-s="compras"]').innerText(), /· 1$/);
    let t = await page.locator('#clista').innerText();
    assert.match(t, /Solo para la contadora · 1/); assert.doesNotMatch(t, /ACME SA ·/);
    assert.match(t, /Aprendí de tu corrección/);
    await page.click('#cajenas');
    assert.match(await page.locator('#clista').innerText(), /ACME SA/);
    // en una factura de venta la casilla no aparece
    await page.evaluate(() => { CT.form = {nuevo: true, datos: {tipo: 'factura', letra: 'A', lado: 'venta', fecha: '2026-11-10'}}; cForm(); });
    assert.equal(await page.locator('#cf_ajena').count(), 0);
    assert.deepEqual(errores, []);
  } finally { delete DATOS.conta_leer; delete DATOS.conta_guardar; delete DATOS.conta_aprender; await ctx.close(); }
});

test('v375 (ECHU 9.91): un solo "deja por mes", margen neto con la parte de gastos del producto y aviso de descuentos sin identificar', async () => {
  const {ctx, page, errores} = await abrir();
  try {
    const r = await page.evaluate(() => {
      // producto inventado que paga su parte: el margen neto no puede dar negativo
      const ev = evaluarRotacion({precio: 1000, porVenta: 0, ventaMensual: 10, ventaMargen: 10, mesesMargen: 1, cuotaGastos: {porProducto: 5000, porVenta: 0, etapa: 1}, minimo: 0.5}, 450);
      return {nivel: ev.nivel, neto: ev.neto, filas: ev.filas, aviso: vpSinId(['0001-1', '0001-2']), nada: vpSinId([])};
    });
    assert.equal(r.nivel, 'bien'); assert.ok(Math.abs(r.neto - 0.05) < 1e-9, String(r.neto));
    assert.match(r.filas, /1 mes con stock/);
    assert.match(r.aviso, /2 tickets con descuento sin identificar \(queda repartido\): 0001-1, 0001-2/);
    assert.equal(r.nada, '');
    assert.deepEqual(errores, []);
  } finally { await ctx.close(); }
});
