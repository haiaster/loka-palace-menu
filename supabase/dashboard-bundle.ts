import { createClient } from 'npm:@supabase/supabase-js@2.95.0';

// Prices are in whole rupiah. Keep this list in sync with the public menu.
// The server never accepts a price supplied by the browser.
const catalog = Object.freeze({
  'signature-0': { name: 'Batas Senja', variants: [['Cold', 25000]] },
  'signature-1': { name: 'Jingga', variants: [['Cold', 25000]] },
  'signature-2': { name: 'Senja', variants: [['Cold', 25000]] },
  'signature-3': { name: 'Kopi Loka', variants: [['Cold', 25000]] },
  'signature-4': { name: 'Loka Aren', variants: [['Cold', 25000]] },
  'coffee-5': { name: 'Espresso', variants: [['Hot', 15000]] },
  'coffee-6': { name: 'Americano', variants: [['Cold', 18000], ['Hot', 15000]] },
  'coffee-7': { name: 'Café Latte', variants: [['Hot', 22000], ['Cold', 23000]] },
  'coffee-8': { name: 'Cappuccino', variants: [['Cold', 23000], ['Hot', 22000]] },
  'coffee-9': { name: 'Caramel Latte', variants: [['Cold', 28000]] },
  'coffee-10': { name: 'Hazelnut Latte', variants: [['Cold', 28000]] },
  'coffee-11': { name: 'Butterscotch', variants: [['Cold', 28000]] },
  'coffee-12': { name: 'Gingerbread', variants: [['Cold', 28000]] },
  'coffee-13': { name: 'Vanilla Latte', variants: [['Cold', 28000]] },
  'coffee-14': { name: 'Red Velvet Coffee', variants: [['Cold', 28000]] },
  'coffee-15': { name: 'Dirty Matcha', variants: [['Cold', 28000]] },
  'coffee-16': { name: 'Mochaccino', variants: [['Cold', 28000]] },
  'noncoffee-17': { name: 'Chocolate', variants: [['Cold', 25000], ['Hot', 24000]] },
  'noncoffee-18': { name: 'Matcha', variants: [['Cold', 25000], ['Hot', 24000]] },
  'noncoffee-19': { name: 'Red Velvet', variants: [['Cold', 25000], ['Hot', 24000]] },
  'noncoffee-20': { name: 'Matcha Latte', variants: [['Cold', 28000], ['Hot', 26000]] },
  'tea-21': { name: 'Ice Tea', variants: [['Cold', 18000]] },
  'tea-22': { name: 'Lemon Tea', variants: [['Cold', 20000]] },
  'tea-23': { name: 'Rosella Tea', variants: [['Cold', 20000]] },
  'fresh-24': { name: 'Rosella Fizz', variants: [['Cold', 20000]] },
  'fresh-25': { name: 'Melon Fizz', variants: [['Cold', 20000]] },
  'fresh-26': { name: 'Lychee Fizz', variants: [['Cold', 20000]] },
  'special-27': { name: 'Rosella', variants: [['Cold', 20000]] }
});

function priceOrder(lines) {
  if (!Array.isArray(lines) || lines.length < 1 || lines.length > 30) throw new Error('Keranjang tidak valid.');
  const priced = lines.map(line => {
    const product = catalog[line?.productId];
    const variant = product?.variants[line?.variantIndex];
    if (!variant || !Number.isInteger(line.qty) || line.qty < 1 || line.qty > 99) throw new Error('Isi keranjang tidak valid.');
    return { productId: line.productId, variantIndex: line.variantIndex, name: product.name, variant: variant[0], qty: line.qty, unitPrice: variant[1] };
  });
  const amount = priced.reduce((sum, line) => sum + line.unitPrice * line.qty, 0);
  if (amount > 10000000) throw new Error('Total pesanan terlalu besar.');
  return { lines: priced, amount };
}


const paidStatuses = new Set(['paid_qris', 'paid_qris_manual', 'paid_cash']);
const dateFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit'
});

