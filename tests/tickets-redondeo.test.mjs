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
// v308 (ECHU 8.73): 15/12, caja 1: 2 centavos con 11 tickets con centavos (ISSUE ACTIVADOR a $0,01): se acepta 1 centavo por ticket con centavos.
const dos = (total) => `SASHA PERFUMERIAS   Página: 001
Ventas con Excepciones - (15/12/2026 al 15/12/2026) - Redondeo de Ley incluido
15/12/2026 GON-1970   0001   2   ${total}   0   0.00
Total:   2   ${total}   0   0.00
15/12/2026   - Pto. de Venta: 0001 -   Sucursal: GON-1970
Tk Nº 0001-00123520
51496 ISSUE ACTIVADOR 20 VOLUMENES   1   0.01   0.00%
15137 ISSUE SACHET COLORACION N 9   1   3400.00   0.00%
Descuento:   0.00%   12:51 hs   Importe:   3400.01
Tk Nº 0001-00123526
26834 ISSUE SACHET COLORACION N 1A   2   6800.00   0.00%
51496 ISSUE ACTIVADOR 20 VOLUMENES   2   0.02   0.00%
Descuento:   0.00%   14:43 hs   Importe:   6800.02
`;
test('tickets: 2 centavos de redondeo en una caja con 2 tickets con centavos se aceptan', () => {
  const r = parseReport(dos('10200.01'));
  assert.equal(r.ticketCount, 2); assert.equal(r.roundingDifference, 2);
});
test('tickets: 3 centavos con 2 tickets con centavos siguen siendo error', () => {
  assert.throws(() => parseReport(dos('10200.00')), /no coinciden con el total del reporte|Total por caja inconsistente/);
});
