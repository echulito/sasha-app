// v167: los PDF que el agente dejó en Drive (CAJAS PDF / dd.mm.aa) se importan solos al abrir Cajeras (datos inventados).
import test from 'node:test'; import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const require = createRequire(import.meta.url);
const {chromium} = require('playwright');
const {PDFDocument, StandardFonts} = require('../pdf-lib.min.js');
import {servir} from './servidor-estatico.mjs';
import {crearECHU, URL_ECHU, TOKEN, DATOS} from './echu-falso.mjs';

async function pdfDeLineas(lineas) {
  const doc = await PDFDocument.create(), page = doc.addPage([800, 600]), font = await doc.embedFont(StandardFonts.Helvetica);
  lineas.forEach((l, i) => page.drawText(l, {x: 30, y: 560 - i * 20, size: 10, font}));
  return Buffer.from(await doc.save()).toString('base64');
}

test('al abrir Cajeras se importan solos los PDF nuevos de Drive; el que no se puede leer avisa y no se vuelve a ofrecer', async () => {
  const planilla = await pdfDeLineas([
    'Planilla de Caja', 'Fecha: 16/10/2026 Sucursal: 01', 'Concepto Caja 0001 Caja 0003 Total',
    'INICIO Efectivo $ 1.000,00 0,00 1.000,00', 'TOTAL VENTA (Pesificado) 5.000,00 0,00 5.000,00',
    'TOTAL SALIDAS Efectivo $ 0,00 0,00 0,00', 'DECLARADO Efectivo $ 3.000,00 0,00 3.000,00', 'DECLARADO Cupones 3.000,00 0,00 3.000,00']);
  const otro = await pdfDeLineas(['Un PDF que no es de Civil']);
  const hechos = [], antes = {e: DATOS.cajas_estado, n: DATOS.cajas_pdf_nuevos, b: DATOS.cajas_pdf_bajar, h: DATOS.cajas_pdf_hechos};
  DATOS.cajas_estado = {state: {reports: [], manual: []}, revision: 1, sheetUrl: ''};
  DATOS.cajas_pdf_nuevos = {archivos: [{id: 'PDF_PLANILLA_1', nombre: 'planilla de caja.pdf', fecha: '2026-10-16', tam: 9000}, {id: 'PDF_OTRO_0002', nombre: 'otro.pdf', fecha: '2026-10-16', tam: 9000}]};
  DATOS.cajas_pdf_bajar = p => ({id: p.id, nombre: 'x.pdf', data: p.id === 'PDF_PLANILLA_1' ? planilla : otro});
  DATOS.cajas_pdf_hechos = p => { hechos.push(...JSON.parse(p.datos)); return {hechos: 2}; };
  const b = await chromium.launch(), web = await servir();
  try {
    const ctx = await b.newContext({viewport: {width: 390, height: 844}, serviceWorkers: 'block', locale: 'es-AR', timezoneId: 'America/Argentina/Buenos_Aires'});
    const echu = crearECHU(); await ctx.route(URL_ECHU + '**', r => echu.manejar(r));
    await ctx.addInitScript(([u, t]) => { localStorage.setItem('echu_url', u); localStorage.setItem('echu_token', t); }, [URL_ECHU, TOKEN]);
    const page = await ctx.newPage(); const errores = []; page.on('pageerror', e => errores.push(e.message));
    await page.goto(web.url + 'cajas/index.html');
    await page.waitForFunction(() => /otro\.pdf/.test(document.getElementById('message')?.textContent || ''), null, {timeout: 20000});
    const guardados = echu.pedidos.filter(p => /"accion":"cajas_guardar"/.test(p.cuerpo || '')).map(p => JSON.parse(JSON.parse(p.cuerpo).datos));
    assert.ok(guardados.some(g => g.state.reports.some(r => r.type === 'close' && r.date === '2026-10-16' && r.filename === 'planilla de caja.pdf' && r.rows[0].sales === 500000)), 'la planilla quedó importada y guardada');
    assert.deepEqual(hechos.sort(), ['PDF_OTRO_0002', 'PDF_PLANILLA_1'], 'los dos quedan tomados (el que no se pudo leer no se reintenta)');
    assert.match(await page.locator('#message').innerText(), /otro\.pdf: /);
    assert.deepEqual(errores, []);
  } finally {
    await b.close(); web.cerrar();
    DATOS.cajas_estado = antes.e; for (const [k, v] of [['cajas_pdf_nuevos', antes.n], ['cajas_pdf_bajar', antes.b], ['cajas_pdf_hechos', antes.h]]) { if (v === undefined) delete DATOS[k]; else DATOS[k] = v; }
  }
});

