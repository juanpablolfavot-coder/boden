'use strict';

const { isFloor } = require('./hotel-floors');
const { cleanNames, validateRules } = require('./evidence');

// Calendario entregado por Böden. Los meses son 1=enero ... 12=diciembre.
const ANNUAL_PLAN = Object.freeze([
  { key: 'generador', title: 'Mantenimiento del generador', months: [3] },
  { key: 'extintores', title: 'Recarga de extintores', months: [12] },
  { key: 'calderas', title: 'Mantenimiento de calderas', months: [6] },
  { key: 'estanque-agua', title: 'Limpieza del estanque de agua', months: [9] },
  { key: 'analisis-agua', title: 'Análisis físico-químico del agua', months: [9] },
  { key: 'inventario-equipamiento', title: 'Inventario de equipamiento', months: [3] },
  { key: 'estanqueidad-gas', title: 'Informe de estanqueidad de la red de gas', months: [10] },
  { key: 'cerraduras-habitaciones', title: 'Mantenimiento de cerraduras de habitaciones', months: [5, 11] },
  { key: 'termografia', title: 'Termografía', months: [1] },
  { key: 'llaves-paso', title: 'Control de llaves de paso', months: [5] },
  { key: 'filtros-fancoil', title: 'Limpieza de filtros Fancoil', months: [2, 4, 6, 8, 10, 12] },
]);

const MONTHS = Object.freeze(['Enero','Febrero','Marzo','Abril','Mayo','Junio','Julio','Agosto','Septiembre','Octubre','Noviembre','Diciembre']);

// Valida lo que llega del formulario. Con partial=true (edición) solo revisa
// los campos enviados; en el alta, título y meses son obligatorios.
function validateAnnualPlan(body, { partial = false } = {}) {
  const b = body && typeof body === 'object' ? body : {};
  const value = {};
  if (!partial || b.titulo !== undefined) {
    const titulo = String(b.titulo ?? '').trim();
    if (titulo.length < 3 || titulo.length > 180) return { ok: false, error: 'La actividad debe tener entre 3 y 180 caracteres' };
    value.titulo = titulo;
  }
  if (!partial || b.meses !== undefined) {
    if (!Array.isArray(b.meses) || !b.meses.length) return { ok: false, error: 'Marcá al menos un mes' };
    const meses = [...new Set(b.meses.map(Number))].sort((x, y) => x - y);
    if (!meses.every(m => Number.isInteger(m) && m >= 1 && m <= 12)) return { ok: false, error: 'Hay un mes inválido' };
    value.meses = meses;
  }
  if (b.instrucciones !== undefined) value.instrucciones = String(b.instrucciones ?? '').trim().slice(0, 3000);
  if (b.pisos !== undefined) {
    if (!Array.isArray(b.pisos) || !b.pisos.every(isFloor)) return { ok: false, error: 'Hay un piso inválido' };
    value.pisos = [...new Set(b.pisos)];
  }
  if (b.equipos !== undefined) {
    const equipos = cleanNames(b.equipos, 12, 'equipos');
    if (!equipos.ok) return equipos;
    value.equipos = equipos.value;
    if (value.equipos.length && value.pisos && !value.pisos.length) return { ok: false, error: 'Elegí en qué pisos se revisan esos equipos' };
  }
  if (b.dia_desde !== undefined || b.dia_hasta !== undefined) {
    const desde = Number(b.dia_desde), hasta = Number(b.dia_hasta);
    if (![desde, hasta].every(d => Number.isInteger(d) && d >= 1 && d <= 31)) return { ok: false, error: 'Los días del plazo van del 1 al 31' };
    if (desde > hasta) return { ok: false, error: 'El plazo termina antes de empezar: revisá los días' };
    Object.assign(value, { dia_desde: desde, dia_hasta: hasta });
  }
  if (b.cierre !== undefined) {
    const cierre = validateRules(b.cierre);
    if (!cierre.ok) return cierre;
    value.cierre = cierre.value;
  }
  if (b.activo !== undefined) {
    if (typeof b.activo !== 'boolean') return { ok: false, error: 'Estado inválido' };
    value.activo = b.activo;
  }
  if (!Object.keys(value).length) return { ok: false, error: 'Sin cambios' };
  return { ok: true, value };
}

// Fechas reales del plazo en un mes dado, recortadas al último día del mes.
function taskWindow(plan, year, month) {
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const date = day => `${year}-${String(month).padStart(2, '0')}-${String(Math.min(day, last)).padStart(2, '0')}`;
  return { from: date(plan.dia_desde), to: date(plan.dia_hasta) };
}

module.exports = { taskWindow, ANNUAL_PLAN, MONTHS, validateAnnualPlan };

