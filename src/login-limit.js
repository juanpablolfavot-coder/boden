'use strict';

// Frena la prueba de contraseñas. Vive en memoria: alcanza con un solo servidor.
const WINDOW = 15 * 60 * 1000;
const LIMITS = { pair: 6, email: 25, ip: 60 };

function createLoginLimiter(now = Date.now) {
  const fails = new Map();
  const keys = (email, ip) => {
    const mail = String(email).trim().toLowerCase().slice(0, 200);
    return [['pair', `p:${mail}|${ip}`], ['email', `e:${mail}`], ['ip', `i:${ip}`]];
  };
  const current = key => {
    const entry = fails.get(key);
    if (entry && entry.until <= now()) { fails.delete(key); return null; }
    return entry || null;
  };
  return {
    // Minutos que faltan para volver a intentar; 0 = puede probar.
    wait(email, ip) {
      const blocked = keys(email, ip).map(([kind, key]) => [LIMITS[kind], current(key)]).filter(([max, e]) => e && e.count >= max);
      return blocked.length ? Math.max(1, Math.ceil((Math.max(...blocked.map(([, e]) => e.until)) - now()) / 60000)) : 0;
    },
    fail(email, ip) {
      if (fails.size > 5000) for (const key of [...fails.keys()]) current(key);
      if (fails.size > 20000) fails.clear();
      for (const [, key] of keys(email, ip)) {
        const entry = current(key);
        if (entry) entry.count++; else fails.set(key, { count: 1, until: now() + WINDOW });
      }
    },
    success(email, ip) { fails.delete(keys(email, ip)[0][1]); },
  };
}

module.exports = { createLoginLimiter, LIMITS };
