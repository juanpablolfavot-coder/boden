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
  return { ok: true, value: { ubicacion_id: Number(body.ubicacion_id), tipo: body.tipo, texto, foto, prioridad: PRIORITIES.includes(body.prioridad) ? body.prioridad : 'media' } };
}

// Sin las fotos: se piden de a una para que la tarea abra rápido en el celular.
async function listNotes(client, alertaId) {
  const { rows } = await client.query(
    `SELECT n.id,n.ubicacion_id,n.tipo,n.texto,n.foto IS NOT NULL AS tiene_foto,n.created_at,
       u.nombre AS habitacion,p.nombre AS usuario_nombre,n.nueva_alerta_id,
       'BODEN-'||LPAD(x.numero::text,4,'0') AS nueva_codigo,x.estado AS nueva_estado
     FROM alerta_novedades n JOIN ubicaciones u ON u.id=n.ubicacion_id
     LEFT JOIN usuarios p ON p.id=n.usuario_id LEFT JOIN alertas x ON x.id=n.nueva_alerta_id
     WHERE n.alerta_id=$1 ORDER BY n.created_at DESC,n.id DESC`,
    [alertaId]
  );
  return rows;
}

module.exports = { validateNote, listNotes };
