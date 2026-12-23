'use strict';

const { canWorkOnAlert } = require('./maintenance-policy');

// Avance por habitación de cada tarea; se suma al SELECT de alertas (alias a).
const PROGRESS_COLUMNS = `
         (SELECT count(*)::int FROM alerta_lugares l WHERE l.alerta_id=a.id) AS lugares_total,
         (SELECT count(*)::int FROM alerta_lugares l WHERE l.alerta_id=a.id AND l.hecho_at IS NOT NULL) AS lugares_hechos,
         ARRAY(SELECT DISTINCT p.piso FROM alerta_lugares l JOIN ubicaciones p ON p.id=l.ubicacion_id
               WHERE l.alerta_id=a.id AND p.piso IS NOT NULL) AS lugares_pisos`;

// Deja en la tarea las habitaciones de los pisos indicados. Nunca quita una ya marcada.
async function syncChecklist(client, alertaId, pisos) {
  await client.query(
    `DELETE FROM alerta_lugares l USING ubicaciones u
     WHERE u.id=l.ubicacion_id AND l.alerta_id=$1 AND l.hecho_at IS NULL
       AND (u.piso IS NULL OR NOT u.piso = ANY($2::text[]))`,
    [alertaId, pisos]
  );
  await client.query(
    `INSERT INTO alerta_lugares(alerta_id,ubicacion_id)
     SELECT $1,id FROM ubicaciones WHERE activo AND tipo='habitacion' AND piso = ANY($2::text[])
     ON CONFLICT(alerta_id,ubicacion_id) DO NOTHING`,
    [alertaId, pisos]
  );
}

async function listChecklist(client, alertaId) {
  const { rows } = await client.query(
    `SELECT l.ubicacion_id,u.nombre,u.piso,u.tipo,l.hecho_at,h.nombre AS hecho_nombre
     FROM alerta_lugares l JOIN ubicaciones u ON u.id=l.ubicacion_id
     LEFT JOIN usuarios h ON h.id=l.hecho_por
     WHERE l.alerta_id=$1 ORDER BY u.nombre`,
    [alertaId]
  );
  return rows;
}

function validateMark(user, alerta) {
  if (alerta.estado === 'nueva') return { ok: false, status: 409, error: 'Primero hay que tomar o asignar la tarea' };
  if (!['asignada', 'en_proceso'].includes(alerta.estado)) return { ok: false, status: 409, error: 'La tarea ya no admite cambios en las habitaciones' };
  if (!canWorkOnAlert(user, alerta)) return { ok: false, status: 403, error: 'Solo el responsable de la tarea o la jefatura pueden marcar habitaciones' };
  return { ok: true };
}

module.exports = { PROGRESS_COLUMNS, syncChecklist, listChecklist, validateMark };
