import { priceOrder } from '../_shared/catalog.js';
import { summarizeSales } from './sales.js';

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

export function makeHandler({ store, provider, authorize, siteOrigin, notificationSecret }) {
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
