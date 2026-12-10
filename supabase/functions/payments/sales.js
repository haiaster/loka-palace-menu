const paidStatuses = new Set(['paid_qris', 'paid_qris_manual', 'paid_cash']);
const dateFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit'
});

const jakartaDay = value => {
  const parts = Object.fromEntries(dateFormatter.formatToParts(new Date(value)).map(part => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
};

export function summarizeSales(rows, now = new Date()) {
  const today = jakartaDay(now);
  const month = today.slice(0, 7);
  const result = {
    today, month, todayRevenue: 0, todayOrders: 0,
    monthRevenue: 0, monthOrders: 0, allTimeRevenue: 0, allTimeOrders: 0,
    topProducts: [], unresolvedDoublePayments: 0
  };
  const products = new Map();
  for (const row of rows) {
    if (row.status === 'double_paid') { result.unresolvedDoublePayments++; continue; }
    if (!paidStatuses.has(row.status) || !row.paid_at || !Number.isSafeInteger(row.amount)) continue;
    const day = jakartaDay(row.paid_at);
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
  return result;
}
