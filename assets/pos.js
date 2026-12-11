(() => {
  const $ = id => document.getElementById(id);
  const api = String(window.LOKA_PAYMENT_API_BASE || '').replace(/\/$/, '');
  const supa = String(window.LOKA_SUPABASE_URL || '').replace(/\/$/, '');
  const anon = String(window.LOKA_SUPABASE_ANON_KEY || '');
  const rupiah = value => new Intl.NumberFormat('id-ID', { style:'currency', currency:'IDR', maximumFractionDigits:0 }).format(value);
  const escape = value => String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
  const customerLine = order => {
    const name = String(order.customer_name ?? '').trim() || 'Nama pemesan belum tercatat';
    const table = String(order.table_number ?? '').trim();
    return `${name} • ${table ? `Meja ${table}` : 'Meja belum tercatat'}`;
  };
  const labels = { creating:'Menyiapkan', pending_qris:'Menunggu QRIS', awaiting_qris_manual:'QRIS manual', awaiting_cash:'Menunggu tunai', paid_qris:'Lunas QRIS', paid_qris_manual:'Lunas QRIS', paid_cash:'Lunas tunai', double_paid:'Periksa pembayaran ganda', payment_error:'QRIS gagal', expired:'Kedaluwarsa' };
  let session = null;
  try { session = JSON.parse(sessionStorage.getItem('loka-pos-session') || 'null'); } catch {}
  let orders = [];
  let archivedOrders = [];
  let timer;
  let lastSummaryAt = 0;
  let salesCharts = null;
  let chartPeriod = 'daily';
  let selectedChartKey = null;
  const jakartaDay = value => {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone:'Asia/Jakarta', year:'numeric', month:'2-digit', day:'2-digit' }).formatToParts(value).map(part => [part.type, part.value]));
    return `${parts.year}-${parts.month}-${parts.day}`;
  };
  const notice = message => { $('notice').textContent = message; };
  async function ensureToken() {
    if (!session?.refresh_token) throw new Error('Sesi kasir habis. Masuk lagi.');
    if (session.expires_at && session.expires_at * 1000 > Date.now() + 60000) return;
    const response = await fetch(`${supa}/auth/v1/token?grant_type=refresh_token`, { method:'POST', headers:{ apikey:anon, 'content-type':'application/json' }, body:JSON.stringify({ refresh_token:session.refresh_token }) });
    const result = await response.json();
    if (!response.ok || !result.access_token) throw new Error('Sesi kasir habis. Masuk lagi.');
    session = result;
    sessionStorage.setItem('loka-pos-session', JSON.stringify(session));
  }
  const authHeader = () => ({ authorization:`Bearer ${session.access_token}`, apikey:anon });
  async function call(path, options = {}) {
    await ensureToken();
    const response = await fetch(`${api}${path}`, { ...options, headers:{ ...authHeader(), ...(options.headers || {}) }, cache:'no-store' });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || `Gagal (${response.status})`);
    return result;
  }
  function showLoggedIn(yes) {
    $('login-panel').hidden = yes;
    $('orders-panel').hidden = !yes;
    $('logout').hidden = !yes;
    $('pos-menu-toggle').hidden = !yes;
    clearInterval(timer);
    if (yes) timer = setInterval(() => { if (!document.hidden) refresh(true); }, 10000);
  }
  async function login(event) {
    event.preventDefault();
    const button = $('login-form').querySelector('button');
    button.disabled = true;
    try {
      if (!api || !supa || !anon) throw new Error('Konfigurasi Supabase/POS belum diaktifkan.');
      const response = await fetch(`${supa}/auth/v1/token?grant_type=password`, { method:'POST', headers:{ apikey:anon, 'content-type':'application/json' }, body:JSON.stringify({ email:$('email').value, password:$('password').value }) });
      const result = await response.json();
      if (!response.ok || !result.access_token) throw new Error('Email atau kata sandi tidak cocok.');
      session = result;
      sessionStorage.setItem('loka-pos-session', JSON.stringify(session));
      $('password').value = '';
      showLoggedIn(true);
      await refresh();
      await refreshProducts();
    } catch (error) { notice(error.message); }
    finally { button.disabled = false; }
  }
  function renderOrders(target, list) {
    $(target).innerHTML = list.length ? list.map(order => {
      const paid = ['paid_qris','paid_qris_manual','paid_cash'].includes(order.status);
      const lines = Array.isArray(order.lines) ? order.lines : [];
      const actions = order.status === 'awaiting_cash' ? `<button data-action="confirm-cash" data-id="${escape(order.id)}">Konfirmasi tunai</button>` : order.status === 'awaiting_qris_manual' ? `<button data-action="confirm-qris" data-id="${escape(order.id)}">Konfirmasi QRIS</button>` : '';
      return `<article class="order-card"><header><div><strong>${escape(order.id.slice(0,11))}</strong><div class="order-id">${escape(customerLine(order))}</div></div><span class="status">${escape(labels[order.status] || order.status)}</span></header><time>${new Date(order.created_at).toLocaleString('id-ID')}</time><ul>${lines.map(line => `<li>${escape(line.qty)}× ${escape(line.name)} ${escape(line.variant)} · ${rupiah(line.unitPrice * line.qty)}</li>`).join('')}</ul><div class="total"><span>Total</span><strong>${rupiah(order.amount)}</strong></div><div class="actions">${actions}${order.status === 'pending_qris' ? `<button class="secondary" data-action="sync" data-id="${escape(order.id)}">Cek GoBiz</button>` : ''}${paid ? `<button class="secondary" data-action="print" data-id="${escape(order.id)}">Cetak tiket</button>` : ''}</div></article>`;
    }).join('') : '<p>Belum ada pesanan pada tanggal ini.</p>';
  }
  const render = () => renderOrders('order-list', orders);
  function renderSummary(summary) {
    $('sales-period').textContent = `${summary.today} · WIB`;
    $('sales-today').textContent = rupiah(summary.todayRevenue);
    $('sales-today-count').textContent = `${summary.todayOrders} pesanan lunas`;
    $('sales-month').textContent = rupiah(summary.monthRevenue);
    $('sales-month-count').textContent = `${summary.monthOrders} pesanan lunas`;
    $('sales-all').textContent = rupiah(summary.allTimeRevenue);
    $('sales-all-count').textContent = `${summary.allTimeOrders} pesanan lunas sepanjang waktu`;
    $('sales-top').innerHTML = summary.topProducts.length
      ? summary.topProducts.map(product => `<li><span>${escape(product.name)} <small>${product.qty} gelas</small></span><strong>${rupiah(product.revenue)}</strong></li>`).join('')
      : '<li>Belum ada penjualan bulan ini.</li>';
    $('sales-top-today').innerHTML = summary.topProductsToday?.length
      ? summary.topProductsToday.map(product => `<li><span>${escape(product.name)} <small>${product.qty} gelas</small></span><strong>${rupiah(product.revenue)}</strong></li>`).join('')
      : '<li>Belum ada penjualan hari ini.</li>';
    $('sales-warning').hidden = !summary.unresolvedDoublePayments;
    $('sales-warning').textContent = summary.unresolvedDoublePayments ? `${summary.unresolvedDoublePayments} pembayaran ganda perlu diperiksa; belum dimasukkan ke omzet.` : '';
    salesCharts = summary.charts;
    renderChart();
    lastSummaryAt = Date.now();
  }
  function chartLabel(key, period, full = false) {
    if (period === 'yearly') return key;
    const date = new Date(`${key}${period === 'monthly' ? '-01' : ''}T00:00:00+07:00`);
    return new Intl.DateTimeFormat('id-ID', {
      timeZone:'Asia/Jakarta',
      ...(period === 'daily' ? { day:'numeric', month:'short', ...(full ? { year:'numeric' } : {}) } : { month:'short', year:full ? 'numeric' : '2-digit' })
    }).format(date);
  }
  function renderChart() {
    const series = salesCharts?.[chartPeriod] || [];
    const max = Math.max(1, ...series.map(bucket => bucket.revenue));
    if (!series.some(bucket => bucket.key === selectedChartKey)) selectedChartKey = series.at(-1)?.key || null;
    document.querySelectorAll('.chart-periods button').forEach(button => {
      button.setAttribute('aria-selected', String(button.dataset.period === chartPeriod));
    });
    $('sales-chart-bars').dataset.period = chartPeriod;
    $('sales-chart-bars').setAttribute('aria-label', `Omzet ${ { daily:'harian', monthly:'bulanan', yearly:'tahunan' }[chartPeriod] }`);
    const points = series.map((bucket, index) => ({
      ...bucket, x: 5 + index * 90 / Math.max(1, series.length - 1),
      y: 83 - bucket.revenue / max * 68
    }));
    $('sales-chart-bars').innerHTML = `<svg class="chart-line" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path class="chart-grid" d="M5 83H95 M5 49H95 M5 15H95"/><polyline points="${points.map(p => `${p.x},${p.y}`).join(' ')}"/></svg>${points.map(bucket => `<button type="button" class="chart-point" style="--x:${bucket.x}%;--point-top:${(bucket.y * 1.85).toFixed(1)}px" data-key="${escape(bucket.key)}" aria-label="${escape(chartLabel(bucket.key, chartPeriod, true))}: ${escape(rupiah(bucket.revenue))}, ${bucket.orders} pesanan lunas" aria-pressed="${bucket.key === selectedChartKey}" title="${escape(rupiah(bucket.revenue))}"></button>`).join('')}<div class="chart-axis" aria-hidden="true">${points.map(bucket => `<span>${escape(chartLabel(bucket.key, chartPeriod))}</span>`).join('')}</div>`;
    const selected = series.find(bucket => bucket.key === selectedChartKey);
    $('sales-chart-detail').innerHTML = selected
      ? `${escape(chartLabel(selected.key, chartPeriod, true))}: <strong>${rupiah(selected.revenue)}</strong> · ${selected.orders} pesanan lunas`
      : 'Belum ada data penjualan.';
  }
  async function refresh(quiet = false) {
    if (!session) return;
    try {
      const today = jakartaDay(new Date());
      orders = (await call(`/pos/orders?from=${today}&to=${today}`)).orders;
      render();
      if (!quiet || Date.now() - lastSummaryAt > 60000) renderSummary(await call('/pos/summary'));
      if (!quiet) notice(`Diperbarui ${new Date().toLocaleTimeString('id-ID')}`);
    }
    catch (error) { if (error.message.includes('ditolak') || error.message.includes('Sesi kasir habis')) logout(); else if (!quiet) notice(error.message); }
  }
  async function refreshProducts() {
    try {
      const result = await call('/pos/products');
      $('product-list').innerHTML = result.products?.length ? result.products.map(item =>
        `<article><img src="${escape(item.imageUrl)}" alt="" loading="lazy"><div><strong>${escape(item.name)}</strong><small>${escape(item.section)} · ${item.variants.map(([label, price]) => `${escape(label)} ${rupiah(price)}`).join(' · ')}</small></div></article>`).join('')
        : '<p>Belum ada barang tambahan.</p>';
    } catch (error) { $('product-status').textContent = error.message; }
  }
  async function act(event) {
    const button = event.target.closest('button[data-action]');
    if (!button) return;
    const order = [...orders, ...archivedOrders].find(item => item.id === button.dataset.id);
    if (!order) return;
    if (button.dataset.action === 'print') { printOrder(order); return; }
    const action = button.dataset.action;
    if (action === 'confirm-cash' && !window.confirm(`Uang tunai ${rupiah(order.amount)} sudah diterima untuk ${order.id}?`)) return;
    if (action === 'confirm-qris' && !window.confirm(`Sudah cocokkan transaksi QRIS ${rupiah(order.amount)} dan waktu pembayaran untuk ${order.id} di aplikasi GoPay Merchant?`)) return;
    button.disabled = true;
    try {
      await call(`/pos/orders/${encodeURIComponent(order.id)}/${action}`, { method:'POST' });
      await refresh();
      if (button.closest('#receipt-list')) $('receipt-range-form').requestSubmit();
    }
    catch (error) { notice(error.message); button.disabled = false; }
  }
  async function upload(event) {
    const input = event.target.closest('input[type="file"][data-id]');
    if (!input?.files?.[0]) return;
    const file = input.files[0];
    if (file.size > 1000000) { notice('Gambar QRIS maksimal 1 MB.'); return; }
    const form = new FormData();
    form.set('qr', file);
    input.disabled = true;
    try { await call(`/pos/orders/${encodeURIComponent(input.dataset.id)}/qr`, { method:'POST', body:form }); await refresh(); notice('QRIS tampil pada receipt pelanggan.'); }
    catch (error) { notice(error.message); input.disabled = false; }
  }
  function printOrder(order) {
    const lines = order.lines.map(line => `<div class="line"><span>${escape(line.qty)}× ${escape(line.name)} ${escape(line.variant)}</span><span>${rupiah(line.unitPrice * line.qty)}</span></div>`).join('');
    $('print-area').innerHTML = `<h1>LOKA PALACE</h1><p class="center">Tiket pesanan</p><hr><p><strong>${escape(order.id.slice(0,11))}</strong><br>${escape(customerLine(order))}<br>${new Date(order.created_at).toLocaleString('id-ID')}<br>${escape(labels[order.status])}</p>${lines}<div class="line"><strong>Total</strong><strong>${rupiah(order.amount)}</strong></div><p class="center">Terima kasih ♡</p>`;
    window.print();
  }
  function logout() { session = null; sessionStorage.removeItem('loka-pos-session'); showLoggedIn(false); orders = []; archivedOrders = []; $('order-list').replaceChildren(); $('receipt-list').replaceChildren(); $('product-list').replaceChildren(); notice('Sesi kasir ditutup.'); }
  $('login-form').addEventListener('submit', login);
  $('logout').addEventListener('click', logout);
  $('refresh').addEventListener('click', () => refresh());
  $('pos-menu-toggle').addEventListener('click', () => {
    const opening = $('pos-nav').hidden;
    $('pos-nav').hidden = !opening;
    $('pos-menu-toggle').setAttribute('aria-expanded', String(opening));
  });
  $('pos-nav').addEventListener('click', event => {
    if (!event.target.closest('a')) return;
    $('pos-nav').hidden = true;
    $('pos-menu-toggle').setAttribute('aria-expanded', 'false');
  });
  $('receipt-range-form').addEventListener('submit', async event => {
    event.preventDefault();
    const from = $('receipt-from').value, to = $('receipt-to').value;
    if (!from || !to || from > to) { $('receipt-range-status').textContent = 'Rentang tanggal tidak valid.'; return; }
    $('receipt-range-status').textContent = 'Memuat struk…';
    try {
      archivedOrders = (await call(`/pos/orders?from=${from}&to=${to}`)).orders;
      renderOrders('receipt-list', archivedOrders);
      $('receipt-range-status').textContent = `${archivedOrders.length} struk · ${from} sampai ${to} (WIB)${archivedOrders.length === 500 ? ' · hanya 500 terbaru' : ''}`;
    } catch (error) { $('receipt-range-status').textContent = error.message; }
  });
  $('sales-range-form').addEventListener('submit', async event => {
    event.preventDefault();
    const from = $('sales-from').value, to = $('sales-to').value;
    if (!from || !to || from > to) { $('sales-range-result').textContent = 'Rentang tanggal tidak valid.'; return; }
    $('sales-range-result').textContent = 'Menghitung omzet…';
    try {
      const report = await call(`/pos/report?from=${from}&to=${to}`);
      $('sales-range-result').innerHTML = `${escape(from)}–${escape(to)} · <strong>${rupiah(report.revenue)}</strong> dari ${report.orders} pesanan lunas`;
      $('sales-range-top').innerHTML = report.topProducts.map(product => `<li><span>${escape(product.name)} <small>${product.qty} gelas</small></span><strong>${rupiah(product.revenue)}</strong></li>`).join('');
    } catch (error) { $('sales-range-result').textContent = error.message; }
  });
  document.querySelector('.chart-periods').addEventListener('click', event => {
    const button = event.target.closest('button[data-period]');
    if (!button) return;
    chartPeriod = button.dataset.period;
    selectedChartKey = null;
    renderChart();
  });
  $('sales-chart-bars').addEventListener('click', event => {
    const button = event.target.closest('button[data-key]');
    if (!button) return;
    selectedChartKey = button.dataset.key;
    renderChart();
  });
  $('order-list').addEventListener('click', act);
  $('receipt-list').addEventListener('click', act);
  $('order-list').addEventListener('change', upload);
  $('receipt-list').addEventListener('change', upload);
  $('product-form').addEventListener('submit', async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const file = data.get('image');
    if (!data.get('cold') && !data.get('hot')) { $('product-status').textContent = 'Isi harga Cold atau Hot.'; return; }
    if (!(file instanceof File) || file.size > 2000000) { $('product-status').textContent = 'Foto maksimal 2 MB.'; return; }
    const button = form.querySelector('button[type="submit"]');
    button.disabled = true;
    $('product-status').textContent = 'Menyimpan barang…';
    try {
      const item = await call('/pos/products', { method:'POST', body:data });
      form.reset();
      $('product-status').textContent = `${item.name} tersimpan. Muat ulang halaman pelanggan untuk melihatnya.`;
      await refreshProducts();
    } catch (error) { $('product-status').textContent = error.message; }
    finally { button.disabled = false; }
  });
  const today = jakartaDay(new Date());
  const yesterday = new Date(Date.now() - 86400000);
  $('sales-from').value = $('sales-to').value = today;
  $('receipt-from').value = $('receipt-to').value = jakartaDay(yesterday);
  if (session && api && supa && anon) { showLoggedIn(true); refresh(); refreshProducts(); }
  if (!api || !supa || !anon) notice('POS belum dikonfigurasi. Isi URL Supabase, kunci publik, dan alamat fungsi pembayaran setelah proyek dibuat.');
})();
