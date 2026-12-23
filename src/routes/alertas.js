const express = require('express');
const { pool } = require('../db');
const { auth, requireRole } = require('../auth');
const { maintenanceUserIds } = require('../push');
const { notify, audit } = require('../notifications');
const { validateTransition, isManager } = require('../maintenance-policy');
const { validateEvidence, saveEvidence } = require('../evidence');
const { planInfo } = require('../annual-decisions');
const { validateNote, listNotes, listHistory, listPending, convertPending } = require('../room-notes');
const { PROGRESS_COLUMNS, listChecklist, validateMark } = require('../room-checklist');

const router = express.Router();

const PRIOS = ['urgente', 'alta', 'media', 'baja'];

// SELECT con joins y código formateado BODEN-0001
const SELECT_ALERTA = `
  SELECT a.*,
         ('BODEN-' || LPAD(a.numero::text, 4, '0')) AS codigo,
         c.nombre  AS categoria,
         u.nombre  AS ubicacion,
         u.tipo    AS ubicacion_tipo,
         u.piso    AS ubicacion_piso,
         ur.nombre AS reportado_nombre,
         ua.nombre AS asignado_nombre,
         e.nombre AS equipo_nombre,
         e.codigo AS equipo_codigo,
         uv.nombre AS verificado_nombre,${PROGRESS_COLUMNS}
  FROM alertas a
  LEFT JOIN categorias c  ON c.id = a.categoria_id
  LEFT JOIN ubicaciones u ON u.id = a.ubicacion_id
  LEFT JOIN usuarios ur   ON ur.id = a.reportado_por
  LEFT JOIN usuarios ua   ON ua.id = a.asignado_a
  LEFT JOIN equipos e     ON e.id = a.equipo_id
  LEFT JOIN usuarios uv   ON uv.id = a.verificada_por
`;

async function registrarHistorial(alertaId, evento, usuarioId, nota, client = pool) {
  await client.query(
    'INSERT INTO alerta_historial (alerta_id, evento, usuario_id, nota) VALUES ($1,$2,$3,$4)',
    [alertaId, evento, usuarioId, nota || null]
  );
}

async function getAlerta(id) {
  const { rows } = await pool.query(`${SELECT_ALERTA} WHERE a.id = $1`, [id]);
  return rows[0];
}

function canSeeAlert(user, alerta) {
  return !['recepcion', 'mucama', 'personal'].includes(user.rol) || Number(alerta.reportado_por) === Number(user.id);
}

// GET /api/alertas?estado=&prioridad=&asignado=&mias=
router.get('/', auth, async (req, res) => {
  try {
    const { estado, prioridad, asignado, mias, abiertas } = req.query;
    const where = [];
    const params = [];
    if (estado)    { params.push(estado);    where.push(`a.estado = $${params.length}`); }
    if (prioridad) { params.push(prioridad);  where.push(`a.prioridad = $${params.length}`); }
    if (asignado)  { params.push(asignado);   where.push(`a.asignado_a = $${params.length}`); }
    if (mias === '1')     { params.push(req.user.id); where.push(`a.asignado_a = $${params.length}`); }
    if (abiertas === '1') { where.push(`a.estado NOT IN ('cerrada','cancelada')`); }
    if (req.query.vip === '1') { where.push(`a.vip = TRUE`); }

    // Los que solo reportan ven únicamente lo suyo.
    if (['recepcion', 'mucama', 'personal'].includes(req.user.rol)) {
      params.push(req.user.id);
      where.push(`a.reportado_por = $${params.length}`);
    }

    const sql = `${SELECT_ALERTA} ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
      ORDER BY
        CASE a.prioridad WHEN 'urgente' THEN 0 WHEN 'alta' THEN 1 WHEN 'media' THEN 2 ELSE 3 END,
        a.created_at DESC`;
    const { rows } = await pool.query(sql, params);
    res.json(rows);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Error al listar alertas' });
  }
});