test('v180: un PDF ya tomado que no quedó cargado (el lector no podía) se vuelve a probar una vez con el lector nuevo', async () => {
  const cierre = await pdfDeLineas(['*** C I E R R E D E C A J A ***', 'Vuelco: 2522 - Jueves', 'Sucursal: GON-1970 Caja: 0001', 'Cajero/a: VANESA',
    'Fecha Cierre: 19/11/2026 15:30', 'Apertura: 19/11/2026 09:41', 'Tickets: 00122718 al 00122732', 'Cantidad de Operaciones: 15',
    'Saldo Inicial Efectivo $ 58840.00', 'Saldo Inicial [TC=1.00] 58840.00', 'Ing. x Venta Efectivo $ 0.01', 'Ing. x Venta M PAGO OFFLI 148762.50',
    'Ing. x Venta CUPONES 21220.00', 'Ing. x Venta [TC=1.00] 169982.51', 'Movimientos Efectivo $ 0.00', 'Saldo Final Efectivo $ 58840.01',
    'Saldo Final M PAGO OFFLI 148762.50', 'Saldo Final CUPONES 21220.00', 'Saldo Final [TC=1.00] 228822.51', 'TOTAL Declarado Efectivo $ 58840.00',
    'TOTAL Declarado M PAGO OFF 148762.50', 'T0TAL Declarado CUPONES 21160.00', 'T0TAL Declarado [TC=1.00] 228762.50', 'Diferencia Efectivo $ 0.01',
    'Diferencia M PAGO OFFLINE 0.00', 'Diferencia CUPONES 60.00', 'Diferencia [TC=1.00] 60.01', 'RETIRO EFECTIVO X CIERRE -58840.00']);
  const bajados = [], hechos = [], antes = {e: DATOS.cajas_estado, n: DATOS.cajas_pdf_nuevos, b: DATOS.cajas_pdf_bajar, h: DATOS.cajas_pdf_hechos};
  DATOS.cajas_estado = {state: {reports: [], manual: []}, revision: 1, sheetUrl: ''};
  DATOS.cajas_pdf_nuevos = {archivos: [{id: 'PDF_CIERRE_2522', nombre: 'cierre caja 0001 vuelco 2522 19.11.26.pdf', fecha: '2026-11-19', tam: 3409, hecho: 1}]};
  DATOS.cajas_pdf_bajar = p => { bajados.push(p.id); return {id: p.id, nombre: 'x.pdf', data: cierre}; };
  DATOS.cajas_pdf_hechos = p => { hechos.push(...JSON.parse(p.datos)); return {hechos: 1}; };
  const b = await chromium.launch(), web = await servir();
  try {
    const ctx = await b.newContext({viewport: {width: 390, height: 844}, serviceWorkers: 'block', locale: 'es-AR', timezoneId: 'America/Argentina/Buenos_Aires'});
    const echu = crearECHU(); await ctx.route(URL_ECHU + '**', r => echu.manejar(r));
    await ctx.addInitScript(([u, t]) => { localStorage.setItem('echu_url', u); localStorage.setItem('echu_token', t); }, [URL_ECHU, TOKEN]);
    const page = await ctx.newPage(); const errores = []; page.on('pageerror', e => errores.push(e.message));
    await page.goto(web.url + 'cajas/index.html');
    await page.waitForFunction(() => /importado de Drive/.test(document.getElementById('message')?.textContent || ''), null, {timeout: 20000});
    assert.ok(echu.pedidos.some(p => /cajas_pdf_nuevos/.test(p.url + (p.cuerpo || '')) && /todos/.test(p.url + (p.cuerpo || ''))), 'pide también los ya tomados');
    // El aviso puede salir antes de que llegue el guardado a ECHU: se espera hasta 10 s.
    const cargado = () => echu.pedidos.filter(p => /"accion":"cajas_guardar"/.test(p.cuerpo || '')).map(p => JSON.parse(JSON.parse(p.cuerpo).datos))
      .some(g => g.state.reports.some(r => r.type === 'turnClose' && r.rows[0].batch === '2522' && r.rows[0].remainder === 0));
    for (let i = 0; i < 100 && !cargado(); i++) await page.waitForTimeout(100);
    assert.ok(cargado(), 'el cierre sin "Resto en Caja" quedó cargado');
    assert.deepEqual(hechos, [], 'ya estaba tomado: no se vuelve a marcar');
    assert.deepEqual(bajados, ['PDF_CIERRE_2522']);
    assert.deepEqual(errores, []);
  } finally {
    await b.close(); web.cerrar();
    DATOS.cajas_estado = antes.e; for (const [k, v] of [['cajas_pdf_nuevos', antes.n], ['cajas_pdf_bajar', antes.b], ['cajas_pdf_hechos', antes.h]]) { if (v === undefined) delete DATOS[k]; else DATOS[k] = v; }
  }
});

