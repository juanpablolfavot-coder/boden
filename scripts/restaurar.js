'use strict';

// Recupera un respaldo en una base NUEVA. Uso:
//   DATABASE_URL=... BODEN_ADMIN_PASSWORD=... JWT_SECRET=... BODEN_SIMPLE_MIGRATION=1 \
//   RESTAURAR=SI node scripts/restaurar.js boden-respaldo-AAAA-MM-DD.ndjson.gz
// Reemplaza todo lo que haya en esa base. Las claves no viajan en el respaldo: los
// administradores entran con BODEN_ADMIN_PASSWORD y le ponen clave nueva al resto.
require('dotenv').config();
const fs = require('node:fs');
const zlib = require('node:zlib');
const readline = require('node:readline');
const { randomBytes } = require('node:crypto');
const bcrypt = require('bcryptjs');
const { pool, ensureSchema } = require('../src/db');
const { quote } = require('../src/backup');

const lines = file => readline.createInterface({ input: fs.createReadStream(file).pipe(zlib.createGunzip()), crlfDelay: Infinity });

async function main() {
  const file = process.argv[2], password = process.env.BODEN_ADMIN_PASSWORD || '';
  if (!file) throw new Error('Indicá el archivo de respaldo');
  if (process.env.RESTAURAR !== 'SI') throw new Error('Esto reemplaza toda la base de DATABASE_URL. Para confirmar, agregá RESTAURAR=SI');
  if (password.length < 16) throw new Error('Configurá BODEN_ADMIN_PASSWORD con 16 caracteres o más');
  let header, footer;
  for await (const line of lines(file)) { const x = JSON.parse(line); if (x.sistema) header = x; else if (x.fin) footer = x; }
  if (header?.sistema !== 'boden' || !footer) throw new Error('El respaldo está incompleto o no es de BÖDEN');
  await ensureSchema();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`TRUNCATE ${header.tablas.map(quote).join(',')} CASCADE`);
    const unusable = bcrypt.hashSync(randomBytes(32).toString('hex'), 10), counts = {};
    for await (const line of lines(file)) {
      const { t, r } = JSON.parse(line);
      if (!t) continue;
      if (!header.tablas.includes(t)) throw new Error(`Tabla inesperada: ${t}`);
      if (t === 'usuarios') r.password_hash = r.rol === 'admin' ? bcrypt.hashSync(password, 10) : unusable;
      await client.query(`INSERT INTO ${quote(t)} SELECT * FROM jsonb_populate_record(NULL::${quote(t)},$1::jsonb)`, [JSON.stringify(r)]);
      counts[t] = (counts[t] || 0) + 1;
    }
    for (const [t, n] of Object.entries(footer.conteos)) if ((counts[t] || 0) !== n) throw new Error(`Faltan registros en ${t}`);
    const { rows } = await client.query("SELECT table_name AS t,column_name AS c,pg_get_serial_sequence(quote_ident(table_name),column_name) AS s FROM information_schema.columns WHERE table_schema='public' AND column_default LIKE 'nextval(%'");
    for (const x of rows) if (x.s) await client.query(`SELECT setval($1::regclass,COALESCE((SELECT max(${quote(x.c)}) FROM ${quote(x.t)}),0)+1,false)`, [x.s]);
    await client.query("SELECT setval('alerta_numero_seq',COALESCE((SELECT max(numero) FROM alertas),0)+1,false)");
    await client.query('COMMIT');
    console.log('Respaldo recuperado:', counts);
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

main().then(() => pool.end()).catch(e => { console.error('No se restauró:', e.message); process.exit(1); });
