'use strict';

// Evidencia obligatoria para cerrar cualquier tarea: fotos del trabajo y/o del
// remito, más la firma en pantalla (o el remito ya firmado en papel).
const MAX_IMAGES = 8;
const MAX_IMAGE = 1500000;
const MAX_TOTAL = 7000000; // entra en el límite de 8 MB del servidor
const IMAGE = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/;
const isImage = value => typeof value === 'string' && value.length <= MAX_IMAGE && IMAGE.test(value);
const fail = error => ({ ok: false, status: 400, error });

function validateEvidence(body = {}) {
  if (body.foto && !body.fotos) return fail('Recargá la página: ahora el cierre lleva fotos y firma');
  const fotos = body.fotos ?? [], remitos = body.remitos ?? [];
  if (!Array.isArray(fotos) || !Array.isArray(remitos)) return fail('Fotos inválidas');
  const images = [...fotos, ...remitos];
  if (!images.length) return fail('Adjuntá al menos una foto del trabajo o del remito');
  if (images.length > MAX_IMAGES) return fail(`Podés adjuntar hasta ${MAX_IMAGES} fotos`);
  if (!images.every(isImage)) return fail('Una de las fotos no es válida o es demasiado grande');
  if (images.reduce((sum, x) => sum + x.length, 0) > MAX_TOTAL) return fail('Las fotos pesan demasiado: quitá alguna');
  const firmante = String(body.firmante ?? '').trim().slice(0, 120);
  if (firmante.length < 3) return fail('Indicá el nombre de quien firma');
  const paper = body.remito_firmado === true && remitos.length > 0;
  if (!paper && !isImage(body.firma)) return fail('Falta la firma');
  return { ok: true, value: { fotos, remitos, firmante, firma: paper ? null : body.firma, paper } };
}

async function saveEvidence(client, alertaId, evidence) {
  const rows = [
    ...evidence.fotos.map(url => [url, 'solucion', null]),
    ...evidence.remitos.map(url => [url, 'remito', evidence.paper ? `Firmado en papel por ${evidence.firmante}` : null]),
    ...(evidence.firma ? [[evidence.firma, 'firma', evidence.firmante]] : []),
  ];
  for (const [url, tipo, detalle] of rows) {
    await client.query('INSERT INTO adjuntos(alerta_id,url,tipo,detalle) VALUES($1,$2,$3,$4)', [alertaId, url, tipo, detalle]);
  }
}

module.exports = { validateEvidence, saveEvidence };
