'use strict';

const { validateEvidence } = require('./evidence');

function validatePreventiveCompletion(body = {}) {
  const result = String(body.resultado || '').trim();
  if (result.length < 5) return { ok: false, error: 'Documentá el resultado del preventivo' };
  return validateEvidence(body);
}

module.exports = { validatePreventiveCompletion };