// POST /api/alertas  (reportar)
router.post('/', auth, async (req, res) => {
  const { titulo, descripcion, categoria_id, ubicacion_id, equipo_id, prioridad, foto, vip } = req.body || {};
  if (!titulo || !ubicacion_id) {
    return res.status(400).json({ error: 'Faltan título y ubicación' });
  }
  const prio = PRIOS.includes(prioridad) ? prioridad : 'media';
  try {
    const num = (await pool.query("SELECT nextval('alerta_numero_seq') AS n")).rows[0].n;
    const { rows } = await pool.query(
      `INSERT INTO alertas (numero, titulo, descripcion, categoria_id, ubicacion_id, equipo_id, prioridad, reportado_por, vip)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
      [num, titulo.trim(), descripcion || null, categoria_id || null, ubicacion_id, equipo_id || null, prio, req.user.id, !!vip]
    );
    const id = rows[0].id;
    await registrarHistorial(id, 'Alerta creada', req.user.id, `Prioridad ${prio}`);
    if (foto && typeof foto === 'string' && foto.startsWith('data:image')) {
      await pool.query('INSERT INTO adjuntos (alerta_id, url, tipo) VALUES ($1,$2,$3)', [id, foto, 'problema']);
    }
    const alerta = await getAlerta(id);

    // Push a mantenimiento + jefe
    const ids = await maintenanceUserIds();
    await notify(ids, {
      key: `alerta-nueva-${id}`,
      title: prio === 'urgente' ? '🔴 Alerta URGENTE' : 'Nueva alerta',
      body: `${alerta.codigo} · ${alerta.titulo} (${alerta.ubicacion})`,
      url: '/',
    });

    res.status(201).json(alerta);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Error al crear la alerta' });
  }
});

const canMaintain = user => ['mantenimiento', 'jefe_mantenimiento', 'admin'].includes(user.rol);

// GET /api/alertas/pendientes  -> novedades de habitaciones sin resolver (jefatura)
router.get('/pendientes', auth, requireRole('jefe_mantenimiento', 'admin'), async (req, res) => {
  try {
    res.json(await listPending(pool));
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'No se pudieron cargar los pendientes' });
  }
});

// GET /api/alertas/:id
router.get('/:id', auth, async (req, res) => {
  const alerta = await getAlerta(req.params.id);
  if (!alerta) return res.status(404).json({ error: 'Alerta no encontrada' });
  if (!canSeeAlert(req.user, alerta)) return res.status(403).json({ error: 'No tenés acceso a esta alerta' });
  const adj = await pool.query(
    'SELECT url, tipo, detalle, created_at FROM adjuntos WHERE alerta_id = $1 ORDER BY created_at, id',
    [req.params.id]
  );
  alerta.adjuntos = adj.rows;
  alerta.lugares = alerta.lugares_total ? await listChecklist(pool, alerta.id) : [];
  alerta.novedades = alerta.lugares_total ? await listNotes(pool, alerta.id) : [];
  alerta.plan_anual = canMaintain(req.user) ? await planInfo(pool, alerta.id) : null;
  alerta.antecedentes = alerta.lugares_total && canMaintain(req.user) ? await listHistory(pool, alerta.id) : [];
  res.json(alerta);
});

// GET /api/alertas/:id/historial
router.get('/:id/historial', auth, async (req, res) => {
  const alerta = await getAlerta(req.params.id);
  if (!alerta) return res.status(404).json({ error: 'Alerta no encontrada' });
  if (!canSeeAlert(req.user, alerta)) return res.status(403).json({ error: 'No tenés acceso a esta alerta' });
  const { rows } = await pool.query(
    `SELECT h.*, u.nombre AS usuario_nombre
     FROM alerta_historial h LEFT JOIN usuarios u ON u.id = h.usuario_id
     WHERE h.alerta_id = $1 ORDER BY h.created_at ASC`,
    [req.params.id]
  );
  res.json(rows);
});

// PATCH /api/alertas/:id/tomar  (operario se la asigna y arranca)
router.patch('/:id/tomar', auth, requireRole('mantenimiento', 'jefe_mantenimiento', 'admin'), async (req, res) => {
  const alerta = await getAlerta(req.params.id);
  if (!alerta) return res.status(404).json({ error: 'No encontrada' });
  if (alerta.estado !== 'nueva' || alerta.asignado_a) {
    return res.status(409).json({ error: 'Esta alerta ya fue tomada' });
  }
  await pool.query(
    `UPDATE alertas SET asignado_a = $1, estado = 'asignada', tomada_at = now() WHERE id = $2`,
    [req.user.id, alerta.id]
  );
  await registrarHistorial(alerta.id, 'Tomó la alerta', req.user.id, null);
  res.json(await getAlerta(alerta.id));
});

// PATCH /api/alertas/:id/asignar  (jefe asigna a alguien)
router.patch('/:id/asignar', auth, requireRole('jefe_mantenimiento', 'admin'), async (req, res) => {
  const { asignado_a } = req.body || {};
  let { vence_at } = req.body || {};
  // El formulario manda la hora local sin huso; sin esto la base la toma como UTC.
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(vence_at || '')) vence_at += '-03:00';
  if (!asignado_a) return res.status(400).json({ error: 'Falta el operario' });
  const alerta = await getAlerta(req.params.id);
  if (!alerta) return res.status(404).json({ error: 'No encontrada' });
  const tecnico = await pool.query("SELECT id FROM usuarios WHERE id=$1 AND activo AND rol IN ('mantenimiento','jefe_mantenimiento')", [asignado_a]);
  if (!tecnico.rowCount) return res.status(400).json({ error: 'Seleccioná un técnico activo' });
  if (vence_at && Number.isNaN(Date.parse(vence_at))) return res.status(400).json({ error: 'Vencimiento inválido' });

  await pool.query(
    `UPDATE alertas SET asignado_a=$1,vence_at=$2,estado='asignada',tomada_at=COALESCE(tomada_at,now()),verificada_por=NULL,verificada_at=NULL,verificacion_nota=NULL WHERE id=$3`,
    [asignado_a, vence_at || null, alerta.id]
  );
  const upd = await getAlerta(alerta.id);
  await registrarHistorial(alerta.id, 'Asignada', req.user.id, `A ${upd.asignado_nombre}`);
  await audit(pool,'alerta',alerta.id,'asignada',req.user.id,{asignado_a:Number(asignado_a),vence_at:vence_at||null});
  await notify([Number(asignado_a)], {
    key: `alerta-asignada-${alerta.id}-${asignado_a}`,
    title: 'Te asignaron una alerta',
    body: `${upd.codigo} · ${upd.titulo} (${upd.ubicacion})`,
    url: '/',
  });
  res.json(upd);
});

// PATCH /api/alertas/:id/lugares/:lugar  { hecho, equipo }  (sin equipo = toda la habitación)
router.patch('/:id/lugares/:lugar', auth, requireRole('mantenimiento', 'jefe_mantenimiento', 'admin'), async (req, res) => {
  const { hecho, equipo } = req.body || {};
  if (![req.params.id, req.params.lugar].every(x => /^\d{1,9}$/.test(x)) || typeof hecho !== 'boolean' || (equipo !== undefined && typeof equipo !== 'string')) return res.status(400).json({ error: 'Datos inválidos' });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const alerta = (await client.query('SELECT * FROM alertas WHERE id=$1 FOR UPDATE', [req.params.id])).rows[0];
    const check = alerta ? validateMark(req.user, alerta) : { ok: false, status: 404, error: 'No encontrada' };
    if (!check.ok) {
      await client.query('ROLLBACK');
      return res.status(check.status).json({ error: check.error });
    }
    // Si ya estaba marcada se conserva quién y cuándo la hizo.
    const mark = await client.query(
      `UPDATE alerta_lugares SET
         hecho_at=CASE WHEN $3 THEN COALESCE(hecho_at,now()) END,
         hecho_por=CASE WHEN $3 THEN COALESCE(hecho_por,$4::int) END
       WHERE alerta_id=$1 AND ubicacion_id=$2 AND ($5::text IS NULL OR equipo=$5)`,
      [alerta.id, req.params.lugar, hecho, req.user.id, equipo ?? null]
    );
    if (!mark.rowCount) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Esa habitación o equipo no es parte de la tarea' });
    }
    if (hecho && alerta.estado === 'asignada') {
      await client.query("UPDATE alertas SET estado='en_proceso' WHERE id=$1", [alerta.id]);
      await registrarHistorial(alerta.id, 'Trabajo iniciado', req.user.id, 'Al marcar la primera habitación', client);
    }
    await audit(client, 'alerta', alerta.id, hecho ? 'habitacion_marcada' : 'habitacion_desmarcada', req.user.id, { ubicacion_id: Number(req.params.lugar), equipo: equipo ?? null });
    const lugares = await listChecklist(client, alerta.id);
    await client.query('COMMIT');
    res.json({ estado: hecho ? 'en_proceso' : alerta.estado, lugares });
  } catch (e) {
    await client.query('ROLLBACK');
    console.error(e);
    res.status(500).json({ error: 'No se pudo guardar el avance' });
  } finally {
    client.release();
  }
});

// POST /api/alertas/:id/novedades  { ubicacion_id, tipo, texto, foto, prioridad }
router.post('/:id/novedades', auth, requireRole('mantenimiento', 'jefe_mantenimiento', 'admin'), async (req, res) => {
  if (!/^\d{1,9}$/.test(req.params.id)) return res.status(400).json({ error: 'Datos inválidos' });
  const note = validateNote(req.body);
  if (!note.ok) return res.status(note.status).json({ error: note.error });
  const n = note.value;
  const client = await pool.connect();
  let alerta, lugar, nueva, novedades;
  try {
    await client.query('BEGIN');
    alerta = (await client.query('SELECT * FROM alertas WHERE id=$1 FOR UPDATE', [req.params.id])).rows[0];
    const check = alerta ? validateMark(req.user, alerta) : { ok: false, status: 404, error: 'No encontrada' };
    lugar = check.ok && (await client.query(
      'SELECT u.id,u.nombre FROM ubicaciones u WHERE u.id=$2 AND EXISTS (SELECT 1 FROM alerta_lugares l WHERE l.alerta_id=$1 AND l.ubicacion_id=u.id)',
      [alerta.id, n.ubicacion_id]
    )).rows[0];
    if (!check.ok || !lugar) {
      await client.query('ROLLBACK');
      return res.status(check.ok ? 404 : check.status).json({ error: check.ok ? 'Esa habitación no es parte de la tarea' : check.error });
    }
    if (n.tipo === 'ajeno') {
      const origen = `BODEN-${String(alerta.numero).padStart(4, '0')} · ${alerta.titulo}`;
      const titulo = n.texto.split('\n')[0];
      nueva = (await client.query(
        `INSERT INTO alertas(numero,titulo,descripcion,ubicacion_id,prioridad,reportado_por)
         VALUES(nextval('alerta_numero_seq'),$1,$2,$3,$4,$5) RETURNING id,numero,titulo`,
        [titulo.length > 90 ? `${titulo.slice(0, 87)}…` : titulo, `${n.texto}\n\nDetectado durante la tarea ${origen}.`, lugar.id, n.prioridad, req.user.id]
      )).rows[0];
      await registrarHistorial(nueva.id, 'Alerta creada', req.user.id, `Detectada durante ${origen}`, client);
      if (n.foto) await client.query("INSERT INTO adjuntos(alerta_id,url,tipo) VALUES($1,$2,'problema')", [nueva.id, n.foto]);
    }
    // La foto de un problema ajeno vive en su incidencia: no se guarda dos veces.
    const saved = await client.query(
      `INSERT INTO alerta_novedades(alerta_id,ubicacion_id,usuario_id,tipo,texto,foto,nueva_alerta_id,seguir)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
      [alerta.id, lugar.id, req.user.id, n.tipo, n.texto, nueva ? null : n.foto, nueva?.id || null, n.seguir]
    );
    await audit(client, 'alerta', alerta.id, `habitacion_${n.tipo}`, req.user.id, { novedad_id: saved.rows[0].id, ubicacion_id: lugar.id, nueva_alerta_id: nueva?.id || null });
    novedades = await listNotes(client, alerta.id);
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK');
    console.error(e);
    return res.status(500).json({ error: 'No se pudo guardar' });
  } finally {
    client.release();
  }
  // Lo guardado ya está firme: si falla un aviso no se le informa error al operario.
  try {
    const managers = await pool.query("SELECT id FROM usuarios WHERE activo AND rol IN ('jefe_mantenimiento','admin')");
    const managerIds = managers.rows.map(x => x.id).filter(x => x !== Number(req.user.id));
    if (nueva) {
      const ids = [...await maintenanceUserIds(), ...managerIds].filter(x => x !== Number(req.user.id));
      await notify(ids, { key: `alerta-nueva-${nueva.id}`, title: n.prioridad === 'urgente' ? '🔴 Alerta URGENTE' : 'Nueva alerta', body: `BODEN-${String(nueva.numero).padStart(4, '0')} · ${nueva.titulo} (${lugar.nombre})`, url: '/' });
    } else if (n.tipo === 'problema') {
      await notify(managerIds, { key: `novedad-${novedades[0].id}`, title: `Problema en ${lugar.nombre}`, body: `${alerta.titulo} · ${n.texto.slice(0, 120)}`, url: '/' });
    }
  } catch (e) { console.error('[BODEN] Aviso de novedad:', e.message); }
  res.status(201).json({ novedades, nueva_codigo: nueva ? `BODEN-${String(nueva.numero).padStart(4, '0')}` : null });
});

