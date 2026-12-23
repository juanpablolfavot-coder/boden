'use strict';

const { isImage } = require('./evidence');

// comentario: cómo quedó la habitación. problema: algo del trabajo en curso.
// ajeno: otra falla; genera su propia incidencia para esa habitación.
const NOTE_TYPES = Object.freeze(['comentario', 'problema', 'ajeno']);
const PRIORITIES = ['urgente', 'alta', 'media', 'baja'];

function validateNote(body = {}) {
  const fail = error => ({ ok: false, status: 400, error });
  const texto = String(body.texto ?? '').trim().slice(0, 2000);
  const foto = body.foto || null;
  if (!/^\d{1,9}$/.test(String(body.ubicacion_id ?? ''))) return fail('Elegí la habitación');
  if (!NOTE_TYPES.includes(body.tipo)) return fail('Indicá si es un comentario o un problema');
  if (foto && !isImage(foto)) return fail('La foto no es válida o es demasiado grande');
  if (body.tipo !== 'comentario' && texto.length < 5) return fail('Contá cuál es el problema');
  if (texto.length < 3 && !foto) return fail('Escribí un comentario o sumá una foto');
  return { ok: true, value: { ubicacion_id: Number(body.ubicacion_id), tipo: body.tipo, texto, foto, seguir: body.tipo === 'problema' || (body.tipo === 'comentario' && body.seguir === true), prioridad: PRIORITIES.includes(body.prioridad) ? body.prioridad : 'media' } };
}

// Todo problema queda pendiente; un comentario, solo si pidieron revisarlo.
const PENDING = "n.tipo<>'ajeno' AND (n.seguir OR n.tipo='problema') AND n.resuelta_at IS NULL AND n.nueva_alerta_id IS NULL";
const code = numero => `BODEN-${String(numero).padStart(4, '0')}`;

// Sin las fotos: se piden de a una para que la tarea abra rápido en el celular.
const NOTE_SELECT = `SELECT n.id,n.alerta_id,n.ubicacion_id,n.tipo,n.texto,n.foto IS NOT NULL AS tiene_foto,n.created_at,
       (${PENDING}) AS pendiente,n.resuelta_at,r.nombre AS resuelta_nombre,
       u.nombre AS habitacion,p.nombre AS usuario_nombre,n.nueva_alerta_id,
       'BODEN-'||LPAD(x.numero::text,4,'0') AS nueva_codigo,x.estado AS nueva_estado,
       a.titulo AS tarea,'BODEN-'||LPAD(a.numero::text,4,'0') AS tarea_codigo
     FROM alerta_novedades n JOIN ubicaciones u ON u.id=n.ubicacion_id JOIN alertas a ON a.id=n.alerta_id
     LEFT JOIN usuarios p ON p.id=n.usuario_id LEFT JOIN usuarios r ON r.id=n.resuelta_por
     LEFT JOIN alertas x ON x.id=n.nueva_alerta_id`;

async function listNotes(client, alertaId) {
  return (await client.query(`${NOTE_SELECT} WHERE n.alerta_id=$1 ORDER BY n.created_at DESC,n.id DESC`, [alertaId])).rows;
}

// Lo que se informó de estas mismas habitaciones en meses anteriores de la actividad.
async function listHistory(client, alertaId) {
  return (await client.query(
    `${NOTE_SELECT}
     JOIN mantenimiento_anual_ejecuciones e ON e.alerta_id=n.alerta_id
     JOIN mantenimiento_anual_ejecuciones actual ON actual.plan_id=e.plan_id AND actual.alerta_id=$1
     WHERE (e.anio,e.mes)<(actual.anio,actual.mes) AND n.created_at>now()-interval '18 months'
       AND n.ubicacion_id IN (SELECT ubicacion_id FROM alerta_lugares WHERE alerta_id=$1)
     ORDER BY n.created_at DESC,n.id DESC LIMIT 80`,
    [alertaId]
  )).rows;
}

async function listPending(client) {
  return (await client.query(`${NOTE_SELECT} WHERE ${PENDING} ORDER BY n.created_at,n.id LIMIT 300`)).rows;
}

// Junta en una sola incidencia lo pendiente de una habitación dentro de una tarea.
async function convertPending(client, alertaId, ubicacionId, userId = null) {
  const { rows } = await client.query(
    `SELECT n.id,n.texto,n.foto,n.usuario_id FROM alerta_novedades n
     WHERE n.alerta_id=$1 AND n.ubicacion_id=$2 AND ${PENDING} ORDER BY n.created_at,n.id FOR UPDATE OF n`,
    [alertaId, ubicacionId]
  );
  if (!rows.length) return null;
  const { rows: [tarea] } = await client.query(
    'SELECT a.numero,a.titulo,u.nombre AS habitacion FROM alertas a, ubicaciones u WHERE a.id=$1 AND u.id=$2', [alertaId, ubicacionId]);
  const textos = rows.map(x => x.texto).filter(Boolean);
  const first = (textos[0] || `Revisar lo informado en ${tarea.habitacion}`).split('\n')[0];
  const origen = `${code(tarea.numero)} · ${tarea.titulo}`;
  const { rows: [nueva] } = await client.query(
    `INSERT INTO alertas(numero,titulo,descripcion,ubicacion_id,prioridad,reportado_por,vence_at)
     VALUES(nextval('alerta_numero_seq'),$1,$2,$3,'media',$4,
       ((date_trunc('month',now() AT TIME ZONE 'America/Argentina/Cordoba')+interval '1 month'-interval '1 minute') AT TIME ZONE 'America/Argentina/Cordoba'))
     RETURNING id,numero,titulo`,
    [first.length > 90 ? `${first.slice(0, 87)}…` : first, `${textos.map(x => (textos.length > 1 ? `• ${x}` : x)).join('\n')}\n\nQuedó pendiente en la tarea ${origen}.`.trim(), ubicacionId, rows[0].usuario_id]
  );
  await client.query(
    'INSERT INTO alerta_historial(alerta_id,evento,usuario_id,nota) VALUES($1,$2,$3,$4)',
    [nueva.id, userId ? 'Alerta creada desde una novedad' : 'Creada por seguimiento mensual', userId, `Pendiente de ${origen}`]
  );
  for (const row of rows) if (row.foto) await client.query("INSERT INTO adjuntos(alerta_id,url,tipo) VALUES($1,$2,'problema')", [nueva.id, row.foto]);
  await client.query('UPDATE alerta_novedades SET nueva_alerta_id=$1 WHERE id=ANY($2::bigint[])', [nueva.id, rows.map(x => x.id)]);
  return { ...nueva, codigo: code(nueva.numero), habitacion: tarea.habitacion };
}

module.exports = { validateNote, listNotes, listHistory, listPending, convertPending, PENDING };