test('v207: si el agente sube un cierre mientras se importaba, se vuelve a mirar Drive a los 90 s y entra solo', async () => {
  const cierre = (vuelco, cajera, ap, ci, t1, t2) => pdfDeLineas(['*** C I E R R E D E C A J A ***', 'Vuelco: ' + vuelco + ' - Miercoles', 'Sucursal: GON-1970 Caja: 0003', 'Cajero/a: ' + cajera,
    'Fecha Cierre: 25/11/2026 ' + ci, 'Apertura: 25/11/2026 ' + ap, 'Tickets: ' + t1 + ' al ' + t2, 'Cantidad de Operaciones: 12',
    'Saldo Inicial Efectivo $ 50950.00', 'Saldo Inicial [TC=1.00] 50950.00', 'Ing. x Venta Efectivo $ 114467.00', 'Ing. x Venta [TC=1.00] 114467.00',
    'Movimientos Efectivo $ 0.00', 'Saldo Final Efectivo $ 165417.00', 'Saldo Final [TC=1.00] 165417.00', 'TOTAL Declarado Efectivo $ 165500.00',
    'T0TAL Declarado [TC=1.00] 165500.00', 'Diferencia Efectivo $ -83.00', 'Diferencia [TC=1.00] -83.00', 'RETIRO EFECTIVO X CIERRE -120000.00', 'Resto en Caja Efectivo $ 45500.00']);
  const pdfs = {A: await cierre('2398', 'VANESA', '09:22', '15:32', '00094534', '00094567'), B: await cierre('2399', 'FERNANDA ITA MAIDANA', '15:33', '19:34', '00094568', '00094579')};
  const antes = {e: DATOS.cajas_estado, n: DATOS.cajas_pdf_nuevos, b: DATOS.cajas_pdf_bajar, h: DATOS.cajas_pdf_hechos};
  DATOS.cajas_estado = {state: {reports: [], manual: []}, revision: 1, sheetUrl: ''};
  const lista = [{id: 'A', nombre: 'cierre caja 0003 vuelco 2398 25.11.26.pdf', fecha: '2026-11-25', tam: 3274}];
  DATOS.cajas_pdf_nuevos = () => ({archivos: lista.slice()});
  DATOS.cajas_pdf_bajar = p => ({id: p.id, nombre: 'x.pdf', data: pdfs[p.id]});
  DATOS.cajas_pdf_hechos = p => ({hechos: JSON.parse(p.datos).length});
  const b = await chromium.launch(), web = await servir();
  try {
    const ctx = await b.newContext({viewport: {width: 390, height: 844}, serviceWorkers: 'block', locale: 'es-AR', timezoneId: 'America/Argentina/Buenos_Aires'});
    const echu = crearECHU(); await ctx.route(URL_ECHU + '**', r => echu.manejar(r));
    await ctx.addInitScript(([u, t]) => { localStorage.setItem('echu_url', u); localStorage.setItem('echu_token', t); }, [URL_ECHU, TOKEN]);
    const page = await ctx.newPage(); const errores = []; page.on('pageerror', e => errores.push(e.message));
    await page.clock.install();
    await page.goto(web.url + 'cajas/index.html');
    await page.clock.runFor(3000);
    await page.waitForFunction(() => /importado de Drive/.test(document.getElementById('message')?.textContent || ''), null, {timeout: 20000});
    lista.push({id: 'B', nombre: 'cierre caja 0003 vuelco 2399 25.11.26.pdf', fecha: '2026-11-25', tam: 3136});   // llega mientras tanto
    const tiene = () => echu.pedidos.filter(p => /"accion":"cajas_guardar"/.test(p.cuerpo || '')).map(p => JSON.parse(JSON.parse(p.cuerpo).datos))
      .some(g => g.state.reports.some(r => r.type === 'turnClose' && r.rows[0].batch === '2399'));
    await page.clock.runFor(60000);
    assert.ok(!tiene(), 'antes de los 90 s todavía no se volvió a mirar');
    await page.clock.runFor(35000);
    for (let i = 0; i < 100 && !tiene(); i++) { await page.clock.runFor(500); await page.waitForTimeout(50); }
    assert.ok(tiene(), 'el cierre de Fernanda (vuelco 2399) entró solo sin cerrar la app');
    assert.deepEqual(errores, []);
  } finally {
    await b.close(); web.cerrar();
    DATOS.cajas_estado = antes.e; for (const [k, v] of [['cajas_pdf_nuevos', antes.n], ['cajas_pdf_bajar', antes.b], ['cajas_pdf_hechos', antes.h]]) { if (v === undefined) delete DATOS[k]; else DATOS[k] = v; }
  }
});

test('v208: si falla la BAJADA de un PDF de Drive no se marca como tomado ni fallido (se reintenta)', async () => {
  const antes = {e: DATOS.cajas_estado, n: DATOS.cajas_pdf_nuevos, b: DATOS.cajas_pdf_bajar, h: DATOS.cajas_pdf_hechos};
  const hechos = [];
  DATOS.cajas_estado = {state: {reports: [], manual: []}, revision: 1, sheetUrl: ''};
  DATOS.cajas_pdf_nuevos = {archivos: [{id: 'PDF_TARDE_2399', nombre: 'cierre caja 0003 vuelco 2399 25.11.26.pdf', fecha: '2026-11-25', tam: 3136}]};
  DATOS.cajas_pdf_bajar = () => { throw new Error('Drive todavía no lo tiene completo'); };
  DATOS.cajas_pdf_hechos = p => { hechos.push(...JSON.parse(p.datos)); return {hechos: 1}; };
  const b = await chromium.launch(), web = await servir();
  try {
    const ctx = await b.newContext({serviceWorkers: 'block'});
    const echu = crearECHU(); await ctx.route(URL_ECHU + '**', r => echu.manejar(r));
    await ctx.addInitScript(([u, t]) => { localStorage.setItem('echu_url', u); localStorage.setItem('echu_token', t); }, [URL_ECHU, TOKEN]);
    const page = await ctx.newPage();
    await page.goto(web.url + 'cajas/index.html');
    await page.waitForFunction(() => /se reintenta/.test(document.getElementById('message')?.textContent || ''), null, {timeout: 20000});
    await page.waitForTimeout(500);
    assert.deepEqual(hechos, [], 'no quedó marcado como tomado');
    assert.equal(await page.evaluate(() => localStorage.getItem('cajas_pdf_fallos')), null, 'no quedó como fallido');
  } finally {
    await b.close(); web.cerrar();
    DATOS.cajas_estado = antes.e; for (const [k, v] of [['cajas_pdf_nuevos', antes.n], ['cajas_pdf_bajar', antes.b], ['cajas_pdf_hechos', antes.h]]) { if (v === undefined) delete DATOS[k]; else DATOS[k] = v; }
  }
});

