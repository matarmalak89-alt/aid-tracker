'use strict';
// Data store on PostgreSQL (Neon). Same functions as store-memory.js.
// The primary key (pk, sk) is what makes a duplicate record impossible.
const { Pool } = require('pg');

function createPostgresStore(connectionString) {
  const pool = new Pool({ connectionString, max: 5, idleTimeoutMillis: 5000 });
  let ready;
  async function query(sql, values) {
    ready ??= pool.query(`CREATE TABLE IF NOT EXISTS items (
      pk text NOT NULL, sk text COLLATE "C" NOT NULL, data jsonb NOT NULL, PRIMARY KEY (pk, sk))`)
      .catch((err) => { ready = undefined; throw err; });
    await ready;
    return pool.query(sql, values);
  }
  return {
    async get(pk, sk) {
      const { rows } = await query('SELECT data FROM items WHERE pk = $1 AND sk = $2', [pk, sk]);
      return rows[0]?.data || null;
    },
    async list(pk, prefix = '') {
      const { rows } = await query('SELECT data FROM items WHERE pk = $1 AND starts_with(sk, $2) ORDER BY sk', [pk, prefix]);
      return rows.map((r) => r.data);
    },
    async put(item, { ifAbsent = false } = {}) {
      const onConflict = ifAbsent ? 'DO NOTHING' : 'DO UPDATE SET data = excluded.data';
      const { rowCount } = await query(
        `INSERT INTO items (pk, sk, data) VALUES ($1, $2, $3) ON CONFLICT (pk, sk) ${onConflict}`,
        [item.pk, item.sk, JSON.stringify(item)]);
      return rowCount === 1;
    },
    async del(pk, sk) { await query('DELETE FROM items WHERE pk = $1 AND sk = $2', [pk, sk]); },
    // Adds 1 to a counter in one step, so requests at the same moment are all counted.
    async increment(pk, sk) {
      const { rows } = await query(`INSERT INTO items (pk, sk, data) VALUES ($1, $2, jsonb_build_object('pk', $1::text, 'sk', $2::text, 'count', 1))
        ON CONFLICT (pk, sk) DO UPDATE SET data = jsonb_set(items.data, '{count}', to_jsonb((items.data->>'count')::int + 1))
        RETURNING data`, [pk, sk]);
      return rows[0].data.count;
    },
    // Replaces everything under the given pks. If any part fails, nothing changes.
    async replaceAll(pks, items) {
      await query('SELECT 1');
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query('DELETE FROM items WHERE pk = ANY($1)', [pks]);
        await client.query(`INSERT INTO items (pk, sk, data)
          SELECT i->>'pk', i->>'sk', i FROM jsonb_array_elements($1::jsonb) AS i`, [JSON.stringify(items)]);
        await client.query('COMMIT');
      } catch (err) { await client.query('ROLLBACK'); throw err; } finally { client.release(); }
    },
    close: () => pool.end(),
  };
}

module.exports = { createPostgresStore };