const jakartaDay = value => {
  const parts = Object.fromEntries(dateFormatter.formatToParts(new Date(value)).map(part => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
};

function summarizeSales(rows, now = new Date()) {
  const today = jakartaDay(now);
  const month = today.slice(0, 7);
  const year = Number(today.slice(0, 4));
  const monthIndex = Number(today.slice(5, 7)) - 1;
  const dailyKeys = Array.from({ length: 7 }, (_, index) =>
    new Date(Date.parse(`${today}T00:00:00Z`) - (6 - index) * 86400000).toISOString().slice(0, 10));
  const monthlyKeys = Array.from({ length: 12 }, (_, index) =>
    new Date(Date.UTC(year, monthIndex - 11 + index, 1)).toISOString().slice(0, 7));
  const yearlyKeys = Array.from({ length: 5 }, (_, index) => String(year - 4 + index));
  const result = {
    today, month, todayRevenue: 0, todayOrders: 0,
    monthRevenue: 0, monthOrders: 0, allTimeRevenue: 0, allTimeOrders: 0,
    topProducts: [], unresolvedDoublePayments: 0,
    charts: { daily: [], monthly: [], yearly: [] }
  };
  const products = new Map();
  const bucketTotals = new Map();
  const addToBucket = (key, amount) => {
    const bucket = bucketTotals.get(key) || { revenue: 0, orders: 0 };
    bucket.revenue += amount;
    bucket.orders++;
    bucketTotals.set(key, bucket);
  };
  for (const row of rows) {
    if (row.status === 'double_paid') { result.unresolvedDoublePayments++; continue; }
    if (!paidStatuses.has(row.status) || !row.paid_at || !Number.isSafeInteger(row.amount)) continue;
    const day = jakartaDay(row.paid_at);
    addToBucket(day, row.amount);
    addToBucket(day.slice(0, 7), row.amount);
    addToBucket(day.slice(0, 4), row.amount);
    result.allTimeRevenue += row.amount;
    result.allTimeOrders++;
    if (day === today) { result.todayRevenue += row.amount; result.todayOrders++; }
    if (day.slice(0, 7) !== month) continue;
    result.monthRevenue += row.amount;
    result.monthOrders++;
    for (const line of Array.isArray(row.lines) ? row.lines : []) {
      const key = String(line.productId || line.name);
      const qty = Number(line.qty);
      if (!key || !Number.isSafeInteger(qty) || qty < 1) continue;
      const product = products.get(key) || { name: String(line.name || key), qty: 0, revenue: 0 };
      product.qty += qty;
      product.revenue += Number(line.unitPrice || 0) * qty;
      products.set(key, product);
    }
  }
  result.topProducts = [...products.values()].sort((a, b) => b.qty - a.qty || b.revenue - a.revenue || a.name.localeCompare(b.name)).slice(0, 5);
  const series = keys => keys.map(key => ({ key, revenue: bucketTotals.get(key)?.revenue || 0, orders: bucketTotals.get(key)?.orders || 0 }));
  result.charts = { daily: series(dailyKeys), monthly: series(monthlyKeys), yearly: series(yearlyKeys) };
  return result;
}



const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
});

const publicOrder = row => ({
  id: row.id,
  status: row.status,
  amount: row.amount,
  lines: row.lines,
  createdAt: row.created_at,
  paidAt: row.paid_at,
  qrUrl: ['pending_qris', 'awaiting_qris_manual'].includes(row.status) && row.qr_url ? `/orders/${row.id}/qr` : null
});

const settled = transaction => String(transaction?.status).toLowerCase() === 'settlement';

async function verifyNotification(raw, signature, secret) {
  if (!secret || !/^[0-9a-f]{64}$/i.test(signature || '')) return false;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const expected = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(raw)));
  const received = Uint8Array.from([...String(signature).matchAll(/../g)].map(match => parseInt(match[0], 16)));
  return expected.reduce((diff, byte, index) => diff | (byte ^ received[index]), 0) === 0;
}