test('v209: si ECHU avisa gz, lo que se guarda (grande) viaja comprimido y llega completo', async () => {
  const zlib = await import('node:zlib');
  const relleno = Array.from({length: 1500}, (_, i) => ({type: 'turnClose', date: '2026-10-' + String(1 + i % 28).padStart(2, '0'), branch: '01', filename: 'viejo ' + i + '.pdf',
    rows: [{date: '2026-10-' + String(1 + i % 28).padStart(2, '0'), branch: '01', box: '0001', batch: String(10000 + i), scope: 'Turno PDF', openTime: '09:00', closeTime: '15:00', opening: 100, sales: 200, grossSales: 200, credits: 0, remainder: 100, closingWithdrawal: 0, withdrawals: 0, cash: 300, digital: 0, operations: 3, cashier: 'CAJERA DE PRUEBA', expenses: []}]}));
  const cierre = await pdfDeLineas(['*** C I E R R E D E C A J A ***', 'Vuelco: 2399 - Miercoles', 'Sucursal: GON-1970 Caja: 0003', 'Cajero/a: FERNANDA',
    'Fecha Cierre: 25/11/2026 19:34', 'Apertura: 25/11/2026 15:33', 'Tickets: 00094568 al 00094579', 'Cantidad de Operaciones: 12',
    'Saldo Inicial Efectivo $ 50950.00', 'Saldo Inicial [TC=1.00] 50950.00', 'Ing. x Venta Efectivo $ 114467.00', 'Ing. x Venta [TC=1.00] 114467.00',
    'Movimientos Efectivo $ 0.00', 'Saldo Final Efectivo $ 165417.00', 'Saldo Final [TC=1.00] 165417.00', 'TOTAL Declarado Efectivo $ 165500.00',
    'T0TAL Declarado [TC=1.00] 165500.00', 'Diferencia Efectivo $ -83.00', 'Diferencia [TC=1.00] -83.00', 'RETIRO EFECTIVO X CIERRE -120000.00', 'Resto en Caja Efectivo $ 45500.00']);
  const antes = {e: DATOS.cajas_estado, n: DATOS.cajas_pdf_nuevos, b: DATOS.cajas_pdf_bajar, h: DATOS.cajas_pdf_hechos, g: DATOS.cajas_guardar};
  const guardados = [];
  DATOS.cajas_estado = {state: {reports: relleno, manual: []}, revision: 1, gz: 1, sheetUrl: ''};
  DATOS.cajas_pdf_nuevos = {archivos: [{id: 'PDF_GZ_2399', nombre: 'cierre caja 0003 vuelco 2399 25.11.26.pdf', fecha: '2026-11-25', tam: 3136}]};
  DATOS.cajas_pdf_bajar = p => ({id: p.id, nombre: 'x.pdf', data: cierre});
  DATOS.cajas_pdf_hechos = p => ({hechos: 1});
  DATOS.cajas_guardar = p => { guardados.push(p); return {revision: 2, saved: true}; };
  const b = await chromium.launch(), web = await servir();
  try {
    const ctx = await b.newContext({serviceWorkers: 'block'});
    const echu = crearECHU(); await ctx.route(URL_ECHU + '**', r => echu.manejar(r));
    await ctx.addInitScript(([u, t]) => { localStorage.setItem('echu_url', u); localStorage.setItem('echu_token', t); }, [URL_ECHU, TOKEN]);
    const page = await ctx.newPage(); const errores = []; page.on('pageerror', e => errores.push(e.message));
    await page.goto(web.url + 'cajas/index.html');
    for (let i = 0; i < 200 && !guardados.length; i++) await page.waitForTimeout(100);
    assert.ok(guardados.length, 'se guardó');
    const g = guardados.at(-1);
    assert.equal(g.datos, undefined, 'no va el texto sin comprimir'); assert.ok(typeof g.gz === 'string');
    const texto = zlib.gunzipSync(Buffer.from(g.gz, 'base64')).toString('utf8'), datos = JSON.parse(texto);
    assert.ok(texto.length > 300000 && g.gz.length < texto.length / 3, 'comprimido bastante');
    assert.ok(datos.state.reports.some(r => r.filename === 'cierre caja 0003 vuelco 2399 25.11.26.pdf'), 'lleva el cierre nuevo');
    assert.deepEqual(errores, []);
  } finally {
    await b.close(); web.cerrar();
    DATOS.cajas_estado = antes.e; for (const [k, v] of [['cajas_pdf_nuevos', antes.n], ['cajas_pdf_bajar', antes.b], ['cajas_pdf_hechos', antes.h], ['cajas_guardar', antes.g]]) { if (v === undefined) delete DATOS[k]; else DATOS[k] = v; }
  }
});

