'use strict';
// Data store for running on a laptop. Optionally saved to one JSON file.
const fs = require('node:fs');
const path = require('node:path');

function createMemoryStore(file) {
  const items = new Map();
  if (file && fs.existsSync(file)) {
    for (const item of JSON.parse(fs.readFileSync(file, 'utf8'))) items.set(key(item.pk, item.sk), item);
  }
  function save() {
    if (!file) return;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(`${file}.tmp`, JSON.stringify([...items.values()], null, 1));
    fs.renameSync(`${file}.tmp`, file);
  }
  return {
    async get(pk, sk) { const i = items.get(key(pk, sk)); return i ? structuredClone(i) : null; },
    async list(pk, prefix = '') {
      return [...items.values()]
        .filter((i) => i.pk === pk && i.sk.startsWith(prefix))
        .sort((a, b) => (a.sk < b.sk ? -1 : 1))
        .map((i) => structuredClone(i));
    },
    // Returns false when ifAbsent is set and the item already exists.
    async put(item, { ifAbsent = false } = {}) {
      const k = key(item.pk, item.sk);
      if (ifAbsent && items.has(k)) return false;
      items.set(k, structuredClone(item));
      save();
      return true;
    },
    async del(pk, sk) { items.delete(key(pk, sk)); save(); },
    async increment(pk, sk) {
      const item = items.get(key(pk, sk)) || { pk, sk, count: 0 };
      item.count += 1;
      items.set(key(pk, sk), item);
      save();
      return item.count;
    },
    async replaceAll(pks, newItems) {
      for (const [k, i] of items) if (pks.includes(i.pk)) items.delete(k);
      for (const i of newItems) items.set(key(i.pk, i.sk), structuredClone(i));
      save();
    },
  };
}

const key = (pk, sk) => `${pk}|${sk}`;

module.exports = { createMemoryStore };
