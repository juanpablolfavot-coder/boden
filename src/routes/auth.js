const express = require('express');
const bcrypt = require('bcryptjs');
const { pool } = require('../db');
const { signToken, auth } = require('../auth');

const { createLoginLimiter } = require('../login-limit');

const router = express.Router();
const limiter = createLoginLimiter();
// Compara igual aunque el usuario no exista, para no revelar qué cuentas hay.
const NO_USER = bcrypt.hashSync('sin-usuario', 10);

// POST /api/auth/login
router.post('/login', async (req, res) => {
  const { email, password } = req.body || {};
  if (typeof email !== 'string' || typeof password !== 'string' || !email || !password) {
    return res.status(400).json({ error: 'Faltan email y contraseña' });
  }
  const minutes = limiter.wait(email, req.ip);
  if (minutes) {
    res.setHeader('Retry-After', String(minutes * 60));
    return res.status(429).json({ error: `Demasiados intentos. Probá de nuevo en ${minutes} ${minutes === 1 ? 'minuto' : 'minutos'}` });
  }
  try {
    const { rows } = await pool.query(
      'SELECT * FROM usuarios WHERE lower(email) = lower($1) AND activo = TRUE',
      [email.trim()]
    );
    const user = rows[0];
    const valid = await bcrypt.compare(password, user ? user.password_hash : NO_USER);
    if (!user || !valid) {
      limiter.fail(email, req.ip);
      return res.status(401).json({ error: 'Email o contraseña incorrectos' });
    }
    limiter.success(email, req.ip);
    const token = signToken(user);
    res.json({ token, user: { id: user.id, nombre: user.nombre, rol: user.rol } });
  } catch (e) {
    console.error('login error', e);
    res.status(500).json({ error: 'Error del servidor' });
  }
});

// GET /api/auth/me
router.get('/me', auth, (req, res) => {
  res.json({ user: { id: req.user.id, nombre: req.user.nombre, rol: req.user.rol } });
});

module.exports = router;
