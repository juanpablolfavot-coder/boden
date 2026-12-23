'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { validatePreventiveCompletion } = require('../src/preventive-policy');
const { validateEvidence } = require('../src/evidence');

const img = 'data:image/jpeg;base64,AA==';
const full = { fotos: [img], firma: img, firmante: 'Diego Paz' };

test('un preventivo exige resultado, foto y firma', () => {
  assert.equal(validatePreventiveCompletion({ resultado: 'Revisado' }).ok, false);
  assert.equal(validatePreventiveCompletion(full).ok, false);
  assert.equal(validatePreventiveCompletion({ resultado: 'Revisado y probado', ...full }).ok, true);
});

test('alcanza con el remito, y si está firmado en papel no pide otra firma', () => {
  assert.equal(validateEvidence({ remitos: [img], firma: img, firmante: 'Ana' }).ok, true);
  assert.equal(validateEvidence({ remitos: [img], remito_firmado: true, firmante: 'Ana' }).ok, true);
  assert.match(validateEvidence({ fotos: [img], remito_firmado: true, firmante: 'Ana' }).error, /firma/);
  assert.match(validateEvidence({ remitos: [img], firma: img, firmante: '' }).error, /nombre/);
});

test('rechaza evidencia ausente, excesiva o que no es imagen', () => {
  assert.equal(validateEvidence({ firma: img, firmante: 'Ana' }).ok, false);
  assert.equal(validateEvidence({ ...full, fotos: Array(9).fill(img) }).ok, false);
  assert.equal(validateEvidence({ ...full, fotos: ['data:image/svg+xml;base64,AA=='] }).ok, false);
  assert.equal(validateEvidence({ ...full, fotos: [`data:image/jpeg;base64,${'A'.repeat(1600000)}`] }).ok, false);
});
