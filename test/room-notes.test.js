'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { validateNote } = require('../src/room-notes');

const foto = 'data:image/jpeg;base64,AA==';

test('un comentario puede ser texto o solo una foto', () => {
  assert.equal(validateNote({ ubicacion_id: 5, tipo: 'comentario', texto: 'Quedó bien' }).ok, true);
  assert.equal(validateNote({ ubicacion_id: 5, tipo: 'comentario', foto }).ok, true);
  assert.equal(validateNote({ ubicacion_id: 5, tipo: 'comentario' }).ok, false);
});

test('un problema exige explicación y habitación', () => {
  assert.equal(validateNote({ ubicacion_id: 5, tipo: 'ajeno', foto }).ok, false);
  assert.equal(validateNote({ tipo: 'problema', texto: 'Pierde agua' }).ok, false);
  assert.equal(validateNote({ ubicacion_id: 5, tipo: 'otro', texto: 'Pierde agua' }).ok, false);
  assert.equal(validateNote({ ubicacion_id: 5, tipo: 'ajeno', texto: 'Pierde agua', prioridad: 'x' }).value.prioridad, 'media');
});

test('los problemas quedan pendientes; los comentarios, solo si lo piden', () => {
  const follow = body => validateNote({ ubicacion_id: 5, texto: 'Pierde agua', ...body }).value.seguir;
  assert.equal(follow({ tipo: 'problema' }), true);
  assert.equal(follow({ tipo: 'comentario' }), false);
  assert.equal(follow({ tipo: 'comentario', seguir: true }), true);
  assert.equal(follow({ tipo: 'ajeno', seguir: true }), false);
});