function makeHandler({ store, provider, authorize, siteOrigin, notificationSecret }) {
  async function salesSummary() {
    const rows = [];
    const pageSize = 500;
    for (let offset = 0; ; offset += pageSize) {
      const page = await store.listSalesPage(offset, pageSize);
      rows.push(...page);
      if (page.length < pageSize) break;
    }
    return json(summarizeSales(rows));
  }
  async function applyProviderStatus(row, force = false) {
    if (!provider) return row;
    if (!row.provider_transaction_id || !['pending_qris', 'awaiting_cash', 'paid_cash'].includes(row.status)) return row;
    if (!force && row.checked_at && Date.now() - Date.parse(row.checked_at) < 5000) return row;
    const transaction = await provider.getTransaction(row.provider_transaction_id);
    if (transaction.id !== row.provider_transaction_id || transaction.order_id !== row.id || Number(transaction.gross_amount) !== row.amount || transaction.currency !== 'IDR') {
      throw new Error('GoBiz mengembalikan transaksi yang tidak cocok.');
    }
    const changes = /** @type {{ checked_at: string, status?: string, payment_method?: string, paid_at?: string }} */ ({ checked_at: new Date().toISOString() });
    if (settled(transaction)) {
      changes.status = row.status === 'paid_cash' ? 'double_paid' : 'paid_qris';
      changes.payment_method = row.status === 'paid_cash' ? 'cash+qris' : 'qris';
      changes.paid_at = row.paid_at || transaction.settlement_at || changes.checked_at;
    }
    return await store.update(row.id, changes, row.status) || await store.get(row.id);
  }

  async function createOrder(request) {
    if (Number(request.headers.get('content-length') || 0) > 8192) return json({ error: 'Pesanan terlalu besar.' }, 413);
    let priced;
    let checkoutToken;
    try {
      const input = await request.json();
      priced = priceOrder(input.lines);
      checkoutToken = input.checkoutToken || crypto.randomUUID();
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(checkoutToken)) throw new Error('Identitas checkout tidak valid.');
    }
    catch (error) { return json({ error: error.message || 'Pesanan tidak valid.' }, 400); }
    const sameOrder = row => row.amount === priced.amount && Array.isArray(row.lines) && row.lines.length === priced.lines.length && row.lines.every((line, index) =>
      line.productId === priced.lines[index].productId && line.variantIndex === priced.lines[index].variantIndex && line.qty === priced.lines[index].qty);
    const previous = await store.getByToken(checkoutToken);
    if (previous) return sameOrder(previous)
      ? json(publicOrder(previous)) : json({ error:'Checkout lama tidak cocok dengan keranjang.' }, 409);
    const id = `LP-${crypto.randomUUID()}`;
    try { await store.insert({ id, checkout_token:checkoutToken, status: provider ? 'creating' : 'awaiting_qris_manual', payment_method: 'qris', amount: priced.amount, lines: priced.lines }); }
    catch (error) {
      const existing = await store.getByToken(checkoutToken);
      if (existing) return sameOrder(existing) ? json(publicOrder(existing)) : json({ error:'Checkout lama tidak cocok dengan keranjang.' }, 409);
      throw error;
    }
    if (!provider) return json(publicOrder(await store.get(id)), 201);
    try {
      const transaction = await provider.createTransaction(id, priced);
      if (transaction.order_id !== id || Number(transaction.gross_amount) !== priced.amount || !transaction.id || !transaction.qr_url) {
        throw new Error('Detail QRIS GoBiz tidak cocok.');
      }
      const row = await store.update(id, { status: 'pending_qris', provider_transaction_id: transaction.id, qr_url: transaction.qr_url }, 'creating');
      return json(publicOrder(row), 201);
    } catch (error) {
      console.error('QRIS creation failed:', error);
      const row = await store.update(id, { status: 'payment_error' }, 'creating');
      return json({ ...publicOrder(row), error: 'QRIS belum tersedia. Pembayaran tunai tetap bisa dipilih.' }, 201);
    }
  }

  async function customerOrder(id) {
    let row = await store.get(id);
    if (!row) return json({ error: 'Pesanan tidak ditemukan.' }, 404);
    try { row = await applyProviderStatus(row); }
    catch (error) { console.error('GoBiz status check failed:', error); }
    return json(publicOrder(row));
  }

  async function chooseCash(id) {
    let row = await store.get(id);
    if (!row) return json({ error: 'Pesanan tidak ditemukan.' }, 404);
    try { row = await applyProviderStatus(row, true); }
    catch (error) { console.error('GoBiz status check failed:', error); return json({ error: 'Status QRIS belum dapat dicek. Coba lagi.' }, 503); }
    if (row.status === 'paid_qris' || row.status === 'double_paid') return json(publicOrder(row), 409);
    if (row.status === 'awaiting_cash') return json(publicOrder(row));
    if (!['pending_qris', 'awaiting_qris_manual', 'payment_error'].includes(row.status)) return json({ error: 'Metode pembayaran tidak dapat diubah.' }, 409);
    row = await store.update(id, { status: 'awaiting_cash', payment_method: 'cash' }, row.status);
    return json(publicOrder(row || await store.get(id)));
  }

  async function cashPaid(id) {
    let row = await store.get(id);
    if (!row) return json({ error: 'Pesanan tidak ditemukan.' }, 404);
    if (row.status !== 'awaiting_cash') return json({ error: 'Pesanan ini tidak menunggu pembayaran tunai.' }, 409);
    try { row = await applyProviderStatus(row, true); }
    catch (error) { console.error('GoBiz status check failed:', error); return json({ error: 'Status QRIS belum dapat dicek; tunai belum boleh dikonfirmasi.' }, 503); }
    if (row.status !== 'awaiting_cash') return json({ error: 'QRIS sudah dibayar. Jangan terima tunai untuk pesanan ini.', order: publicOrder(row) }, 409);
    row = await store.update(id, { status: 'paid_cash', payment_method: 'cash', paid_at: new Date().toISOString() }, 'awaiting_cash');
    return row ? json(publicOrder(row)) : json({ error: 'Status pesanan berubah. Muat ulang POS.' }, 409);
  }

  async function manualQrPaid(id) {
    const row = await store.get(id);
    if (!row) return json({ error: 'Pesanan tidak ditemukan.' }, 404);
    if (row.status !== 'awaiting_qris_manual') return json({ error: 'Pesanan ini tidak menunggu QRIS manual.' }, 409);
    const updated = await store.update(id, { status: 'paid_qris_manual', payment_method: 'qris', paid_at: new Date().toISOString() }, 'awaiting_qris_manual');
    return updated ? json(publicOrder(updated)) : json({ error: 'Status pesanan berubah. Muat ulang POS.' }, 409);
  }

  async function uploadManualQr(id, request) {
    const row = await store.get(id);
    if (!row || row.status !== 'awaiting_qris_manual') return json({ error: 'Pesanan QRIS manual tidak ditemukan.' }, 409);
    const file = (await request.formData()).get('qr');
    if (!(file instanceof File) || !['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size < 100 || file.size > 1000000) {
      return json({ error: 'Pilih gambar QRIS PNG, JPEG, atau WebP maksimal 1 MB.' }, 400);
    }
    const key = await store.uploadQr(id, file);
    const updated = await store.update(id, { qr_url:key }, 'awaiting_qris_manual');
    return updated ? json(publicOrder(updated)) : json({ error: 'Pesanan berubah. Unggah ulang QRIS.' }, 409);
  }

  async function webhook(request) {
    const raw = await request.text();
    if (!provider || !(await verifyNotification(raw, request.headers.get('x-go-signature'), notificationSecret))) return json({ error: 'Signature tidak valid.' }, 401);
    const event = JSON.parse(raw);
    if (event.header?.event_name !== 'payment.transaction.settlement') return new Response(null, { status: 204 });
    const id = event.body?.transaction?.order_id;
    const row = await store.get(id);
    if (!row || row.provider_transaction_id !== event.body?.transaction?.id) return json({ error: 'Transaksi tidak ditemukan.' }, 404);
    await applyProviderStatus(row, true);
    return new Response(null, { status: 204 });
  }

  return async request => {
    const origin = request.headers.get('origin');
    if (origin && origin !== siteOrigin) return json({ error: 'Origin tidak diizinkan.' }, 403);
    const cors = { 'access-control-allow-origin': siteOrigin, 'access-control-allow-methods': 'GET, POST, OPTIONS', 'access-control-allow-headers': 'content-type, authorization, apikey', 'vary': 'Origin' };
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    // Supabase may pass either the public gateway path or the function-local path.
    const path = new URL(request.url).pathname.replace(/^.*\/payments(?=\/|$)/, '') || '/';
    const order = path.match(/^\/orders\/(LP-[0-9a-f-]{36})(?:\/(qr|cash))?$/);
    const posOrder = path.match(/^\/pos\/orders\/(LP-[0-9a-f-]{36})\/(confirm-cash|confirm-qris|sync|qr)$/);
    let response;
    try {
      if (path === '/orders' && request.method === 'POST') response = await createOrder(request);
      else if (order && request.method === 'GET' && !order[2]) response = await customerOrder(order[1]);
      else if (order && request.method === 'GET' && order[2] === 'qr') {
        const row = await store.get(order[1]);
        response = row?.status === 'pending_qris' && row.qr_url && provider ? await provider.getQrImage(row.qr_url)
          : row?.status === 'awaiting_qris_manual' && row.qr_url ? await store.getQrImage(row.qr_url)
          : json({ error: 'QRIS tidak tersedia.' }, 404);
      }
      else if (order && request.method === 'POST' && order[2] === 'cash') response = await chooseCash(order[1]);
      else if (path === '/webhook/gobiz' && request.method === 'POST') response = await webhook(request);
      else if (path.startsWith('/pos/')) {
        const allowed = await authorize(request);
        if (!allowed) response = json({ error: 'Akses kasir ditolak.' }, 401);
        else if (path === '/pos/orders' && request.method === 'GET') response = json({ orders: await store.list(100) });
        else if (path === '/pos/summary' && request.method === 'GET') response = await salesSummary();
        else if (posOrder && request.method === 'POST' && posOrder[2] === 'confirm-cash') response = await cashPaid(posOrder[1]);
        else if (posOrder && request.method === 'POST' && posOrder[2] === 'confirm-qris') response = await manualQrPaid(posOrder[1]);
        else if (posOrder && request.method === 'POST' && posOrder[2] === 'qr') response = await uploadManualQr(posOrder[1], request);
        else if (posOrder && request.method === 'POST' && posOrder[2] === 'sync') {
          const row = await store.get(posOrder[1]);
          response = row ? json(publicOrder(await applyProviderStatus(row, true))) : json({ error: 'Pesanan tidak ditemukan.' }, 404);
        } else response = json({ error: 'Tidak ditemukan.' }, 404);
      } else response = json({ error: 'Tidak ditemukan.' }, 404);
    } catch (error) {
      console.error('Payment function failed:', error);
      response = json({ error: 'Layanan pesanan sedang bermasalah.' }, 503);
    }
    const headers = new Headers(response.headers);
    for (const [key, value] of Object.entries(cors)) headers.set(key, value);
    headers.set('cache-control', 'no-store');
    return new Response(response.body, { status: response.status, headers });
  };
}