test('v210: al abrir no se vuelven a bajar los PDF ya probados (marca vieja o de la v208): la app no se traba', async () => {
  const bajados = [], antes = {e: DATOS.cajas_estado, n: DATOS.cajas_pdf_nuevos, b: DATOS.cajas_pdf_bajar, h: DATOS.cajas_pdf_hechos};
  DATOS.cajas_estado = {state: {reports: [], manual: []}, revision: 1, sheetUrl: ''};
  DATOS.cajas_pdf_nuevos = {archivos: Array.from({length: 40}, (_, i) => ({id: 'PDF_VIEJO_' + String(i).padStart(4, '0'), nombre: 'tickets ' + i + '.pdf', fecha: '2026-11-20', tam: 90000, hecho: 1}))};
  DATOS.cajas_pdf_bajar = p => { bajados.push(p.id); throw new Error('no debería bajarse'); };
  DATOS.cajas_pdf_hechos = () => ({hechos: 0});
  const marcas = Object.fromEntries(DATOS.cajas_pdf_nuevos.archivos.map((a, i) => [a.id, i % 2 ? 180 : 208]));
  const b = await chromium.launch(), web = await servir();
  try {
    const ctx = await b.newContext({serviceWorkers: 'block'});
    const echu = crearECHU(); await ctx.route(URL_ECHU + '**', r => echu.manejar(r));
    await ctx.addInitScript(([u, t, m]) => { localStorage.setItem('echu_url', u); localStorage.setItem('echu_token', t); localStorage.setItem('cajas_pdf_fallos', m); }, [URL_ECHU, TOKEN, JSON.stringify(marcas)]);
    const page = await ctx.newPage();
    await page.goto(web.url + 'cajas/index.html');
    await page.waitForTimeout(4000);
    assert.deepEqual(bajados, [], 'no bajó ninguno');
  } finally {
    await b.close(); web.cerrar();
    DATOS.cajas_estado = antes.e; for (const [k, v] of [['cajas_pdf_nuevos', antes.n], ['cajas_pdf_bajar', antes.b], ['cajas_pdf_hechos', antes.h]]) { if (v === undefined) delete DATOS[k]; else DATOS[k] = v; }
  }
});

test('v211: un cierre de hoy o ayer que no está cargado se vuelve a probar aunque tenga marca de fallido', async () => {
  const cierre = await pdfDeLineas(['*** C I E R R E D E C A J A ***', 'Vuelco: 2399 - Miercoles', 'Sucursal: GON-1970 Caja: 0003', 'Cajero/a: FERNANDA',
    'Fecha Cierre: 25/11/2026 19:34', 'Apertura: 25/11/2026 15:33', 'Tickets: 00094568 al 00094579', 'Cantidad de Operaciones: 12',
    'Saldo Inicial Efectivo $ 50950.00', 'Saldo Inicial [TC=1.00] 50950.00', 'Ing. x Venta Efectivo $ 114467.00', 'Ing. x Venta [TC=1.00] 114467.00',
    'Movimientos Efectivo $ 0.00', 'Saldo Final Efectivo $ 165417.00', 'Saldo Final [TC=1.00] 165417.00', 'TOTAL Declarado Efectivo $ 165500.00',
    'T0TAL Declarado [TC=1.00] 165500.00', 'Diferencia Efectivo $ -83.00', 'Diferencia [TC=1.00] -83.00', 'RETIRO EFECTIVO X CIERRE -120000.00', 'Resto en Caja Efectivo $ 45500.00']);
  const hoy = new Date().toISOString().slice(0, 10), antes = {e: DATOS.cajas_estado, n: DATOS.cajas_pdf_nuevos, b: DATOS.cajas_pdf_bajar, h: DATOS.cajas_pdf_hechos};
  const bajados = [];
  DATOS.cajas_estado = {state: {reports: [], manual: []}, revision: 1, sheetUrl: ''};
  DATOS.cajas_pdf_nuevos = {archivos: [{id: 'PDF_MARCADO_HOY', nombre: 'cierre caja 0003 vuelco 2399 25.11.26.pdf', fecha: hoy, tam: 3136, hecho: 1},
    {id: 'PDF_MARCADO_VIEJO', nombre: 'cierre viejo.pdf', fecha: '2026-11-01', tam: 3136, hecho: 1}]};
  DATOS.cajas_pdf_bajar = p => { bajados.push(p.id); return {id: p.id, nombre: 'x.pdf', data: cierre}; };
  DATOS.cajas_pdf_hechos = () => ({hechos: 0});
  const b = await chromium.launch(), web = await servir();
  try {
    const ctx = await b.newContext({serviceWorkers: 'block'});
    const echu = crearECHU(); await ctx.route(URL_ECHU + '**', r => echu.manejar(r));
    await ctx.addInitScript(([u, t]) => { localStorage.setItem('echu_url', u); localStorage.setItem('echu_token', t); localStorage.setItem('cajas_pdf_fallos', JSON.stringify({PDF_MARCADO_HOY: 208, PDF_MARCADO_VIEJO: 208})); }, [URL_ECHU, TOKEN]);
    const page = await ctx.newPage();
    await page.goto(web.url + 'cajas/index.html');
    await page.waitForFunction(() => /importado de Drive/.test(document.getElementById('message')?.textContent || ''), null, {timeout: 20000});
    assert.deepEqual(bajados, ['PDF_MARCADO_HOY'], 'solo el reciente');
  } finally {
    await b.close(); web.cerrar();
    DATOS.cajas_estado = antes.e; for (const [k, v] of [['cajas_pdf_nuevos', antes.n], ['cajas_pdf_bajar', antes.b], ['cajas_pdf_hechos', antes.h]]) { if (v === undefined) delete DATOS[k]; else DATOS[k] = v; }
  }
});

