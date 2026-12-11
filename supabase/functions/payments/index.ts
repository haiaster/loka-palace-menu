import { createClient } from 'npm:@supabase/supabase-js@2.95.0';
import { makeHandler } from './handler.js';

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
const productsTable = () => supabase.from('loka_products');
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
  async listByDateRange(start, end, limit) {
    return checked(await table().select('*').gte('created_at', start).lt('created_at', end)
      .order('created_at', { ascending: false }).limit(limit));
  },
  async listSalesPage(offset, limit) {
    return checked(await table().select('status,amount,lines,paid_at')
      .in('status', ['paid_qris', 'paid_qris_manual', 'paid_cash', 'double_paid'])
      .order('paid_at', { ascending: false }).range(offset, offset + limit - 1));
  },
  async listProducts() { return checked(await productsTable().select('*').eq('active', true).order('created_at', { ascending:false })); },
  async createProduct(product) { return checked(await productsTable().insert(product).select().single()); },
  async uploadProductImage(path, file) {
    const { error } = await supabase.storage.from('loka-products').upload(path, file, { contentType:file.type, upsert:false });
    if (error) throw error;
    return supabase.storage.from('loka-products').getPublicUrl(path).data.publicUrl;
  },
  productImageUrl(path) { return supabase.storage.from('loka-products').getPublicUrl(path).data.publicUrl; },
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
