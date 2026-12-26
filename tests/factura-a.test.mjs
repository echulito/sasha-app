import test from 'node:test';
import assert from 'node:assert/strict';
import {ticketRows, controlStatus, normalizeState} from '../cajas/domain.mjs';

const date = '2026-12-23';
const estado = (ticket, cobro) => normalizeState({manual: [], closedDays: [], expenseReceipts: [], cashiers: [], reports: [
  {type: 'sales', date, branch: '01', rows: [{date, branch: '01', method: 'M PAGO OFFLINE', box: '0001', batch: '2574', ticket, amount: cobro, cashier: 'F', time: '16:52'}]},
  {type: 'tickets', date, branch: '01', rows: [{date, branch: '01', box: '0001', ticket: '0001-00000042', time: '16:52', amount: 3791736, gross: 3791736, discount: 0,
    items: [{code: '1', name: 'A', quantity: 1, gross: 429752, net: 429752}, {code: '2', name: 'B', quantity: 1, gross: 3361984, net: 3361984}]}]},
]});

test('v361: factura A: al ticket sin IVA se le suma el 21% y coincide con el cobro', () => {
  const s = estado('Tk A 0001-00000042', 4588000), [t] = ticketRows(s, date);
  assert.equal(t.amount, 4588000);
  assert.deepEqual(t.items.map(i => i.gross), [520000, 4068000]);
  assert.ok(!controlStatus(s, date).issues.some(x => /no coinciden por comprobante/.test(x)));
});

test('v361: un ticket común (B), o una factura A que no da el 21%, no se toca', () => {
  for (const [ticket, cobro] of [['Tk B 0001-00000042', 4588000], ['Tk A 0001-00000042', 4000000]]) {
    const s = estado(ticket, cobro);
    assert.equal(ticketRows(s, date)[0].amount, 3791736);
    assert.ok(controlStatus(s, date).issues.some(x => /no coinciden por comprobante/.test(x)));
  }
});
