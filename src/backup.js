'use strict';

const { once } = require('node:events');
const zlib = require('node:zlib');
const { pool } = require('./db');

// No salen del servidor: claves de los usuarios ni accesos a sus dispositivos.
const SKIP_TABLES = ['push_subscriptions'];
const quote = name => `"${name.replace(/"/g, '""')}"`;

// Tablas ordenadas para que cada una venga después de las que referencia.
async function orderedTables(client) {
  const { rows } = await client.query("SELECT relname AS name FROM pg_class WHERE relnamespace='public'::regnamespace AND relkind='r' ORDER BY relname");
  const { rows: links } = await client.query(
    `SELECT c.relname AS child,p.relname AS parent FROM pg_constraint k JOIN pg_class c ON c.oid=k.conrelid JOIN pg_class p ON p.oid=k.confrelid
     WHERE k.contype='f' AND k.connamespace='public'::regnamespace AND k.conrelid<>k.confrelid`);
  const pending = rows.map(x => x.name).filter(x => !SKIP_TABLES.includes(x)), done = [];
  while (pending.length) {
    const i = pending.findIndex(t => links.every(l => l.child !== t || !pending.includes(l.parent)));
    if (i < 0) throw new Error(`Referencias circulares entre tablas: ${pending.join(', ')}`);
    done.push(pending.splice(i, 1)[0]);
  }
  return done;
}

// Una línea JSON por registro, comprimido y de a poco para no llenar la memoria.
async function writeBackup(output) {
  const client = await pool.connect();
  const gzip = zlib.createGzip();
  const failed = new Promise((_, reject) => { gzip.on('error', reject); output.on('error', reject); output.on('close', () => { if (!output.writableFinished) reject(new Error('Descarga interrumpida')); }); });
  failed.catch(() => {});
  const write = async line => { if (!gzip.write(`${line}\n`)) await Promise.race([once(gzip, 'drain'), failed]); };
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const tables = await orderedTables(client);
    gzip.pipe(output);
    await write(JSON.stringify({ sistema: 'boden', version: 1, creado: new Date().toISOString(), tablas: tables }));
    const counts = {};
    for (const table of tables) {
      counts[table] = 0;
      await client.query(`DECLARE filas NO SCROLL CURSOR FOR SELECT (to_jsonb(t)-'password_hash')::text AS r FROM public.${quote(table)} t`);
      for (;;) {
        const { rows } = await client.query('FETCH 20 FROM filas');
        if (!rows.length) break;
        for (const row of rows) await write(`{"t":${JSON.stringify(table)},"r":${row.r}}`);
        counts[table] += rows.length;
      }
      await client.query('CLOSE filas');
    }
    // El cierre confirma que el archivo está completo; sin él no se restaura.
    await write(JSON.stringify({ fin: true, conteos: counts }));
    await client.query('COMMIT');
    gzip.end();
    await Promise.race([once(output, 'finish'), failed]);
    return counts;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    gzip.destroy();
    output.destroy();
    throw error;
  } finally {
    client.release();
  }
}

module.exports = { writeBackup, quote };
