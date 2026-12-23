'use strict';

const { canWorkOnAlert } = require('./maintenance-policy');

// Avance por habitación de cada tarea; se suma al SELECT de alertas (alias a).
// Una habitación cuenta como hecha cuando están hechos todos sus equipos.
const ROOMS_TOTAL = '(SELECT count(DISTINCT l.ubicacion_id)::int FROM alerta_lugares l WHERE l.alerta_id=a.id)';
const ROOMS_DONE = `(SELECT count(*)::int FROM (SELECT 1 FROM alerta_lugares l WHERE l.alerta_id=a.id
           GROUP BY l.ubicacion_id HAVING bool_and(l.hecho_at IS NOT NULL)) hechas)`;
const PROGRESS_COLUMNS = `
         ${ROOMS_TOTAL} AS lugares_total,
         ${ROOMS_DONE} AS lugares_hechos,
         ARRAY(SELECT DISTINCT p.piso FROM alerta_lugares l JOIN ubicaciones p ON p.id=l.ubicacion_id
               WHERE l.alerta_id=a.id AND p.piso IS NOT NULL) AS lugares_pisos`;

// Deja en la tarea los equipos de las habitaciones de esos pisos. Nunca quita algo ya marcado.
async function syncChecklist(client, alertaId, pisos, equipos = []) {
  const items = equipos.length ? equipos : [''];
  // Si la lista era general y ahora es de un solo equipo, lo marcado vale para ese equipo.
  if (equipos.length === 1) {
    await client.query(
      `UPDATE alerta_lugares l SET equipo=$2 WHERE l.alerta_id=$1 AND l.equipo=''
         AND NOT EXISTS (SELECT 1 FROM alerta_lugares o WHERE o.alerta_id=$1 AND o.ubicacion_id=l.ubicacion_id AND o.equipo=$2)`,
      [alertaId, equipos[0]]
    );
  }
  await client.query(
    `DELETE FROM alerta_lugares l USING ubicaciones u
     WHERE u.id=l.ubicacion_id AND l.alerta_id=$1 AND l.hecho_at IS NULL
       AND (u.piso IS NULL OR NOT u.piso = ANY($2::text[]) OR NOT l.equipo = ANY($3::text[]))`,
    [alertaId, pisos, items]
  );
  await client.query(
    `INSERT INTO alerta_lugares(alerta_id,ubicacion_id,equipo)
     SELECT $1,u.id,i.equipo FROM ubicaciones u CROSS JOIN unnest($3::text[]) AS i(equipo)
     WHERE u.activo AND u.tipo='habitacion' AND u.piso = ANY($2::text[])
       AND (i.equipo<>'' OR NOT EXISTS (SELECT 1 FROM alerta_lugares o WHERE o.alerta_id=$1 AND o.ubicacion_id=u.id))
     ON CONFLICT(alerta_id,ubicacion_id,equipo) DO NOTHING`,
    [alertaId, pisos, items]
  );
}

async function listChecklist(client, alertaId) {
  const { rows } = await client.query(
    `SELECT l.ubicacion_id,l.equipo,u.nombre,u.piso,u.tipo,l.hecho_at,h.nombre AS hecho_nombre
     FROM alerta_lugares l JOIN ubicaciones u ON u.id=l.ubicacion_id
     LEFT JOIN usuarios h ON h.id=l.hecho_por
     WHERE l.alerta_id=$1 ORDER BY u.nombre,l.equipo`,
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

module.exports = { PROGRESS_COLUMNS, ROOMS_TOTAL, ROOMS_DONE, syncChecklist, listChecklist, validateMark };
