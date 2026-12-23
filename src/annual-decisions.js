'use strict';

const { pool } = require('./db');
const { notify, audit } = require('./notifications');
const { isManager } = require('./maintenance-policy');
const { MONTHS } = require('./annual-plan');

const TZ = 'America/Argentina/Cordoba';
const OPEN = ['nueva', 'asignada', 'en_proceso'];
const today = () => new Intl.DateTimeFormat('sv-SE', { timeZone: TZ }).format(new Date());
const index = (year, month) => year * 12 + month - 1;
const fail = (error, status = 400) => ({ ok: false, status, error });

// decision: 'plazo' = se hace con otra fecha; 'mes' = pasa a otro mes;
// 'no' = no se hace esta vez; null = el técnico solo informa el motivo.
function validateDecision(body = {}, manager = false, now = today()) {
  const motivo = String(body.motivo ?? '').trim().slice(0, 1000);
  if (motivo.length < 5) return fail('Explicá por qué no se hizo');
  if (!manager) return body.decision ? fail('La decisión la toma la jefatura', 403) : { ok: true, value: { motivo, decision: null, decidio: null } };
  const decidio = String(body.decidio ?? '').trim().slice(0, 120);
  if (decidio.length < 3) return fail('Indicá quién tomó la decisión');
  const value = { motivo, decidio, decision: body.decision };
  if (body.decision === 'no') return { ok: true, value };
  if (body.decision === 'plazo') {
    const date = String(body.fecha || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date) return fail('Elegí la nueva fecha límite');
    if (date < now) return fail('La nueva fecha tiene que ser de hoy en adelante');
    if (Date.parse(date) - Date.parse(now) > 366 * 864e5) return fail('La nueva fecha no puede pasar de un año');
    return { ok: true, value: { ...value, fecha: date } };
  }
  if (body.decision === 'mes') {
    const match = /^(\d{4})-(\d{2})$/.exec(String(body.mes || ''));
    const year = Number(match?.[1]), month = Number(match?.[2]);
    if (!match || month < 1 || month > 12) return fail('Elegí el mes en que se va a hacer');
    const ahead = index(year, month) - index(Number(now.slice(0, 4)), Number(now.slice(5, 7)));
    if (ahead < 1 || ahead > 12) return fail('Elegí un mes entre el próximo y los 12 siguientes');
    return { ok: true, value: { ...value, anio: year, mes: month } };
  }
  return fail('Indicá si se va a hacer y cuándo');
}

