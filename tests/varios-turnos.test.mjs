// v359: un día con tres turnos: cada cajera presente puede tener su declaración (datos de prueba).
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {declarationConflict} from '../cajas/team-domain.mjs';

const people = [{id: 'a', shift: 'mañana', present: true}, {id: 'b', shift: 'tarde', present: true}, {id: 'c', shift: 'tarde', present: true}];
const env = (cashierId, shift, date = '2026-11-19') => ({id: cashierId + shift + date, date, cashierId, shift});

test('con tres presentes entra la tercera declaración, aunque repita horario', () => {
  assert.equal(declarationConflict([env('a', 'mañana'), env('b', 'tarde')], env('c', 'tarde'), people), '');
});

test('sigue sin dejar cargar dos veces a la misma cajera ni más cierres que turnos', () => {
  assert.match(declarationConflict([env('a', 'mañana'), env('b', 'tarde')], {...env('b', 'tarde'), id: 'y'}, people.slice(0, 2)), /cierre de este turno/);
  assert.match(declarationConflict([env('b', 'tarde')], {...env('b', 'mañana'), id: 'x'}, people), /Ya cargaste/);
  assert.match(declarationConflict([env('a', 'mañana'), env('b', 'tarde'), env('c', 'tarde')], env('d', 'mañana'), people), /cierre de este turno/);
});

test('un día normal (sin datos de horarios) se comporta igual que antes', () => {
  assert.match(declarationConflict([env('a', 'mañana')], env('b', 'mañana')), /cierre de este turno/);
  assert.match(declarationConflict([env('a', 'mañana'), env('b', 'tarde')], env('c', 'noche')), /todos los cierres/);
});

test('con cobertura sigue habiendo una sola declaración en el día', () => {
  assert.match(declarationConflict([env('a', 'cover')], env('b', 'tarde'), people), /Ya se cargó una declaración/);
});