// PATCH /api/alertas/:id/novedades/:nid  { accion: resolver | reabrir | incidencia }
router.patch('/:id/novedades/:nid', auth, requireRole('mantenimiento', 'jefe_mantenimiento', 'admin'), async (req, res) => {
  const { accion } = req.body || {};
  if (![req.params.id, req.params.nid].every(x => /^\d{1,9}$/.test(x)) || !['resolver', 'reabrir', 'incidencia'].includes(accion)) return res.status(400).json({ error: 'Datos inválidos' });
  const client = await pool.connect();
  const stop = async (status, error) => { await client.query('ROLLBACK'); res.status(status).json({ error }); };
  try {
    await client.query('BEGIN');
    const alerta = (await client.query('SELECT * FROM alertas WHERE id=$1 FOR UPDATE', [req.params.id])).rows[0];
    const nota = alerta && (await client.query('SELECT * FROM alerta_novedades WHERE id=$1 AND alerta_id=$2 FOR UPDATE', [req.params.nid, alerta.id])).rows[0];
    if (!nota) return await stop(404, 'Novedad no encontrada');
    const manager = isManager(req.user.rol);
    if (!manager && (accion !== 'resolver' || !validateMark(req.user, alerta).ok)) return await stop(403, 'Solo la jefatura puede hacer este cambio');
    if (nota.nueva_alerta_id) return await stop(409, 'Esta novedad ya tiene su incidencia');
    if (accion === 'incidencia' && nota.resuelta_at) return await stop(409, 'Esta novedad ya está resuelta');
    let nueva = null;
    if (accion === 'incidencia') {
      await client.query('UPDATE alerta_novedades SET seguir=true WHERE id=$1', [nota.id]);
      nueva = await convertPending(client, alerta.id, nota.ubicacion_id, req.user.id);
    } else {
      await client.query('UPDATE alerta_novedades SET resuelta_at=CASE WHEN $2 THEN now() END,resuelta_por=CASE WHEN $2 THEN $3::int END WHERE id=$1', [nota.id, accion === 'resolver', req.user.id]);
    }
    await audit(client, 'alerta', alerta.id, `novedad_${accion}`, req.user.id, { novedad_id: nota.id, nueva_alerta_id: nueva?.id || null });
    const novedades = await listNotes(client, alerta.id);
    await client.query('COMMIT');
    if (nueva) {
      const ids = (await maintenanceUserIds()).filter(x => x !== Number(req.user.id));
      await notify(ids, { key: `alerta-nueva-${nueva.id}`, title: 'Nueva alerta', body: `${nueva.codigo} · ${nueva.titulo} (${nueva.habitacion})`, url: '/' }).catch(e => console.error('[BODEN] Aviso:', e.message));
    }
    res.json({ novedades, nueva_codigo: nueva?.codigo || null });
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    console.error(e);
    if (!res.headersSent) res.status(500).json({ error: 'No se pudo guardar' });
  } finally {
    client.release();
  }
});