const supabaseUrl = Deno.env.get('SUPABASE_URL');
const secretKeys = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') || '{}');
const serviceKey = secretKeys.default || Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
const siteOrigin = Deno.env.get('SITE_ORIGIN') || 'https://haiaster.github.io';
const adminUserId = Deno.env.get('POS_ADMIN_USER_ID');
const notificationSecret = Deno.env.get('GOBIZ_NOTIFICATION_SECRET');
const outletId = Deno.env.get('GOBIZ_OUTLET_ID');
const clientId = Deno.env.get('GOAUTH_CLIENT_ID');
const clientSecret = Deno.env.get('GOAUTH_CLIENT_SECRET');
const sandbox = Deno.env.get('GOBIZ_ENV') !== 'production';
const apiBase = sandbox ? 'https://api.partner-sandbox.gobiz.co.id' : 'https://api.gobiz.co.id';
const authBase = sandbox ? 'https://integration-goauth.gojekapi.com' : 'https://accounts.go-jek.com';

if (!supabaseUrl || !serviceKey || !adminUserId) {
  throw new Error('Supabase or POS secrets are missing.');
}
const automated = Boolean(notificationSecret && outletId && clientId && clientSecret);

const supabase = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
const table = () => supabase.from('loka_orders');
const checked = ({ data, error }) => { if (error) throw error; return data; };
const store = {
  async insert(row) { return checked(await table().insert(row).select().single()); },
  async get(id) { return checked(await table().select('*').eq('id', id).maybeSingle()); },
  async getByToken(token) { return checked(await table().select('*').eq('checkout_token', token).maybeSingle()); },
  async update(id, changes, currentStatus) {
    return checked(await table().update({ ...changes, updated_at: new Date().toISOString() })
      .eq('id', id).eq('status', currentStatus).select().maybeSingle());
  },
  async list(limit) { return checked(await table().select('*').order('created_at', { ascending: false }).limit(limit)); },
  async listSalesPage(offset, limit) {
    return checked(await table().select('status,amount,lines,paid_at')
      .in('status', ['paid_qris', 'paid_qris_manual', 'paid_cash', 'double_paid'])
      .order('paid_at', { ascending: false }).range(offset, offset + limit - 1));
  },
  async uploadQr(id, file) {
    const key = `${id}.${file.type === 'image/jpeg' ? 'jpg' : file.type === 'image/webp' ? 'webp' : 'png'}`;
    const { error } = await supabase.storage.from('loka-qris').upload(key, file, { contentType:file.type, upsert:true });
    if (error) throw error;
    return key;
  },
  async getQrImage(key) {
    if (!/^LP-[0-9a-f-]{36}\.(png|jpg|webp)$/.test(key)) return Response.json({ error:'QRIS tidak valid.' }, { status:404 });
    const { data, error } = await supabase.storage.from('loka-qris').download(key);
    if (error || !data) return Response.json({ error:'QRIS tidak ditemukan.' }, { status:404 });
    return new Response(data, { headers:{ 'content-type':data.type, 'cache-control':'no-store' } });
  }
};

