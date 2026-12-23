'use strict';

const { pool } = require('./db');
const { notify, audit } = require('./notifications');
const { convertPending, PENDING } = require('./room-notes');

// Al cambiar el mes, lo que quedó pendiente en las habitaciones pasa a incidencia:
// entra en la lista de trabajo con vencimiento, evidencia y aprobación.
async function syncRoomFollowups() {
  const { rows } = await pool.query(
    `SELECT DISTINCT n.alerta_id,n.ubicacion_id FROM alerta_novedades n
     WHERE ${PENDING} AND n.created_at<(date_trunc('month',now() AT TIME ZONE 'America/Argentina/Cordoba') AT TIME ZONE 'America/Argentina/Cordoba')
     ORDER BY 1,2`
  );
  const created = [];
  for (const row of rows) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const incident = await convertPending(client, row.alerta_id, row.ubicacion_id);
      if (incident) await audit(client, 'alerta', incident.id, 'creada_por_seguimiento', null, row);
      await client.query('COMMIT');
      if (incident) created.push(incident);
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }
  if (created.length) {
    const managers = await pool.query("SELECT id FROM usuarios WHERE activo AND rol IN ('jefe_mantenimiento','admin')");
    await notify(managers.rows.map(x => x.id), {
      key: `seguimiento-${created[0].id}`,
      title: created.length === 1 ? 'Un pendiente pasó a incidencia' : `${created.length} pendientes pasaron a incidencias`,
      body: created.slice(0, 5).map(x => `${x.habitacion}: ${x.titulo}`).join(' · ').slice(0, 300),
      url: '/',
    });
  }
  return created;
}

module.exports = { syncRoomFollowups };