test('v241 (ECHU 7.51): los PDF de Drive los lee ECHU; la app no los baja ni los lee, y trae lo cargado', async () => {
  const cierre = {type: 'turnClose', date: '2026-12-02', branch: '01', filename: 'cierre caja 0001 vuelco 2542 02.12.26.pdf', rows: [{date: '2026-12-02', branch: '01', box: '0001', batch: '2542', scope: 'Turno PDF',
    openTime: '09:00', closeTime: '15:00', opening: 0, sales: 100000, grossSales: 100000, credits: 0, remainder: 0, closingWithdrawal: 0, withdrawals: 0, cash: 100000, digital: 0, sourceCouponDeclared: 0,
    sourceMercadoPagoDeclared: 0, extraDigitalDeclared: 0, expenses: [], cashier: 'VANESA'}]};
  const antes = {e: DATOS.cajas_estado, n: DATOS.cajas_pdf_nuevos, b: DATOS.cajas_pdf_bajar, i: DATOS.cajas_pdf_importar};
  let importado = false, bajados = 0;
  DATOS.cajas_estado = () => ({state: {reports: importado ? [cierre] : [], manual: []}, revision: importado ? 2 : 1, sheetUrl: ''});
  let vueltas = 0;
  DATOS.cajas_pdf_importar = () => { importado = true; vueltas++; if (vueltas > 1) return {nuevos: 0, leidos: 0, errores: 0, quedan: 0, resultados: []}; return {nuevos: 1, leidos: 2, errores: 1, quedan: 3,
    resultados: [{nombre: cierre.filename, fecha: '2026-12-02', resultado: 'CARGADO'}, {nombre: 'raro.pdf', fecha: '2026-12-02', resultado: 'NO SE PUDO LEER', detalle: 'Formato no reconocido'}]}; };
  DATOS.cajas_pdf_nuevos = () => { throw new Error('no se tendría que pedir'); };
  DATOS.cajas_pdf_bajar = () => { bajados++; return {}; };
  const b = await chromium.launch(), web = await servir();
  try {
    const ctx = await b.newContext({viewport: {width: 390, height: 844}, serviceWorkers: 'block', locale: 'es-AR', timezoneId: 'America/Argentina/Buenos_Aires'});
    const echu = crearECHU(); await ctx.route(URL_ECHU + '**', r => echu.manejar(r));
    await ctx.addInitScript(([u, t]) => { localStorage.setItem('echu_url', u); localStorage.setItem('echu_token', t); }, [URL_ECHU, TOKEN]);
    const page = await ctx.newPage(); const errores = []; page.on('pageerror', e => errores.push(e.message));
    await page.goto(web.url + 'cajas/index.html');
    await page.waitForFunction(() => /1 PDF cargado de Drive/.test(document.getElementById('message')?.textContent || ''), null, {timeout: 20000});
    assert.match(await page.locator('#message').innerText(), /raro\.pdf: Formato no reconocido/);
    const st = await page.evaluate(() => JSON.parse(localStorage.getItem('sashaControlCajasV1')));
    assert.ok(st.reports.some(r => r.filename === cierre.filename), 'quedó en la app lo que cargó ECHU');
    assert.equal(bajados, 0, 'el celular no bajó ningún PDF');
    await page.waitForFunction(() => true); await new Promise(r => setTimeout(r, 4500));
    assert.equal(vueltas, 2, 'v242: si quedaron PDF, pide la vuelta siguiente enseguida');
    assert.equal(echu.pedidos.filter(p => /"accion":"cajas_guardar"/.test(p.cuerpo || '')).length, 0, 'ni volvió a subir Cajas');
    assert.deepEqual(errores, []);
  } finally {
    await b.close(); web.cerrar();
    DATOS.cajas_estado = antes.e; for (const [k, v] of [['cajas_pdf_nuevos', antes.n], ['cajas_pdf_bajar', antes.b], ['cajas_pdf_importar', antes.i]]) { if (v === undefined) delete DATOS[k]; else DATOS[k] = v; }
  }
});

