'use strict';

const { pool } = require('./db');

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

// Se ejecuta una sola vez (queda registrada en el manifest del respaldo). Después
// manda lo que se edite en "Sectores del hotel": no se recrea ni se pisa nada.
async function ensureHotelRooms() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query("SELECT pg_advisory_xact_lock(hashtext('boden-pisos-habitaciones-20261223'))");
    await client.query('CREATE SCHEMA IF NOT EXISTS boden_backup_20261223');
    const existing = await client.query("SELECT to_regclass('boden_backup_20261223.manifest') AS name");
    if (existing.rows[0].name) {
      await client.query('COMMIT');
      return null;
    }
    await client.query('CREATE TABLE boden_backup_20261223.ubicaciones AS TABLE public.ubicaciones WITH DATA');

    const names = HOTEL_ROOMS.map(room => room.name);
    const floors = HOTEL_ROOMS.map(room => room.floor);
    const assigned = await client.query(
      `UPDATE ubicaciones u SET piso=h.piso
       FROM unnest($1::text[],$2::text[]) AS h(nombre,piso)
       WHERE u.tipo='habitacion' AND lower(u.nombre)=lower(h.nombre)`,
      [names, floors]
    );
    const created = await client.query(
      `INSERT INTO ubicaciones(tipo,nombre,piso)
       SELECT 'habitacion',h.nombre,h.piso FROM unnest($1::text[],$2::text[]) AS h(nombre,piso)
       WHERE NOT EXISTS (SELECT 1 FROM ubicaciones u WHERE lower(u.nombre)=lower(h.nombre))`,
      [names, floors]
    );
    // Las numeradas que no existen en el hotel se deshabilitan, nunca se borran:
    // conservan sus incidencias y se pueden volver a habilitar.
    const disabled = await client.query(
      `UPDATE ubicaciones SET activo=false
       WHERE activo AND tipo='habitacion' AND nombre ~* '^habitación [0-9]{3}$' AND piso IS NULL`
    );
    const counts = { asignadas: assigned.rowCount, creadas: created.rowCount, deshabilitadas: disabled.rowCount };
    await client.query(`CREATE TABLE boden_backup_20261223.manifest (
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      motivo TEXT NOT NULL,
      conteos JSONB NOT NULL
    )`);
    await client.query(
      'INSERT INTO boden_backup_20261223.manifest(motivo,conteos) VALUES($1,$2)',
      ['Antes de dividir las habitaciones por piso', JSON.stringify(counts)]
    );
    await client.query('COMMIT');
    console.log(`[BODEN] Habitaciones por piso: ${counts.asignadas} asignadas, ${counts.creadas} creadas, ${counts.deshabilitadas} deshabilitadas.`);
    return counts;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

module.exports = { FLOORS, HOTEL_ROOMS, isFloor, ensureHotelRooms };
