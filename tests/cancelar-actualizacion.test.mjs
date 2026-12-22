import {test} from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
const h=fs.readFileSync(new URL('../index.html',import.meta.url),'utf8');
test('v348: la tarjeta del agente deja cancelar también mientras ECHU actualiza',()=>{
  assert.ok(h.includes("(activa?'<div class=\"btns\"><button class=\"btn sec\" id=\"agcancelar\""));
  assert.ok(h.includes("o.estado==='ACTUALIZANDO_ECHU'?'Cancelar actualización':'Cancelar descarga'"));
  assert.ok(!h.includes("activa&&o.estado!=='ACTUALIZANDO_ECHU'"));
});
