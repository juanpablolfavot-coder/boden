'use strict';

process.env.DATABASE_URL ||= 'postgres://localhost/test';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { FLOORS, HOTEL_ROOMS, isFloor } = require('../src/hotel-rooms');

test('el hotel tiene 70 habitaciones en tres niveles', () => {
  const count = key => HOTEL_ROOMS.filter(room => room.floor === key).length;
  assert.equal(HOTEL_ROOMS.length, 70);
  assert.deepEqual([count('subsuelo'), count('planta_baja'), count('primer_piso')], [14, 28, 28]);
  assert.equal(HOTEL_ROOMS[0].name, 'Habitación 101');
  assert.equal(HOTEL_ROOMS.at(-1).name, 'Habitación 328');
  assert.equal(isFloor('segundo_piso'), false);
});

test('la interfaz, el servidor y la base usan los mismos pisos', () => {
  const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
  for (const floor of FLOORS) {
    assert.ok(read('public/operations.js').includes(`['${floor.key}','${floor.label}']`));
    assert.ok(read('db/schema.sql').includes(`'${floor.key}'`));
  }
});
