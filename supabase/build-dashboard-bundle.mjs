import { readFile, writeFile } from 'node:fs/promises';

const source = async path => (await readFile(new URL(path, import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
const catalog = (await source('functions/_shared/catalog.js')).replace(/^export /gm, '');
const sales = (await source('functions/payments/sales.js')).replace(/^export /gm, '');
const handler = (await source('functions/payments/handler.js'))
  .replace(/^import .*\n/gm, '')
  .replace(/^export /gm, '');
const entry = (await source('functions/payments/index.ts'))
  .replace("import { makeHandler } from './handler.js';\n", '');
const bundle = [entry.split('\n')[0], catalog, sales, handler, entry.split('\n').slice(1).join('\n')].join('\n\n');
await writeFile(new URL('dashboard-bundle.ts', import.meta.url), bundle);
console.log(`Wrote dashboard-bundle.ts (${Buffer.byteLength(bundle)} bytes)`);