test('v353: un día que estaba cargado y se perdió vuelve solo desde los PDF de Drive (los que ya están no se bajan)', async () => {
  const cierre = await pdfDeLineas(['*** C I E R R E D E C A J A ***', 'Vuelco: 2399 - Miercoles', 'Sucursal: GON-1970 Caja: 0003', 'Cajero/a: FERNANDA',
    'Fecha Cierre: 25/11/2026 19:34', 'Apertura: 25/11/2026 15:33', 'Tickets: 00094568 al 00094579', 'Cantidad de Operaciones: 12',
    'Saldo Inicial Efectivo $ 50950.00', 'Saldo Inicial [TC=1.00] 50950.00', 'Ing. x Venta Efectivo $ 114467.00', 'Ing. x Venta [TC=1.00] 114467.00',
    'Movimientos Efectivo $ 0.00', 'Saldo Final Efectivo $ 165417.00', 'Saldo Final [TC=1.00] 165417.00', 'TOTAL Declarado Efectivo $ 165500.00',
    'T0TAL Declarado [TC=1.00] 165500.00', 'Diferencia Efectivo $ -83.00', 'Diferencia [TC=1.00] -83.00', 'RETIRO EFECTIVO X CIERRE -120000.00', 'Resto en Caja Efectivo $ 45500.00']);
  const antes = {e: DATOS.cajas_estado, n: DATOS.cajas_pdf_nuevos, b: DATOS.cajas_pdf_bajar, h: DATOS.cajas_pdf_hechos, i: DATOS.cajas_pdf_importar};
  const bajados = [];
  const otroDia = {type: 'turnClose', date: '2026-11-24', branch: '01', filename: 'otro nombre.pdf', rows: [{date: '2026-11-24', branch: '01', box: '0001', batch: '1', cashier: 'V', scope: 'Turno PDF', openTime: '09:00', closeTime: '15:00', opening: 0, sales: 100, grossSales: 100, credits: 0, cash: 100, digital: 0, withdrawals: 0, remainder: 100}]};
  DATOS.cajas_estado = {state: {reports: [otroDia], manual: []}, revision: 1, sheetUrl: ''};
  DATOS.cajas_pdf_importar = {leidos: 0, nuevos: 0, errores: 0, resultados: []};
  DATOS.cajas_pdf_nuevos = {archivos: [{id: 'PDF_DIA_OK', nombre: 'otro nombre.pdf', fecha: '2026-11-24', tam: 9000, hecho: 1},
    {id: 'PDF_PERDIDO', nombre: 'cierre caja 0003 vuelco 2399 25.11.26.pdf', fecha: '2026-11-25', tam: 3136, hecho: 1}]};
  DATOS.cajas_pdf_bajar = p => { bajados.push(p.id); return {id: p.id, nombre: 'x.pdf', data: cierre}; };
  DATOS.cajas_pdf_hechos = () => ({hechos: 0});
  const b = await chromium.launch(), web = await servir();
  try {
    const ctx = await b.newContext({serviceWorkers: 'block', timezoneId: 'America/Argentina/Buenos_Aires'});
    const echu = crearECHU(); await ctx.route(URL_ECHU + '**', r => echu.manejar(r));
    await ctx.addInitScript(([u, t]) => { localStorage.setItem('echu_url', u); localStorage.setItem('echu_token', t); }, [URL_ECHU, TOKEN]);
    const page = await ctx.newPage(); const errores = []; page.on('pageerror', e => errores.push(e.message));
    await page.goto(web.url + 'cajas/index.html');
    const guardado = () => echu.pedidos.filter(p => /"accion":"cajas_guardar"/.test(p.cuerpo || '')).map(p => JSON.parse(JSON.parse(p.cuerpo).datos))
      .some(g => g.state.reports.length === 2 && g.state.reports.some(r => r.date === '2026-11-25'));
    for (let i = 0; i < 200 && !guardado(); i++) await page.waitForTimeout(100);
    assert.ok(guardado(), 'el día perdido volvió y se guardó');
    assert.deepEqual(bajados, ['PDF_PERDIDO']);
    assert.deepEqual(errores, []);
  } finally {
    await b.close(); web.cerrar();
    for (const [k, v] of [['cajas_estado', antes.e], ['cajas_pdf_nuevos', antes.n], ['cajas_pdf_bajar', antes.b], ['cajas_pdf_hechos', antes.h], ['cajas_pdf_importar', antes.i]]) { if (v === undefined) delete DATOS[k]; else DATOS[k] = v; }
  }
});

test('v353: con el celular sin lugar, una copia vieja guardada no pisa lo que hay en Google', async () => {
  const antes = DATOS.cajas_estado, antesI = DATOS.cajas_pdf_importar;
  const c = (date, batch) => ({type: 'turnClose', date, branch: '01', filename: batch + '.pdf', rows: [{date, branch: '01', box: '0001', batch, cashier: 'V', scope: 'Turno PDF', openTime: '09:00', closeTime: '15:00', opening: 0, sales: 100, grossSales: 100, credits: 0, cash: 100, digital: 0, withdrawals: 0, remainder: 100}]});
  DATOS.cajas_estado = {state: {reports: [c('2026-11-24', '1'), c('2026-11-25', '2')], manual: []}, revision: 'r2', sheetUrl: ''};
  DATOS.cajas_pdf_importar = {leidos: 0, nuevos: 0, errores: 0, resultados: []};
  const b = await chromium.launch(), web = await servir();
  try {
    const ctx = await b.newContext({serviceWorkers: 'block'});
    const echu = crearECHU(); await ctx.route(URL_ECHU + '**', r => echu.manejar(r));
    await ctx.addInitScript(([u, t, vieja]) => { localStorage.setItem('echu_url', u); localStorage.setItem('echu_token', t);
      localStorage.setItem('sashaControlCajasV1', vieja); localStorage.setItem('cajasPending', 'true'); localStorage.setItem('cajasRevision', 'r2'); },
    [URL_ECHU, TOKEN, JSON.stringify({reports: [c('2026-11-24', '1')], manual: []})]);
    const page = await ctx.newPage();
    await page.goto(web.url + 'cajas/index.html');
    const guardados = () => echu.pedidos.filter(p => /"accion":"cajas_guardar"/.test(p.cuerpo || '')).map(p => JSON.parse(JSON.parse(p.cuerpo).datos));
    for (let i = 0; i < 100 && !guardados().length; i++) await page.waitForTimeout(100);
    assert.ok(guardados().length, 'sincronizó lo pendiente');
    assert.ok(guardados().every(g => g.state.reports.length === 2), 'con los dos días');
  } finally {
    await b.close(); web.cerrar(); DATOS.cajas_estado = antes; if (antesI === undefined) delete DATOS.cajas_pdf_importar; else DATOS.cajas_pdf_importar = antesI;
  }
});

