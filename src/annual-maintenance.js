'use strict';

const { randomUUID } = require('node:crypto');
const { pool } = require('./db');
const { notify, audit } = require('./notifications');
const { ANNUAL_PLAN, MONTHS, taskWindow } = require('./annual-plan');
const { listOverdue } = require('./annual-decisions');
const { syncChecklist, ROOMS_TOTAL, ROOMS_DONE } = require('./room-checklist');

const toJson = value => (value ? JSON.stringify(value) : null);

async function seedAnnualPlan(client = pool) {
  for (const item of ANNUAL_PLAN) {
    await client.query(
      `INSERT INTO mantenimiento_anual(clave,titulo,meses)
       VALUES($1,$2,$3::smallint[]) ON CONFLICT(clave) DO NOTHING`,
      [item.key, item.title, item.months]
    );
  }
}

async function syncAnnualMaintenance() {
  await seedAnnualPlan();
  const period = await pool.query(`SELECT
    EXTRACT(YEAR FROM now() AT TIME ZONE 'America/Argentina/Cordoba')::int AS anio,
    EXTRACT(MONTH FROM now() AT TIME ZONE 'America/Argentina/Cordoba')::int AS mes`);
  const { anio, mes } = period.rows[0];
  const plans = await pool.query(
    `SELECT p.*,r.alerta_id AS origen_id,r.anio AS origen_anio,r.mes AS origen_mes FROM mantenimiento_anual p
     LEFT JOIN LATERAL (SELECT e.alerta_id,e.anio,e.mes FROM mantenimiento_anual_decisiones d
       JOIN mantenimiento_anual_ejecuciones e ON e.id=d.ejecucion_id
       WHERE e.plan_id=p.id AND d.decision='mes' AND d.anio_destino=$2 AND d.mes_destino=$1 LIMIT 1) r ON true
     WHERE p.activo AND (p.meses @> ARRAY[$1]::smallint[] OR r.mes IS NOT NULL) ORDER BY p.id`,
    [mes, anio]
  );
  const managers = await pool.query("SELECT id FROM usuarios WHERE activo AND rol IN ('jefe_mantenimiento','admin')");

  for (const plan of plans.rows) {
    const client = await pool.connect();
    let alerta;
    try {
      await client.query('BEGIN');
      const occurrence = await client.query(
        `INSERT INTO mantenimiento_anual_ejecuciones(plan_id,anio,mes)
         VALUES($1,$2,$3) ON CONFLICT(plan_id,anio,mes) DO NOTHING RETURNING id`,
        [plan.id, anio, mes]
      );
      if (!occurrence.rows[0]) {
        await client.query('ROLLBACK');
        continue;
      }
      const plazo = taskWindow(plan, anio, mes);
      const created = await client.query(
        `INSERT INTO alertas(numero,titulo,descripcion,prioridad,estado,inicia_el,vence_at,cierre)
         VALUES(nextval('alerta_numero_seq'),$1,$2,'media','nueva',$3::date,
           (($4::date+time '23:59') AT TIME ZONE 'America/Argentina/Cordoba'),$5::jsonb)
         RETURNING id,numero,titulo`,
        [plan.titulo, `Plan anual Böden · ${MONTHS[mes - 1]} ${anio}. Asignar responsable y documentar el trabajo con evidencia.${plan.origen_mes ? ` Reprogramada desde ${MONTHS[plan.origen_mes - 1].toLowerCase()} ${plan.origen_anio}.` : ''}${plan.instrucciones ? `\n\nInstrucciones:\n${plan.instrucciones}` : ''}`, plazo.from, plazo.to, toJson(plan.cierre)]
      );
      alerta = created.rows[0];
      await client.query('UPDATE mantenimiento_anual_ejecuciones SET alerta_id=$1 WHERE id=$2', [alerta.id, occurrence.rows[0].id]);
      await syncChecklist(client, alerta.id, plan.pisos, plan.equipos);
      // Si viene reprogramada, no se repite lo que ya se había hecho.
      if (plan.origen_id) {
        await client.query(
          `DELETE FROM alerta_lugares l USING alerta_lugares o WHERE l.alerta_id=$1 AND o.alerta_id=$2
             AND o.ubicacion_id=l.ubicacion_id AND o.equipo=l.equipo AND o.hecho_at IS NOT NULL`,
          [alerta.id, plan.origen_id]
        );
      }
      await client.query(
        `INSERT INTO alerta_historial(alerta_id,evento,nota)
         VALUES($1,'Tarea creada desde el plan anual',$2)`,
        [alerta.id, `${MONTHS[mes - 1]} ${anio}`]
      );
      await audit(client, 'mantenimiento_anual', plan.id, 'tarea_mensual_creada', null, { anio, mes, alerta_id: alerta.id });
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
    await notify(managers.rows.map(x => x.id), {
      key: `plan-anual-${plan.id}-${anio}-${mes}`,
      title: 'Tarea del plan anual',
      body: `${MONTHS[mes - 1]} · ${alerta.titulo}`,
      url: `/?alerta=${alerta.id}`,
    });
  }
}

async function listAnnualPlan(year) {
  const safeYear = Number.isInteger(Number(year)) && Number(year) >= 2020 && Number(year) <= 2200
    ? Number(year)
    : Number(new Intl.DateTimeFormat('en', { year: 'numeric', timeZone: 'America/Argentina/Cordoba' }).format(new Date()));
  const result = await pool.query(
    `SELECT p.id,p.clave,p.titulo,p.meses,p.instrucciones,p.activo,p.pisos,p.equipos,p.dia_desde,p.dia_hasta,p.cierre,
      COALESCE(json_agg(json_build_object('mes',e.mes,'alerta_id',e.alerta_id,'estado',a.estado,'numero',a.numero,'vence_at',a.vence_at,
        'decision',(SELECT json_build_object('decision',d.decision,'motivo',d.motivo,'decidio',d.decidio,'mes',d.mes_destino,'anio',d.anio_destino)
          FROM mantenimiento_anual_decisiones d WHERE d.ejecucion_id=e.id AND d.decision IS NOT NULL ORDER BY d.id DESC LIMIT 1),
        'total',${ROOMS_TOTAL},'hechos',${ROOMS_DONE})
        ORDER BY e.mes) FILTER (WHERE e.id IS NOT NULL),'[]'::json) AS ejecuciones,
      ARRAY(SELECT d.mes_destino FROM mantenimiento_anual_decisiones d JOIN mantenimiento_anual_ejecuciones o ON o.id=d.ejecucion_id
        WHERE o.plan_id=p.id AND d.decision='mes' AND d.anio_destino=$1) AS reprogramados
     FROM mantenimiento_anual p
     LEFT JOIN mantenimiento_anual_ejecuciones e ON e.plan_id=p.id AND e.anio=$1
     LEFT JOIN alertas a ON a.id=e.alerta_id
     GROUP BY p.id ORDER BY p.id`,
    [safeYear]
  );
  return { year: safeYear, months: MONTHS, plans: result.rows, vencidas: await listOverdue(pool) };
}

async function createAnnualPlan(value, userId) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await client.query(
      `INSERT INTO mantenimiento_anual(clave,titulo,meses,instrucciones,activo,pisos,equipos,dia_desde,dia_hasta,cierre)
       VALUES($1,$2,$3::smallint[],$4,$5,$6::text[],$7::text[],$8,$9,$10::jsonb) RETURNING *`,
      [`manual-${randomUUID()}`, value.titulo, value.meses, value.instrucciones || '', value.activo ?? true, value.pisos || [], value.equipos || [], value.dia_desde ?? 1, value.dia_hasta ?? 31, toJson(value.cierre)]
    );
    const plan = result.rows[0];
    await audit(client, 'mantenimiento_anual', plan.id, 'actividad_creada', userId, value);
    await client.query('COMMIT');
    return plan;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

// Las tareas ya generadas no se tocan, salvo el plazo, los requisitos de cierre y la lista de la que
// está abierta este mes, que acompaña los pisos y equipos elegidos sin perder lo marcado.
async function updateAnnualPlan(planId, value, userId) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const found = await client.query('SELECT * FROM mantenimiento_anual WHERE id=$1 FOR UPDATE', [planId]);
    const before = found.rows[0];
    if (!before) {
      await client.query('ROLLBACK');
      return null;
    }
    const next = { ...before, ...value };
    const result = await client.query(
      `UPDATE mantenimiento_anual SET titulo=$1,meses=$2::smallint[],instrucciones=$3,activo=$4,pisos=$5::text[],equipos=$6::text[],dia_desde=$7,dia_hasta=$8,cierre=$9::jsonb
       WHERE id=$10 RETURNING *`,
      [next.titulo, next.meses, next.instrucciones, next.activo, next.pisos, next.equipos, next.dia_desde, next.dia_hasta, toJson(next.cierre), planId]
    );
    const listKey = plan => JSON.stringify([[...plan.pisos].sort(), [...plan.equipos].sort()]);
    const listChanged = listKey(next) !== listKey(before);
    const windowChanged = next.dia_desde !== before.dia_desde || next.dia_hasta !== before.dia_hasta;
    const rulesChanged = value.cierre !== undefined;
    if (listChanged || windowChanged || rulesChanged) {
      const open = await client.query(
        `SELECT a.id,e.anio,e.mes FROM mantenimiento_anual_ejecuciones e JOIN alertas a ON a.id=e.alerta_id
         WHERE e.plan_id=$1 AND a.estado IN ('nueva','asignada','en_proceso')
           AND make_date(e.anio,e.mes,1)=date_trunc('month',now() AT TIME ZONE 'America/Argentina/Cordoba')::date
         FOR UPDATE OF a`,
        [planId]
      );
      for (const row of open.rows) {
        if (listChanged) await syncChecklist(client, row.id, next.pisos, next.equipos);
        if (rulesChanged) await client.query('UPDATE alertas SET cierre=$2::jsonb WHERE id=$1', [row.id, toJson(next.cierre)]);
        if (windowChanged) {
          const plazo = taskWindow(next, row.anio, row.mes);
          await client.query(
            `UPDATE alertas SET inicia_el=$2::date,
               vence_at=(($3::date+time '23:59') AT TIME ZONE 'America/Argentina/Cordoba') WHERE id=$1`,
            [row.id, plazo.from, plazo.to]
          );
        }
      }
    }
    const antes = Object.fromEntries(Object.keys(value).map(k => [k, before[k]]));
    await audit(client, 'mantenimiento_anual', planId, 'actividad_editada', userId, { antes, despues: value });
    await client.query('COMMIT');
    return result.rows[0];
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

module.exports = { seedAnnualPlan, syncAnnualMaintenance, listAnnualPlan, createAnnualPlan, updateAnnualPlan };