async function decide(alertaId, body, user) {
  const manager = isManager(user.rol);
  const check = validateDecision(body, manager);
  if (!check.ok) return check;
  const d = check.value;
  const client = await pool.connect();
  let task;
  const stop = async (error, status) => { await client.query('ROLLBACK'); return fail(error, status); };
  try {
    await client.query('BEGIN');
    task = (await client.query(
      `SELECT a.id,a.numero,a.titulo,a.estado,a.asignado_a,e.id AS ejecucion_id,e.anio,e.mes,p.id AS plan_id,p.meses
       FROM alertas a JOIN mantenimiento_anual_ejecuciones e ON e.alerta_id=a.id JOIN mantenimiento_anual p ON p.id=e.plan_id
       WHERE a.id=$1 FOR UPDATE OF a,p`, [alertaId])).rows[0];
    if (!task) return await stop('Esta tarea no es del plan anual', 404);
    if (!OPEN.includes(task.estado)) return await stop('La tarea ya está terminada, en revisión o cancelada', 409);
    if (!manager && Number(task.asignado_a) !== Number(user.id)) return await stop('Solo el responsable de la tarea o la jefatura pueden informarlo', 403);
    if (d.decision === 'mes') {
      const taken = await client.query(
        `SELECT 1 FROM mantenimiento_anual_decisiones x JOIN mantenimiento_anual_ejecuciones e ON e.id=x.ejecucion_id
         WHERE e.plan_id=$1 AND x.decision='mes' AND x.anio_destino=$2 AND x.mes_destino=$3`, [task.plan_id, d.anio, d.mes]);
      if (task.meses.includes(d.mes) || taken.rowCount) return await stop(`Esta actividad ya está programada para ${MONTHS[d.mes - 1].toLowerCase()}: elegí otro mes o "No se hace esta vez"`, 409);
    }
    await client.query(
      `INSERT INTO mantenimiento_anual_decisiones(ejecucion_id,motivo,decision,decidio,fecha_nueva,anio_destino,mes_destino,usuario_id)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
      [task.ejecucion_id, d.motivo, d.decision, d.decidio, d.fecha || null, d.anio || null, d.mes || null, user.id]);
    let event = 'Informó por qué no se hizo';
    if (d.decision === 'plazo') {
      await client.query(`UPDATE alertas SET vence_at=(($2::date+time '23:59') AT TIME ZONE '${TZ}') WHERE id=$1`, [task.id, d.fecha]);
      event = `Nuevo plazo: ${d.fecha.split('-').reverse().join('/')}`;
    } else if (d.decision) {
      await client.query("UPDATE alertas SET estado='cancelada' WHERE id=$1", [task.id]);
      event = d.decision === 'mes' ? `Reprogramada para ${MONTHS[d.mes - 1].toLowerCase()} ${d.anio}` : 'No se realiza esta vez';
    }
    await client.query('INSERT INTO alerta_historial(alerta_id,evento,usuario_id,nota) VALUES($1,$2,$3,$4)',
      [task.id, event, user.id, d.motivo + (d.decidio ? ` · Decidió: ${d.decidio}` : '')]);
    await audit(client, 'alerta', task.id, `plan_${d.decision || 'motivo'}`, user.id, d);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
  try {
    if (!manager) {
      const managers = await pool.query("SELECT id FROM usuarios WHERE activo AND rol IN ('jefe_mantenimiento','admin')");
      await notify(managers.rows.map(x => x.id), { key: `motivo-${task.id}-${Date.now()}`, title: 'Hay que decidir sobre una actividad', body: `${task.titulo}: ${d.motivo.slice(0, 160)}`, url: '/' });
    } else if (task.asignado_a && Number(task.asignado_a) !== Number(user.id)) {
      const text = d.decision === 'plazo' ? `Nuevo plazo: ${d.fecha.split('-').reverse().join('/')}` : d.decision === 'mes' ? `Pasó a ${MONTHS[d.mes - 1].toLowerCase()} ${d.anio}` : 'No se realiza esta vez';
      await notify([Number(task.asignado_a)], { key: `decision-${task.id}-${Date.now()}`, title: 'Cambio en una actividad', body: `${task.titulo} · ${text}`, url: '/' });
    }
  } catch (e) { console.error('[BODEN] Aviso de decisión:', e.message); }
  return { ok: true };
}

// Datos del plan y decisiones de una tarea; null si no es del plan anual.
async function planInfo(client, alertaId) {
  const plan = (await client.query(
    `SELECT e.id AS ejecucion_id,e.anio,e.mes,p.meses,ARRAY(SELECT x.anio_destino||'-'||lpad(x.mes_destino::text,2,'0')
        FROM mantenimiento_anual_decisiones x JOIN mantenimiento_anual_ejecuciones o ON o.id=x.ejecucion_id
        WHERE o.plan_id=p.id AND x.decision='mes') AS reprogramados
     FROM mantenimiento_anual_ejecuciones e JOIN mantenimiento_anual p ON p.id=e.plan_id WHERE e.alerta_id=$1`, [alertaId])).rows[0];
  if (!plan) return null;
  plan.decisiones = (await client.query(
    `SELECT x.motivo,x.decision,x.decidio,x.fecha_nueva::text,x.anio_destino,x.mes_destino,x.created_at,u.nombre AS usuario_nombre
     FROM mantenimiento_anual_decisiones x LEFT JOIN usuarios u ON u.id=x.usuario_id WHERE x.ejecucion_id=$1 ORDER BY x.id DESC`, [plan.ejecucion_id])).rows;
  return plan;
}

// Actividades del plan con el plazo vencido y sin terminar, de cualquier año.
async function listOverdue(client) {
  return (await client.query(
    `SELECT a.id,a.titulo,a.vence_at,a.estado,e.anio,e.mes,u.nombre AS asignado_nombre,
       (SELECT x.motivo FROM mantenimiento_anual_decisiones x WHERE x.ejecucion_id=e.id AND x.decision IS NULL ORDER BY x.id DESC LIMIT 1) AS motivo_informado
     FROM mantenimiento_anual_ejecuciones e JOIN alertas a ON a.id=e.alerta_id LEFT JOIN usuarios u ON u.id=a.asignado_a
     WHERE a.estado = ANY($1::text[]) AND a.vence_at<now() ORDER BY a.vence_at LIMIT 100`, [OPEN])).rows;
}

module.exports = { validateDecision, decide, planInfo, listOverdue };