// GET /api/alertas/:id/novedades/:nid/foto
router.get('/:id/novedades/:nid/foto', auth, async (req, res) => {
  if (![req.params.id, req.params.nid].every(x => /^\d{1,9}$/.test(x))) return res.status(400).json({ error: 'Datos inválidos' });
  try {
    const alerta = await getAlerta(req.params.id);
    if (!alerta) return res.status(404).json({ error: 'No encontrada' });
    if (!canSeeAlert(req.user, alerta)) return res.status(403).json({ error: 'No tenés acceso a esta alerta' });
    const { rows } = await pool.query('SELECT foto FROM alerta_novedades WHERE id=$1 AND alerta_id=$2 AND foto IS NOT NULL', [req.params.nid, alerta.id]);
    if (!rows[0]) return res.status(404).json({ error: 'Sin foto' });
    res.json({ url: rows[0].foto });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'No se pudo cargar la foto' });
  }
});

// PATCH /api/alertas/:id/estado  (en_proceso | resuelta | cerrada | cancelada | reabrir)
router.patch('/:id/estado', auth, requireRole('mantenimiento', 'jefe_mantenimiento', 'admin'), async (req, res) => {
  const { estado, nota } = req.body || {};
  const alerta = await getAlerta(req.params.id);
  if (!alerta) return res.status(404).json({ error: 'No encontrada' });

  const action = estado === 'cerrada' ? 'aprobar' : estado;
  const check = validateTransition(req.user, alerta, action, req.body || {});
  if (!check.ok) return res.status(check.status).json({ error: check.error });
  const transiciones = {
    en_proceso: { set: `estado='en_proceso'`, ev: 'Trabajo iniciado' },
    pausar:     { from: ['en_proceso'], set: `estado='asignada'`, ev: 'Pausada' },
    resuelta:   { set: `estado='resuelta', resuelta_at=now()`, ev: 'Enviada a verificación' },
    aprobar:    { set: `estado='cerrada',cerrada_at=now(),verificada_por=${Number(req.user.id)},verificada_at=now(),verificacion_nota=$2`, ev: 'Cierre aprobado por supervisión' },
    rechazar:   { set: `estado='en_proceso',resuelta_at=NULL,verificada_por=${Number(req.user.id)},verificada_at=now(),verificacion_nota=$2`, ev: 'Cierre rechazado por supervisión' },
    cancelada:  { set: `estado='cancelada'`, ev: 'Cancelada' },
    reabrir:    { set: `estado='en_proceso', cerrada_at=NULL`, ev: 'Reabierta' },
  };
  const t = transiciones[action];

  const params=[alerta.id];if(['aprobar','rechazar'].includes(action))params.push(nota||null);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`UPDATE alertas SET ${t.set} WHERE id = $1`, params);
    await registrarHistorial(alerta.id, t.ev, req.user.id, nota || null, client);
    await audit(client,'alerta',alerta.id,action,req.user.id,{nota:nota||null});
    if (action === 'resuelta') await saveEvidence(client, alerta.id, validateEvidence(req.body, alerta.cierre).value);
    if (action === 'aprobar' && alerta.preventivo_id) {
      await client.query(`UPDATE preventivos
        SET ultimo_realizado=now(),proxima_fecha=(CURRENT_DATE+frecuencia_dias)
        WHERE id=$1`,[alerta.preventivo_id]);
      await audit(client,'preventivo',alerta.preventivo_id,'aprobado_y_reprogramado',req.user.id,{alerta_id:alerta.id});
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
  if (action === 'rechazar') {
    await notify([Number(alerta.asignado_a)], { key:`alerta-rechazada-${alerta.id}-${Date.now()}`, title: 'Trabajo rechazado por supervisión', body: `${alerta.codigo} · ${nota}`, url: '/' });
  }
  if (action === 'aprobar') {
    await notify([Number(alerta.reportado_por), Number(alerta.asignado_a)], { key:`alerta-aprobada-${alerta.id}`, title: 'Cierre aprobado', body: `${alerta.codigo} · ${alerta.titulo}`, url: '/' });
  }
  res.json(await getAlerta(alerta.id));
});

module.exports = router;

