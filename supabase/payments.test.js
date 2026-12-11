import test from 'node:test';
import assert from 'node:assert/strict';
import { makeHandler } from './functions/payments/handler.js';
import { summarizeSales, summarizeSalesRange } from './functions/payments/sales.js';

function fixture(provider = null) {
  const rows = new Map();
  const images = new Map();
  const products = new Map();
  const store = {
    async insert(row) { rows.set(row.id, { ...row, created_at:new Date().toISOString() }); },
    async get(id) { return rows.get(id) || null; },
    async getByToken(token) { return [...rows.values()].find(row => row.checkout_token === token) || null; },
    async update(id, changes, status) {
      const row = rows.get(id);
      if (!row || row.status !== status) return null;
      const updated = { ...row, ...changes };
      rows.set(id, updated);
      return updated;
    },
    async list() { return [...rows.values()]; },
    async listByDateRange(start, end, limit) { return [...rows.values()].filter(row => row.created_at >= start && row.created_at < end).slice(0,limit); },
    async listSalesPage(offset, limit) { return [...rows.values()].filter(row => ['paid_qris', 'paid_qris_manual', 'paid_cash', 'double_paid'].includes(row.status)).slice(offset, offset + limit); },
    async listProducts() { return [...products.values()]; },
    async createProduct(row) { products.set(row.id, row); return row; },
    async uploadProductImage() { return 'https://example.supabase.co/photo.png'; },
    productImageUrl(path) { return `https://example.supabase.co/${path}`; },
    async uploadQr(id, file) { images.set(id, file); return `${id}.png`; },
    async getQrImage(key) { return new Response(images.get(key.slice(0,-4)), { headers:{ 'content-type':'image/png' } }); }
  };
  const handler = makeHandler({ store, provider, authorize:request => request.headers.get('authorization') === 'Bearer admin', siteOrigin:'https://haiaster.github.io', notificationSecret:'secret' });
  async function call(path, method = 'GET', body, authorized = false) {
    const response = await handler(new Request(`https://example.supabase.co/functions/v1/payments${path}`, { method, headers:{ ...(authorized ? { authorization:'Bearer admin' } : {}), ...(body ? { 'content-type':'application/json' } : {}) }, ...(body ? { body:JSON.stringify(body) } : {}) }));
    return { status:response.status, body:response.status === 204 ? null : await response.json() };
  }
  return { rows, products, call, handler };
}

const lines = [{ productId:'signature-0', variantIndex:0, qty:2 }];

test('manual QRIS order uses server price; only POS can mark it paid', async () => {
  const { call } = fixture();
  const created = await call('/orders', 'POST', { lines:[{ ...lines[0], price:1 }] });
  assert.equal(created.status, 201);
  assert.equal(created.body.amount, 50000);
  assert.equal(created.body.status, 'awaiting_qris_manual');
  const id = created.body.id;
  assert.equal((await call(`/pos/orders/${id}/confirm-qris`, 'POST')).status, 401);
  assert.equal((await call(`/orders/${id}`)).body.status, 'awaiting_qris_manual');
  assert.equal((await call(`/pos/orders/${id}/confirm-qris`, 'POST', null, true)).body.status, 'paid_qris_manual');
  assert.equal((await call(`/pos/orders/${id}/confirm-qris`, 'POST', null, true)).status, 409);
});

test('retrying checkout token does not create a second order', async () => {
  const { call, rows } = fixture();
  const checkoutToken = crypto.randomUUID();
  const first = await call('/orders', 'POST', { lines, checkoutToken });
  const second = await call('/orders', 'POST', { lines, checkoutToken });
  assert.equal(first.body.id, second.body.id);
  assert.equal(rows.size, 1);
  const changed = await call('/orders', 'POST', { lines:[{ ...lines[0], qty:1 }], checkoutToken });
  assert.equal(changed.status, 409);
});

test('customer name and table reach the cashier order and cannot change on retry', async () => {
  const { call, rows } = fixture();
  const checkoutToken = crypto.randomUUID();
  const details = { lines, checkoutToken, customerName:'  Astrid  ', tableNumber:' A-01 ' };
  const first = await call('/orders', 'POST', details);
  assert.equal(first.status, 201);
  assert.equal(first.body.customerName, 'Astrid');
  assert.equal(first.body.tableNumber, 'A-01');
  assert.equal(rows.get(first.body.id).customer_name, 'Astrid');
  assert.equal((await call('/pos/orders', 'GET', null, true)).body.orders[0].table_number, 'A-01');
  assert.equal((await call('/orders', 'POST', { ...details, tableNumber:'B-02' })).status, 409);
  assert.equal((await call('/orders', 'POST', { lines, customerName:'Astrid', tableNumber:'<script>' })).status, 400);
});

