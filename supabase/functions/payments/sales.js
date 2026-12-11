const paidStatuses = new Set(['paid_qris', 'paid_qris_manual', 'paid_cash']);
const dateFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit'
});

export const jakartaDay = value => {
  const parts = Object.fromEntries(dateFormatter.formatToParts(new Date(value)).map(part => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
};

export function summarizeSales(rows, now = new Date()) {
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
    topProducts: [], topProductsToday: [], unresolvedDoublePayments: 0,
    charts: { daily: [], monthly: [], yearly: [] }
  };
  const products = new Map();
  const productsToday = new Map();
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
    if (day === today) {
      result.todayRevenue += row.amount; result.todayOrders++;
      for (const line of Array.isArray(row.lines) ? row.lines : []) addProduct(productsToday, line);
    }
    if (day.slice(0, 7) !== month) continue;
    result.monthRevenue += row.amount;
    result.monthOrders++;
    for (const line of Array.isArray(row.lines) ? row.lines : []) addProduct(products, line);
  }
  result.topProducts = topFive(products);
  result.topProductsToday = topFive(productsToday);
  const series = keys => keys.map(key => ({ key, revenue: bucketTotals.get(key)?.revenue || 0, orders: bucketTotals.get(key)?.orders || 0 }));
  result.charts = { daily: series(dailyKeys), monthly: series(monthlyKeys), yearly: series(yearlyKeys) };
  return result;
}

function addProduct(products, line) {
  const key = String(line.productId || line.name || '');
  const qty = Number(line.qty);
  if (!key || !Number.isSafeInteger(qty) || qty < 1) return;
  const product = products.get(key) || { name: String(line.name || key), qty: 0, revenue: 0 };
  product.qty += qty;
  product.revenue += Number(line.unitPrice || 0) * qty;
  products.set(key, product);
}

const topFive = products => [...products.values()]
  .sort((a, b) => b.qty - a.qty || b.revenue - a.revenue || a.name.localeCompare(b.name)).slice(0, 5);

export function summarizeSalesRange(rows, from, to) {
  const products = new Map();
  const result = { from, to, revenue: 0, orders: 0, topProducts: [], daily: [] };
  const days = new Map();
  for (const row of rows) {
    if (!paidStatuses.has(row.status) || !row.paid_at || !Number.isSafeInteger(row.amount)) continue;
    const day = jakartaDay(row.paid_at);
    if (day < from || day > to) continue;
    result.revenue += row.amount;
    result.orders++;
    const bucket = days.get(day) || { key: day, revenue: 0, orders: 0 };
    bucket.revenue += row.amount;
    bucket.orders++;
    days.set(day, bucket);
    for (const line of Array.isArray(row.lines) ? row.lines : []) addProduct(products, line);
  }
  result.topProducts = topFive(products);
  result.daily = [...days.values()].sort((a, b) => a.key.localeCompare(b.key));
  return result;
}