test('v354: un día a medias se completa, aunque la bajada falle una vez en el medio', async () => {
  const cierre = (vuelco, ap, ci) => pdfDeLineas(['*** C I E R R E D E C A J A ***', 'Vuelco: ' + vuelco + ' - Miercoles', 'Sucursal: GON-1970 Caja: 0003', 'Cajero/a: FERNANDA',
    'Fecha Cierre: 25/11/2026 ' + ci, 'Apertura: 25/11/2026 ' + ap, 'Tickets: 00094568 al 00094579', 'Cantidad de Operaciones: 12',
    'Saldo Inicial Efectivo $ 50950.00', 'Saldo Inicial [TC=1.00] 50950.00', 'Ing. x Venta Efectivo $ 114467.00', 'Ing. x Venta [TC=1.00] 114467.00',
    'Movimientos Efectivo $ 0.00', 'Saldo Final Efectivo $ 165417.00', 'Saldo Final [TC=1.00] 165417.00', 'TOTAL Declarado Efectivo $ 165500.00',
    'T0TAL Declarado [TC=1.00] 165500.00', 'Diferencia Efectivo $ -83.00', 'Diferencia [TC=1.00] -83.00', 'RETIRO EFECTIVO X CIERRE -120000.00', 'Resto en Caja Efectivo $ 45500.00']);
  const pdfs = {B: await cierre('2399', '15:33', '19:34'), C: await cierre('2400', '19:35', '20:30')};
  const antes = {e: DATOS.cajas_estado, n: DATOS.cajas_pdf_nuevos, b: DATOS.cajas_pdf_bajar, h: DATOS.cajas_pdf_hechos, i: DATOS.cajas_pdf_importar};
  const yaEsta = {type: 'turnClose', date: '2026-11-25', branch: '01', filename: 'a.pdf', rows: [{date: '2026-11-25', branch: '01', box: '0001', batch: '1', cashier: 'V', scope: 'Turno PDF', openTime: '09:00', closeTime: '15:00', opening: 0, sales: 100, grossSales: 100, credits: 0, cash: 100, digital: 0, withdrawals: 0, remainder: 100}]};
  DATOS.cajas_estado = {state: {reports: [yaEsta], manual: []}, revision: 1, sheetUrl: ''};
  DATOS.cajas_pdf_importar = {leidos: 0, nuevos: 0, errores: 0, resultados: []};
  DATOS.cajas_pdf_nuevos = {archivos: ['a', 'B', 'C'].map(x => ({id: x, nombre: x + '.pdf', fecha: '2026-11-25', tam: 3000, hecho: 1}))};
  let fallo = 0;
  DATOS.cajas_pdf_bajar = p => { if (p.id === 'C' && !fallo++) throw Object.assign(new Error('ocupado'), {status: 503}); return {id: p.id, nombre: p.id, data: pdfs[p.id]}; };
  DATOS.cajas_pdf_hechos = () => ({hechos: 0});
  const b = await chromium.launch(), web = await servir();
  try {
    const ctx = await b.newContext({serviceWorkers: 'block', timezoneId: 'America/Argentina/Buenos_Aires'});
    const echu = crearECHU(); await ctx.route(URL_ECHU + '**', r => echu.manejar(r));
    await ctx.addInitScript(([u, t]) => { localStorage.setItem('echu_url', u); localStorage.setItem('echu_token', t); }, [URL_ECHU, TOKEN]);
    const page = await ctx.newPage(); const errores = []; page.on('pageerror', e => errores.push(e.message));
    await page.goto(web.url + 'cajas/index.html');
    const completo = () => echu.pedidos.filter(p => /"accion":"cajas_guardar"/.test(p.cuerpo || '')).map(p => JSON.parse(JSON.parse(p.cuerpo).datos)).some(g => g.state.reports.length === 3);
    for (let i = 0; i < 300 && !completo(); i++) await page.waitForTimeout(100);
    assert.ok(completo(), 'quedaron los tres');
    assert.ok(fallo >= 1);
    assert.deepEqual(errores, []);
  } finally {
    await b.close(); web.cerrar();
    for (const [k, v] of [['cajas_estado', antes.e], ['cajas_pdf_nuevos', antes.n], ['cajas_pdf_bajar', antes.b], ['cajas_pdf_hechos', antes.h], ['cajas_pdf_importar', antes.i]]) { if (v === undefined) delete DATOS[k]; else DATOS[k] = v; }
  }
});