test('function handles Supabase function-local route paths', async () => {
  const { handler } = fixture();
  const response = await handler(new Request('https://example.supabase.co/orders', {
    method:'POST',
    headers:{ 'content-type':'application/json' },
    body:JSON.stringify({ lines })
  }));
  assert.equal(response.status, 201);
  assert.equal((await response.json()).amount, 50000);
});

test('cash path stays unpaid until cashier confirms it', async () => {
  const { call } = fixture();
  const id = (await call('/orders', 'POST', { lines })).body.id;
  assert.equal((await call(`/orders/${id}/cash`, 'POST')).body.status, 'awaiting_cash');
  assert.equal((await call(`/orders/${id}`)).body.status, 'awaiting_cash');
  assert.equal((await call(`/pos/orders/${id}/confirm-cash`, 'POST', null, true)).body.status, 'paid_cash');
});

test('cashier QR upload becomes visible on customer receipt, without marking paid', async () => {
  const { call, handler } = fixture();
  const id = (await call('/orders', 'POST', { lines })).body.id;
  const form = new FormData();
  form.set('qr', new File([new Uint8Array(256)], 'qris.png', { type:'image/png' }));
  const denied = await handler(new Request(`https://example.supabase.co/functions/v1/payments/pos/orders/${id}/qr`, { method:'POST', body:form }));
  assert.equal(denied.status, 401);
  const uploaded = await handler(new Request(`https://example.supabase.co/functions/v1/payments/pos/orders/${id}/qr`, { method:'POST', headers:{ authorization:'Bearer admin' }, body:form }));
  assert.equal(uploaded.status, 200);
  const order = (await call(`/orders/${id}`)).body;
  assert.equal(order.status, 'awaiting_qris_manual');
  assert.equal(order.qrUrl, `/orders/${id}/qr`);
  const image = await handler(new Request(`https://example.supabase.co/functions/v1/payments/orders/${id}/qr`));
  assert.equal(image.headers.get('content-type'), 'image/png');
});

test('automatic QRIS requires matching GoBiz settlement', async () => {
  let status = 'pending';
  let tx;
  const provider = {
    async createTransaction(id, priced) { tx = { id:'tx-1', order_id:id, gross_amount:priced.amount, currency:'IDR', status, qr_url:'https://api.gobiz.co.id/qr.png' }; return tx; },
    async getTransaction() { return { ...tx, status }; },
    async getQrImage() { return new Response('image', { headers:{ 'content-type':'image/png' } }); }
  };
  const { call } = fixture(provider);
  const id = (await call('/orders', 'POST', { lines })).body.id;
  assert.equal((await call(`/orders/${id}`)).body.status, 'pending_qris');
  status = 'settlement';
  assert.equal((await call(`/pos/orders/${id}/sync`, 'POST', null, true)).body.status, 'paid_qris');
  assert.equal((await call(`/orders/${id}/cash`, 'POST')).status, 409);
});

test('invalid cart and unsigned GoBiz webhook cannot mark an order paid', async () => {
  const { call } = fixture();
  assert.equal((await call('/orders', 'POST', { lines:[{ productId:'missing', variantIndex:0, qty:1 }] })).status, 400);
  assert.equal((await call('/webhook/gobiz', 'POST', { header:{ event_name:'payment.transaction.settlement' } })).status, 401);
});

test('sales summary is cashier only and counts paid orders', async () => {
  const { call } = fixture();
  const id = (await call('/orders', 'POST', { lines })).body.id;
  assert.equal((await call('/pos/summary')).status, 401);
  assert.equal((await call('/pos/summary', 'GET', null, true)).body.allTimeRevenue, 0);
  await call(`/pos/orders/${id}/confirm-qris`, 'POST', null, true);
  const summary = (await call('/pos/summary', 'GET', null, true)).body;
  assert.equal(summary.allTimeRevenue, 50000);
  assert.equal(summary.allTimeOrders, 1);
  assert.equal(summary.monthRevenue, 50000);
  assert.equal(summary.topProducts[0].qty, 2);
});

