'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { validateMark } = require('../src/room-checklist');
const { validateTransition } = require('../src/maintenance-policy');
const { validateAnnualPlan, taskWindow } = require('../src/annual-plan');

const tecnico = { id: 7, rol: 'mantenimiento' };
const jefe = { id: 1, rol: 'jefe_mantenimiento' };
const evidence = { nota: 'Filtros limpios', ...{fotos:['data:image/jpeg;base64,AA=='],firma:'data:image/png;base64,AA==',firmante:'Diego Paz'} };

test('solo el responsable o la jefatura marcan habitaciones de una tarea en curso', () => {
  assert.equal(validateMark(tecnico, { estado: 'en_proceso', asignado_a: 7 }).ok, true);
  assert.equal(validateMark(jefe, { estado: 'asignada', asignado_a: 7 }).ok, true);
  assert.equal(validateMark(tecnico, { estado: 'en_proceso', asignado_a: 8 }).status, 403);
  assert.equal(validateMark(jefe, { estado: 'nueva' }).status, 409);
  assert.equal(validateMark(jefe, { estado: 'cerrada', asignado_a: 7 }).status, 409);
});

test('el técnico no cierra una tarea parcial y la jefatura sí puede', () => {
  const partial = { estado: 'en_proceso', asignado_a: 7, lugares_total: 28, lugares_hechos: 12 };
  assert.match(validateTransition(tecnico, partial, 'resuelta', evidence).error, /Faltan completar 16 habitaciones/);
  assert.equal(validateTransition(jefe, partial, 'resuelta', evidence).ok, true);
  assert.equal(validateTransition(tecnico, { ...partial, lugares_hechos: 28 }, 'resuelta', evidence).ok, true);
});

test('la actividad anual acepta solo pisos del hotel', () => {
  assert.deepEqual(validateAnnualPlan({ pisos: ['primer_piso', 'primer_piso'] }, { partial: true }).value, { pisos: ['primer_piso'] });
  assert.deepEqual(validateAnnualPlan({ pisos: [] }, { partial: true }).value, { pisos: [] });
  assert.equal(validateAnnualPlan({ pisos: ['terraza'] }, { partial: true }).ok, false);
});

test('los equipos se limpian, no se repiten y necesitan un piso', () => {
  const check = body => validateAnnualPlan(body, { partial: true });
  assert.deepEqual(check({ pisos: ['subsuelo'], equipos: [' Fancoil ', 'fancoil', 'Caja  fuerte'] }).value.equipos, ['Fancoil', 'Caja fuerte']);
  assert.equal(check({ pisos: [], equipos: ['Fancoil'] }).ok, false);
  assert.equal(check({ equipos: ['x'] }).ok, false);
  assert.deepEqual(check({ equipos: [] }).value, { equipos: [] });
});

test('el plazo respeta los días elegidos y el largo de cada mes', () => {
  assert.deepEqual(taskWindow({ dia_desde: 5, dia_hasta: 20 }, 2026, 12), { from: '2026-12-05', to: '2026-12-20' });
  assert.deepEqual(taskWindow({ dia_desde: 1, dia_hasta: 31 }, 2027, 2), { from: '2027-02-01', to: '2027-02-28' });
  assert.equal(validateAnnualPlan({ dia_desde: 20, dia_hasta: 5 }, { partial: true }).ok, false);
  assert.equal(validateAnnualPlan({ dia_desde: 0, dia_hasta: 5 }, { partial: true }).ok, false);
});
