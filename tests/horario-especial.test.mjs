// v357: día con horarios especiales (24/12: Fernanda 9:30-13:30, Vanesa 13:30-15:30)
import test from 'node:test';
import assert from 'node:assert/strict';
import {assign, normalizeState} from '../cajas/domain.mjs';
import {reconcileTeam, declarationHours} from '../cajas/team-domain.mjs';

const D = '2026-12-24';
const close = (batch, openTime, closeTime) => ({type: 'turnClose', date: D, branch: '0001', rows: [{date: D, branch: '0001', box: '0001', batch, openTime, closeTime,
  cashier: 'USUARIO CAJA', firstTicket: batch + '0', lastTicket: batch + '9', opening: 0, sales: 100, withdrawals: 0, cash: 0, digital: 100}]});
const envio = (id, shift, start, end) => ({id: 'envio-' + id, date: D, shift, start, end, cashierId: id, cashier: id,
  boxes: [{box: '0001', worked: true, mercadoPago: 100, cuentaDni: 0, other: 0, pendingOrders: 0, expenses: []}]});
const estado = attendance => normalizeState({reports: [close('1', '09:28', '13:31'), close('2', '13:33', '15:32')], manual: [], attendance,
  teamSubmissions: [envio('fernanda', 'tarde', '15:30', '19:30'), envio('vanesa', 'mañana', '09:30', '15:30')]});
const especial = [{date: D, people: [{id: 'vanesa', name: 'Vanesa', shift: 'mañana', start: '13:30', end: '15:30', present: true},
  {id: 'fernanda', name: 'Fernanda', shift: 'tarde', start: '09:30', end: '13:30', present: true}]}];

test('cada cierre queda con quien estuvo y el envío ya mandado con el horario habitual se engancha igual', () => {
  const s = estado(especial);
  reconcileTeam(s);
  assert.deepEqual(s.reports.map(r => assign(s, r.rows[0], 'close').id), ['fernanda', 'vanesa']);
  assert.deepEqual(s.teamApplied.map(k => k.split('|')[0]).sort(), ['envio-fernanda', 'envio-vanesa']);
  assert.deepEqual(declarationHours(s, s.teamSubmissions[0]), {start: '09:30', end: '13:30'});
});

test('sin asistencia guardada ese día se respetan los horarios del envío', () => {
  const s = estado([]);
  assert.deepEqual(declarationHours(s, s.teamSubmissions[0]), {start: '15:30', end: '19:30'});
});