test('sales use Jakarta calendar dates and exclude unpaid and unresolved double payments', () => {
  const summary = summarizeSales([
    { status:'paid_qris_manual', amount:25000, paid_at:'2026-12-08T17:30:00Z', lines:[{ productId:'senja', name:'Batas Senja', qty:1, unitPrice:25000 }] },
    { status:'paid_cash', amount:50000, paid_at:'2026-11-30T16:00:00Z', lines:[{ productId:'senja', name:'Batas Senja', qty:2, unitPrice:25000 }] },
    { status:'awaiting_cash', amount:25000, paid_at:null, lines:[] },
    { status:'double_paid', amount:25000, paid_at:'2026-12-08T18:00:00Z', lines:[] }
  ], new Date('2026-12-08T18:00:00Z'));
  assert.equal(summary.today, '2026-12-09');
  assert.equal(summary.todayRevenue, 25000);
  assert.equal(summary.monthRevenue, 25000);
  assert.equal(summary.allTimeRevenue, 75000);
  assert.equal(summary.topProducts[0].qty, 1);
  assert.equal(summary.unresolvedDoublePayments, 1);
  assert.deepEqual(summary.charts.daily.at(-1), { key:'2026-12-09', revenue:25000, orders:1 });
  assert.deepEqual(summary.charts.monthly.at(-2), { key:'2026-11', revenue:50000, orders:1 });
  assert.deepEqual(summary.charts.yearly.at(-1), { key:'2026', revenue:75000, orders:2 });
  assert.equal(summary.charts.daily.length, 7);
  assert.equal(summary.charts.monthly.length, 12);
  assert.equal(summary.charts.yearly.length, 5);
});

test('cashier date filters use Jakarta days and exclude old receipts from today', async () => {
  const { rows, call } = fixture();
  const old = (await call('/orders', 'POST', { lines })).body.id;
  rows.get(old).created_at = '2026-12-09T16:30:00Z'; // 9 Dec, 23:30 WIB
  const current = (await call('/orders', 'POST', { lines })).body.id;
  rows.get(current).created_at = '2026-12-09T17:30:00Z'; // 10 Dec, 00:30 WIB
  const today = await call('/pos/orders?from=2026-12-10&to=2026-12-10', 'GET', null, true);
  assert.deepEqual(today.body.orders.map(row => row.id), [current]);
  const archive = await call('/pos/orders?from=2026-12-09&to=2026-12-09', 'GET', null, true);
  assert.deepEqual(archive.body.orders.map(row => row.id), [old]);
  assert.equal((await call('/pos/orders?from=2026-12-11&to=2026-12-10', 'GET', null, true)).status, 400);
});

test('date range revenue counts only paid orders and ranks products', () => {
  const rows = [
    { status:'paid_cash', amount:25000, paid_at:'2026-12-09T17:30:00Z', lines:[{ productId:'a',name:'Senja',qty:1,unitPrice:25000 }] },
    { status:'paid_qris_manual', amount:50000, paid_at:'2026-12-10T17:30:00Z', lines:[{ productId:'a',name:'Senja',qty:2,unitPrice:25000 }] },
    { status:'paid_cash', amount:18000, paid_at:'2026-12-11T17:30:00Z', lines:[{ productId:'b',name:'Tea',qty:1,unitPrice:18000 }] },
    { status:'awaiting_cash', amount:99999, paid_at:null, lines:[] }
  ];
  const report = summarizeSalesRange(rows, '2026-12-10', '2026-12-11');
  assert.equal(report.revenue, 75000);
  assert.equal(report.orders, 2);
  assert.equal(report.topProducts[0].qty, 3);
  assert.equal(report.daily.length, 2);
});

test('owner can add a product and server prices it for customer checkout', async () => {
  const { handler, call } = fixture();
  const form = new FormData();
  form.set('name', 'Kopi Baru'); form.set('section', 'coffee'); form.set('cold', '29000');
  form.set('image', new File([new Uint8Array(256)], 'coffee.png', { type:'image/png' }));
  const path = 'https://example.supabase.co/functions/v1/payments/pos/products';
  assert.equal((await handler(new Request(path, { method:'POST', body:form }))).status, 401);
  const response = await handler(new Request(path, { method:'POST', headers:{ authorization:'Bearer admin' }, body:form }));
  assert.equal(response.status, 201);
  const product = await response.json();
  assert.equal((await call('/catalog')).body.products[0].id, product.id);
  const order = await call('/orders', 'POST', { lines:[{ productId:product.id, variantIndex:0, qty:2, price:1 }] });
  assert.equal(order.body.amount, 58000);
});
