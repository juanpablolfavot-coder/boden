'use strict';

const express = require('express');
const { pool } = require('../db');
const { auth, requireRole } = require('../auth');
const { audit } = require('../notifications');
const { writeBackup } = require('../backup');

const router = express.Router();
router.use(auth, requireRole('admin'));
let running = false;

router.get('/estado', async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT a.created_at,u.nombre,pg_database_size(current_database())::float8 AS bytes
       FROM (SELECT 1) x LEFT JOIN LATERAL (SELECT * FROM auditoria WHERE accion='respaldo_descargado' ORDER BY id DESC LIMIT 1) a ON true
       LEFT JOIN usuarios u ON u.id=a.usuario_id`);
    res.json(rows[0]);
  } catch (e) {
    console.error('[BODEN respaldo]', e);
    res.status(500).json({ error: 'No se pudo consultar el respaldo' });
  }
});

router.get('/', async (req, res) => {
  if (running) return res.status(409).json({ error: 'Ya hay un respaldo en curso; probá en unos minutos' });
  running = true;
  try {
    res.setHeader('Content-Type', 'application/gzip');
    res.setHeader('Cache-Control', 'no-store');
    const counts = await writeBackup(res);
    await audit(pool, 'sistema', 'base', 'respaldo_descargado', req.user.id, { conteos: counts });
  } catch (e) {
    console.error('[BODEN respaldo]', e.message);
    if (!res.headersSent) res.status(500).json({ error: 'No se pudo generar el respaldo' });
  } finally {
    running = false;
  }
});

module.exports = router;
