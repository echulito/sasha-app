// v233: Civil redondea el total de cada caja ("Redondeo de Ley incluido"): el 28/11 la suma de los tickets daba
// $1.089.136,44 y el reporte $1.089.136,42 (1 centavo por caja) y el PDF de tickets no se podía importar.
import test from 'node:test'; import assert from 'node:assert/strict';
import {parseReport} from '../cajas/parser.mjs';
const armar = (c1, c3, total) => `SASHA PERFUMERIAS   Página: 001
Ventas con Excepciones - (28/11/2026 al 28/11/2026) - Redondeo de Ley incluido
28/11/2026 GON-1970   0001   1   ${c1}   0   0.00
28/11/2026 GON-1970   0003   1   ${c3}   0   0.00
Total:   2   ${total}   0   0.00
28/11/2026   - Pto. de Venta: 0001 -   Sucursal: GON-1970
Tk Nº 0001-00122981
55583 INFLUENCIA REPELENTE X 200 ML   1   4999.01   0.00%
Descuento:   0.00%   09:55 hs   Importe:   4999.01
28/11/2026   - Pto. de Venta: 0003 -   Sucursal: GON-1970
Tk Nº 0003-00050001
49151 DOVE   JAB   ORIGINAL X 90 GRS   1   2399.01   0.00%
Descuento:   0.00%   10:01 hs   Importe:   2399.01
`;
test('tickets: 1 centavo de redondeo por caja se acepta', () => {
  const r = parseReport(armar('4999.00', '2399.00', '7398.00'));
  assert.equal(r.type, 'tickets');
  assert.equal(r.ticketCount, 2);
  assert.equal(r.roundingDifference, 2);
});
test('tickets: más diferencia que eso sigue siendo error', () => {
  assert.throws(() => parseReport(armar('4999.01', '2399.01', '7397.99')), /no coinciden con el total del reporte/);
});
