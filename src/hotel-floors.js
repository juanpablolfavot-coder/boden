'use strict';

// Pisos y numeración informados por el hotel: 70 habitaciones en tres niveles.
const FLOORS = Object.freeze([
  { key: 'subsuelo', label: 'Subsuelo', from: 101, to: 114 },
  { key: 'planta_baja', label: 'Planta baja', from: 201, to: 228 },
  { key: 'primer_piso', label: 'Primer piso', from: 301, to: 328 },
]);

const HOTEL_ROOMS = Object.freeze(FLOORS.flatMap(floor =>
  Array.from({ length: floor.to - floor.from + 1 }, (_, i) => ({ name: `Habitación ${floor.from + i}`, floor: floor.key }))
));

const isFloor = value => FLOORS.some(floor => floor.key === value);

module.exports = { FLOORS, HOTEL_ROOMS, isFloor };
