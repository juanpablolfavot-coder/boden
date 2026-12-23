'use strict';

process.env.DATABASE_URL ||= 'postgres://localhost/test';
const test = require('node:test');
const assert = require('node:assert/strict');
const { validateDecision } = require('../src/annual-decisions');

const now = '2026-12-23';
const base = { motivo: 'Faltó el repuesto', decidio: 'Juan' };
const check = (body, manager = true) => validateDecision({ ...base, ...body }, manager, now);

test('la jefatura explica, dice quién decidió y qué se hace', () => {
  assert.equal(check({ decision: 'no' }).ok, true);
  assert.equal(check({ decision: 'no', motivo: '' }).ok, false);
  assert.equal(check({ decision: 'no', decidio: '' }).ok, false);
  assert.equal(check({}).ok, false);
});

test('la nueva fecha y el nuevo mes son futuros y reales', () => {
  assert.equal(check({ decision: 'plazo', fecha: '2026-12-30' }).ok, true);
  assert.equal(check({ decision: 'plazo', fecha: '2026-12-20' }).ok, false);
  assert.equal(check({ decision: 'plazo', fecha: '2027-02-31' }).ok, false);
  assert.deepEqual([check({ decision: 'mes', mes: '2027-01' }).value.anio, check({ decision: 'mes', mes: '2027-01' }).value.mes], [2027, 1]);
  assert.equal(check({ decision: 'mes', mes: '2026-12' }).ok, false);
  assert.equal(check({ decision: 'mes', mes: '2028-01' }).ok, false);
});

test('el técnico informa el motivo pero no decide', () => {
  assert.equal(check({}, false).value.decision, null);
  assert.equal(check({ decision: 'no' }, false).status, 403);
});
