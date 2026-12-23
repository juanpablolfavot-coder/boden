'use strict';

// Evidencia para cerrar una tarea. Sin configuración propia se pide al menos una
// foto (del trabajo o del remito) y la firma, en pantalla o en el remito de papel.
// Las actividades del plan anual pueden definir sus propios requisitos.
const DEFAULT_RULES = Object.freeze({ foto: true, remito: false, firma: true, datos: [] });
const MAX_IMAGES = 8;
const MAX_IMAGE = 1500000;
const MAX_TOTAL = 7000000; // entra en el límite de 8 MB del servidor
const IMAGE = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/;
const isImage = value => typeof value === 'string' && value.length <= MAX_IMAGE && IMAGE.test(value);
const fail = error => ({ ok: false, status: 400, error });

// Limpia una lista de nombres escrita a mano: sin repetidos ni espacios de más.
function cleanNames(list, max, label) {
  if (!Array.isArray(list)) return fail(`Lista de ${label} inválida`);
  const seen = new Map();
  for (const item of list) {
    const name = String(item ?? '').trim().replace(/\s+/g, ' ');
    if (name.length < 2 || name.length > 60) return fail(`En ${label}, cada nombre debe tener entre 2 y 60 caracteres`);
    if (!seen.has(name.toLowerCase())) seen.set(name.toLowerCase(), name);
  }
  if (seen.size > max) return fail(`Podés cargar hasta ${max} ${label}`);
  return { ok: true, value: [...seen.values()] };
}

function validateRules(rules) {
  if (!rules || typeof rules !== 'object' || !['foto', 'remito', 'firma'].every(k => typeof rules[k] === 'boolean')) return fail('Requisitos de cierre inválidos');
  const datos = cleanNames(rules.datos ?? [], 10, 'datos a completar');
  if (!datos.ok) return datos;
  return { ok: true, value: { foto: rules.foto, remito: rules.remito, firma: rules.firma, datos: datos.value } };
}

function validateEvidence(body = {}, rules = null) {
  const need = rules || DEFAULT_RULES;
  if (body.foto && !body.fotos) return fail('Recargá la página: ahora el cierre lleva fotos y firma');
  const fotos = body.fotos ?? [], remitos = body.remitos ?? [];
  if (!Array.isArray(fotos) || !Array.isArray(remitos)) return fail('Fotos inválidas');
  const images = [...fotos, ...remitos];
  if (need.remito && !remitos.length) return fail('Falta la foto del remito');
  if (need.foto && !images.length) return fail('Adjuntá al menos una foto del trabajo o del remito');
  if (images.length > MAX_IMAGES) return fail(`Podés adjuntar hasta ${MAX_IMAGES} fotos`);
  if (!images.every(isImage)) return fail('Una de las fotos no es válida o es demasiado grande');
  if (images.reduce((sum, x) => sum + x.length, 0) > MAX_TOTAL) return fail('Las fotos pesan demasiado: quitá alguna');
  const datos = [];
  for (const nombre of need.datos || []) {
    const valor = String(body.datos?.[nombre] ?? '').trim().slice(0, 500);
    if (!valor) return fail(`Completá el dato: ${nombre}`);
    datos.push({ nombre, valor });
  }
  if (!need.firma) return { ok: true, value: { fotos, remitos, datos, firmante: '', firma: null, paper: false } };
  const firmante = String(body.firmante ?? '').trim().slice(0, 120);
  if (firmante.length < 3) return fail('Indicá el nombre de quien firma');
  const paper = body.remito_firmado === true && remitos.length > 0;
  if (!paper && !isImage(body.firma)) return fail('Falta la firma');
  return { ok: true, value: { fotos, remitos, datos, firmante, firma: paper ? null : body.firma, paper } };
}

async function saveEvidence(client, alertaId, evidence) {
  await client.query('UPDATE alertas SET cierre_datos=$2::jsonb WHERE id=$1', [alertaId, JSON.stringify(evidence.datos)]);
  const rows = [
    ...evidence.fotos.map(url => [url, 'solucion', null]),
    ...evidence.remitos.map(url => [url, 'remito', evidence.paper ? `Firmado en papel por ${evidence.firmante}` : null]),
    ...(evidence.firma ? [[evidence.firma, 'firma', evidence.firmante]] : []),
  ];
  for (const [url, tipo, detalle] of rows) {
    await client.query('INSERT INTO adjuntos(alerta_id,url,tipo,detalle) VALUES($1,$2,$3,$4)', [alertaId, url, tipo, detalle]);
  }
}

module.exports = { isImage, cleanNames, validateRules, validateEvidence, saveEvidence };