let tokenCache = null;
async function token() {
  if (tokenCache && tokenCache.expires > Date.now() + 60000) return tokenCache.value;
  const response = await fetch(`${authBase}/oauth2/token`, {
    method: 'POST',
    headers: {
      authorization: `Basic ${btoa(`${clientId}:${clientSecret}`)}`,
      'content-type': 'application/x-www-form-urlencoded'
    },
    body: new URLSearchParams({ grant_type: 'client_credentials', scope: 'payment:transaction:read payment:transaction:write' }),
    signal: AbortSignal.timeout(12000)
  });
  const result = await response.json();
  if (!response.ok || !result.access_token) throw new Error('GoBiz authorization failed.');
  tokenCache = { value: result.access_token, expires: Date.now() + Math.min(Number(result.expires_in) || 300, 3600) * 1000 };
  return tokenCache.value;
}

async function goBiz(method, path, body = null, idempotencyKey = null) {
  const response = await fetch(`${apiBase}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${await token()}`,
      'content-type': 'application/json',
      ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {})
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(12000)
  });
  const result = await response.json();
  if (!response.ok || result.success !== true) throw new Error(`GoBiz API failed: ${response.status}`);
  return result.data;
}

const transactionPath = `/integrations/payment/outlets/${encodeURIComponent(outletId)}`;
const goBizProvider = {
  async createTransaction(orderId, priced) {
    const data = await goBiz('POST', `${transactionPath}/v2/transactions`, {
      payment_type: 'qris',
      transaction_details: { order_id: orderId, gross_amount: priced.amount, currency: 'IDR' },
      item_details: priced.lines.map(line => ({ id: `${line.productId}-${line.variantIndex}`, name: `${line.name} ${line.variant}`, price: line.unitPrice, quantity: line.qty }))
    }, orderId.replace(/[^a-f0-9]/g, '').slice(0, 32));
    return { ...data.transaction, qr_url: data.actions?.find(action => action.name === 'generate-qr-code')?.url };
  },
  async getTransaction(transactionId) {
    const data = await goBiz('GET', `${transactionPath}/v1/transactions/${encodeURIComponent(transactionId)}`);
    return data.transaction;
  },
  async getQrImage(qrUrl) {
    const url = new URL(qrUrl);
    if (url.protocol !== 'https:' || !['api.gobiz.co.id', 'api.partner-sandbox.gobiz.co.id', 'api.sandbox.gobiz.co.id'].includes(url.hostname)) {
      return Response.json({ error: 'Alamat QRIS tidak valid.' }, { status: 502 });
    }
    let response = await fetch(url, { signal: AbortSignal.timeout(12000) });
    if (response.status === 401 || response.status === 403) {
      response = await fetch(url, { headers: { authorization: `Bearer ${await token()}` }, signal: AbortSignal.timeout(12000) });
    }
    const type = response.headers.get('content-type') || '';
    if (!response.ok || !type.startsWith('image/')) return Response.json({ error: 'Gambar QRIS belum tersedia.' }, { status: 502 });
    return new Response(response.body, { headers: { 'content-type': type, 'cache-control': 'no-store' } });
  }
};
const provider = automated ? goBizProvider : null;

async function authorize(request) {
  const jwt = request.headers.get('authorization')?.match(/^Bearer (.+)$/i)?.[1];
  if (!jwt) return false;
  const { data, error } = await supabase.auth.getUser(jwt);
  return !error && data.user?.id === adminUserId;
}

Deno.serve(makeHandler({ store, provider, authorize, siteOrigin, notificationSecret }));
