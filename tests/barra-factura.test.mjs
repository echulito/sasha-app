// v358: código de barras nuevo de la factura (TORNADO 99345)
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
const s=fs.readFileSync(new URL('../index.html',import.meta.url),'utf8');
const linea=n=>{const a=s.indexOf('function '+n+'(');return s.slice(a,s.indexOf('\n/*',a)<0?undefined:s.indexOf('\n',s.indexOf(n==='eanOk'?'return (10-':"' (no tenía).')}",a)))};
const eanOk=new Function(linea('eanOk')+';return eanOk')();
const txt=new Function('esc',linea('fcBarraTxt')+';return fcBarraTxt')(x=>String(x));

test('solo un código de barras bien leído se conserva al corregir',()=>{
  assert.equal(eanOk('7790250056881'),true);
  assert.equal(eanOk('7798226800027'),false);
  assert.equal(eanOk('8139'),false);
  assert.match(s,/deja\?puesto:\(p\.barras\|\|p\.codigo\)/);
});
test('el aviso dice qué pasa con el código viejo',()=>{
  const c={nueva:'7790250056881',vieja:'7790250057093',agente:true};
  assert.match(txt({...c,borrar:true}),/agrega en Civil al cargar y borra el viejo 7790250057093/);
  assert.match(txt({...c,borrar:false}),/se borra cuando se termine su stock/);
  assert.match(txt({nueva:'1',vieja:'',agente:false}),/agregalo en Civil \(no tenía\)/);
});
