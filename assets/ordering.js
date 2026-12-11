(async () => {
  const menuRoot = document.getElementById('menu');
  const cartButton = document.getElementById('cart-trigger');
  const cartCount = document.getElementById('cart-count');
  const cartDock = document.getElementById('cart-dock');
  const cartDockCount = document.getElementById('cart-dock-count');
  const cartDockTotal = document.getElementById('cart-dock-total');
  const cartDialog = document.getElementById('cart-dialog');
  const cartContent = document.getElementById('cart-content');
  const cartTitle = document.getElementById('cart-title');
  const toast = document.getElementById('cart-toast');
  const products = new Map();
  const selected = new Map();
  const quantities = new Map();
  const money = value => `Rp ${new Intl.NumberFormat('id-ID').format(value * 1000)}`;
  const asset = filename => /^https:\/\/[a-z0-9.-]+\.supabase\.co\/storage\/v1\/object\/public\/loka-products\/custom-[0-9a-f-]{36}\.(jpg|png|webp)$/i.test(filename)
    ? filename : `assets/${encodeURIComponent(filename)}`;
  const readStore = (key, fallback) => { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } };
  const writeStore = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch {} };
  const paymentApi = String(window.LOKA_PAYMENT_API_BASE || '').replace(/\/$/, '');
  const merchantQrImage = String(window.LOKA_MERCHANT_QR_IMAGE || '');
  let cart = [];
  let lastReceipt = readStore('loka-palace-last-receipt', null);
  let pendingOrder = readStore('loka-palace-pending-order', null);
  let customerDetails = readStore('loka-palace-customer-details', { customerName:'', tableNumber:'' });
  let receiptView = false;
  let toastTimer;
  let paymentTimer;
  let paymentBusy = false;

  function register(item, section) {
    const id = `${section}-${products.size}`;
    const [name, photo, cold, hot] = item;
    const latte = name === 'Café Latte';
    const variants = latte
      ? [{ label: 'Hot', price: hot, image: 'cafe late hot.png' }, { label: 'Cold', price: cold, image: photo }]
      : cold != null && hot != null
        ? [{ label: 'Cold', price: cold, image: photo }, { label: 'Hot', price: hot, image: photo }]
        : [{ label: cold != null ? 'Cold' : 'Hot', price: cold ?? hot, image: photo }];
    const product = { id, name, variants, latte };
    products.set(id, product);
    selected.set(id, 0);
    quantities.set(id, 1);
    return product;
  }

  function card(product) {
    const v = product.variants[0];
    const visual = product.latte
      ? `<button class="drink-stage latte-stage" type="button" data-action="swap" aria-label="Café Latte Hot. Klik cup untuk ganti ke Cold"><span class="drink-stage-label">HOT</span><span class="variant-stack">${product.variants.map((x, index) => `<span class="variant-frame" data-position="${index === 0 ? 'front' : 'back'}"><img class="drink-cup" loading="lazy" src="${asset(x.image)}" alt="${safe(product.name)} ${x.label}"></span>`).join('')}</span></button>`
      : `<div class="drink-stage${v.image ? '' : ' empty'}"><span class="drink-stage-label">${v.label.toUpperCase()}</span>${v.image ? `<img class="drink-cup" loading="lazy" src="${asset(v.image)}" alt="${safe(product.name)}">` : 'Foto segera hadir'}</div>`;
    const choices = product.variants.length > 1
      ? `<div class="variant-choices" aria-label="Pilih varian ${safe(product.name)}">${product.variants.map((x, index) => `<button type="button" class="variant-choice" data-action="variant" data-index="${index}" aria-pressed="${index === 0}">${x.label}</button>`).join('')}</div>`
      : `<div class="variant-choices"><span class="variant-choice is-static">${v.label}</span></div>`;
    return `<article class="drink-card" data-product="${product.id}" aria-label="${safe(product.name)}"><div>${visual}</div><div class="drink-meta"><h3 class="drink-name">${safe(product.name.replace('Café', 'Cafe'))}</h3><p class="drink-price" data-price>${money(v.price)}</p>${choices}<div class="drink-order"><div class="qty-stepper" aria-label="Jumlah ${safe(product.name)}"><button type="button" data-action="decrease" aria-label="Kurangi jumlah ${safe(product.name)}">−</button><output data-quantity>1</output><button type="button" data-action="increase" aria-label="Tambah jumlah ${safe(product.name)}">+</button></div><button type="button" class="add-cart" data-action="add">Tambah ke keranjang</button></div></div></article>`;
  }

  menuRoot.innerHTML = data.map(section => {
    const heading = `<div class="section-head"><h2>${section.title}</h2>${section.note ? `<p>${section.note}</p>` : ''}</div>`;
    const groups = section.groups
      ? section.groups.map(group => `<h3 class="subhead">${group.name}</h3><div class="grid">${group.items.map(item => card(register(item, section.id))).join('')}</div>`).join('')
      : `<div class="grid">${section.items.map(item => card(register(item, section.id))).join('')}</div>`;
    return `<section id="${section.id}" class="${section.id}">${heading}${groups}</section>`;
  }).join('');

  if (paymentApi) {
    try {
      const response = await fetch(`${paymentApi}/catalog`, { cache:'no-store', signal:AbortSignal.timeout(3500) });
      if (!response.ok) throw new Error('Katalog belum tersedia.');
      const { products: extras } = await response.json();
      for (const item of extras || []) {
        if (!/^custom-[0-9a-f-]{36}$/.test(item.id) || !Array.isArray(item.variants)) continue;
        const grid = menuRoot.querySelector(`#${item.section} .grid:last-of-type`);
        if (!grid) continue;
        const variants = item.variants.filter(v => ['Cold','Hot'].includes(v[0]) && Number.isSafeInteger(v[1]) && v[1] > 0 && v[1] % 1000 === 0)
          .map(([label, price]) => ({ label, price:price / 1000, image:item.imageUrl }));
        if (!variants.length) continue;
        const product = { id:item.id, name:item.name, variants, latte:false };
        products.set(product.id, product);
        selected.set(product.id, 0);
        quantities.set(product.id, 1);
        grid.insertAdjacentHTML('beforeend', card(product));
      }
    } catch (error) { console.warn('Produk tambahan belum dapat dimuat:', error); }
  }

  // Keep only product and variant IDs from saved browser state; prices always come from this menu.
  cart = readStore('loka-palace-cart', []).filter(line => {
    const product = products.get(line.productId);
    return product && product.variants[line.variantIndex] && Number.isInteger(line.qty) && line.qty > 0;
  }).map(line => ({ productId: line.productId, variantIndex: line.variantIndex, qty: Math.min(line.qty, 99) }));
  const saveCart = () => { writeStore('loka-palace-cart', cart); updateCartCount(); };
  const updateCartCount = () => {
    const count = cart.reduce((total, line) => total + line.qty, 0);
    cartCount.textContent = count;
    cartButton.setAttribute('aria-label', `Buka keranjang, ${count} minuman`);
    cartDockCount.textContent = count;
    cartDockTotal.textContent = money(total(cart));
    cartDock.setAttribute('aria-label', `Lihat keranjang, ${count} minuman, total ${money(total(cart))}`);
    cartDock.hidden = count === 0;
    document.body.classList.toggle('has-cart-dock', count > 0);
  };
  const notify = message => {
    clearTimeout(toastTimer);
    toast.textContent = message;
    toast.hidden = false;
    toastTimer = setTimeout(() => { toast.hidden = true; }, 2500);
  };
  updateCartCount();

  function setVariant(cardEl, product, index) {
    const next = (index + product.variants.length) % product.variants.length;
    selected.set(product.id, next);
    const variant = product.variants[next];
    cardEl.querySelector('[data-price]').textContent = money(variant.price);
    cardEl.querySelector('.drink-stage-label').textContent = variant.label.toUpperCase();
    cardEl.querySelectorAll('[data-action="variant"]').forEach(button => button.setAttribute('aria-pressed', String(Number(button.dataset.index) === next)));
    if (product.latte) {
      cardEl.querySelectorAll('.variant-frame').forEach((frame, index) => { frame.dataset.position = index === next ? 'front' : 'back'; });
      cardEl.querySelector('.latte-stage').setAttribute('aria-label', `Café Latte ${variant.label}. Klik cup untuk ganti ke ${product.variants[(next + 1) % product.variants.length].label}`);
    }
  }

  menuRoot.addEventListener('click', event => {
    const button = event.target.closest('button[data-action]');
    if (!button) return;
    const cardEl = button.closest('.drink-card');
    const product = products.get(cardEl?.dataset.product);
    if (!product) return;
    const action = button.dataset.action;
    if (action === 'variant') setVariant(cardEl, product, Number(button.dataset.index));
    if (action === 'swap') setVariant(cardEl, product, selected.get(product.id) + 1);
    if (action === 'increase' || action === 'decrease') {
      const qty = Math.min(99, Math.max(1, quantities.get(product.id) + (action === 'increase' ? 1 : -1)));
      quantities.set(product.id, qty);
      cardEl.querySelector('[data-quantity]').textContent = qty;
    }
    if (action === 'add') {
      const variantIndex = selected.get(product.id);
      const qty = quantities.get(product.id);
      const existing = cart.find(line => line.productId === product.id && line.variantIndex === variantIndex);
      if (existing) existing.qty = Math.min(99, existing.qty + qty);
      else cart.push({ productId: product.id, variantIndex, qty });
      saveCart();
      notify(`${qty} ${product.name} ${product.variants[variantIndex].label} masuk keranjang`);
    }
  });

  function lineHTML(line, editable) {
    const product = products.get(line.productId);
    if (!product) return '';
    const variant = product.variants[line.variantIndex];
    const image = variant.image ? `<img src="${asset(variant.image)}" alt="${safe(product.name)} ${variant.label}">` : '<span class="no-image">Foto belum ada</span>';
    const buttons = editable ? `<div class="cart-line-actions"><button type="button" data-cart-action="decrease" data-key="${line.productId}|${line.variantIndex}" aria-label="Kurangi ${safe(product.name)}">−</button><span>${line.qty}</span><button type="button" data-cart-action="increase" data-key="${line.productId}|${line.variantIndex}" aria-label="Tambah ${safe(product.name)}">+</button></div>` : '';
    return `<div class="cart-line">${image}<div><p class="cart-line-name">${safe(product.name.replace('Café', 'Cafe'))}</p><p class="cart-line-meta">${variant.label} · ${line.qty} × ${money(variant.price)}</p>${buttons}</div><p class="cart-line-total">${money(variant.price * line.qty)}</p></div>`;
  }

  function total(lines) {
    return lines.reduce((sum, line) => sum + products.get(line.productId).variants[line.variantIndex].price * line.qty, 0);
  }

  function renderCart() {
    clearInterval(paymentTimer);
    receiptView = false;
    cartDialog.classList.remove('is-receipt');
    cartTitle.textContent = 'Keranjang';
    if (!cart.length) {
      cartContent.innerHTML = `<div class="cart-empty">Keranjang masih kosong. Pilih minuman dari menu dulu.</div>${paymentApi && pendingOrder ? '<button type="button" class="cart-primary" data-cart-action="continue-payment">Lihat pesanan aktif</button>' : ''}${lastReceipt ? '<button type="button" class="cart-secondary" data-cart-action="last-receipt">Lihat receipt terakhir</button>' : ''}`;
      return;
    }
    const checkout = paymentApi
      ? `<button type="button" class="cart-primary" data-cart-action="${pendingOrder ? 'continue-payment' : 'checkout'}">${pendingOrder ? 'Lihat pesanan aktif' : 'Lanjut pembayaran'}</button><p class="receipt-note">QRIS dan pilihan tunai tampil pada langkah berikutnya.</p>`
      : '<button type="button" class="cart-primary" data-cart-action="checkout">Lanjut pembayaran</button><p class="receipt-note">Pesanan dapat ditunjukkan ke kasir untuk pembayaran.</p>';
    const details = pendingOrder ? '' : `<div class="cart-customer-fields"><label>Nama pemesan<input id="customer-name" type="text" autocomplete="name" maxlength="60" required placeholder="Nama kamu" value="${safe(customerDetails.customerName || '')}"></label><label>Nomor meja<input id="table-number" type="text" maxlength="12" required placeholder="Contoh: 01" value="${safe(customerDetails.tableNumber || '')}"></label></div>`;
    cartContent.innerHTML = `<div class="cart-body">${cart.map(line => lineHTML(line, true)).join('')}</div><div class="cart-summary"><span>Total</span><strong>${money(total(cart))}</strong></div>${details}${checkout}`;
  }

  function consumePaidLines(lines) {
    for (const paid of lines) {
      const line = cart.find(item => item.productId === paid.productId && item.variantIndex === paid.variantIndex);
      if (line) line.qty -= paid.qty;
    }
    cart = cart.filter(line => line.qty > 0);
    saveCart();
  }

  async function checkPayment() {
    if (!pendingOrder || paymentBusy) return;
    paymentBusy = true;
    try {
      const response = await fetch(`${paymentApi}/orders/${encodeURIComponent(pendingOrder.id)}`, { cache: 'no-store' });
      if (!response.ok) throw new Error('Status belum dapat dicek.');
      const result = await response.json();
      if (['paid_qris', 'paid_qris_manual', 'paid_cash', 'double_paid'].includes(result.status)) {
        clearInterval(paymentTimer);
        const paidOrder = pendingOrder;
        pendingOrder = null;
        writeStore('loka-palace-pending-order', null);
        consumePaidLines(paidOrder.lines);
        lastReceipt = { number: result.id, time: new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(result.paidAt || Date.now())), lines: paidOrder.lines, customerName:result.customerName || paidOrder.customerName, tableNumber:result.tableNumber || paidOrder.tableNumber, status: result.status };
        writeStore('loka-palace-last-receipt', lastReceipt);
        renderReceipt(lastReceipt);
      } else if (result.status === 'expired') {
        clearInterval(paymentTimer);
        pendingOrder = null;
        writeStore('loka-palace-pending-order', null);
        renderCart();
        notify('QRIS sudah tidak berlaku. Silakan coba lagi.');
      } else if (result.status !== pendingOrder.status || result.qrUrl !== pendingOrder.qrUrl) {
        pendingOrder = { ...pendingOrder, ...result };
        writeStore('loka-palace-pending-order', pendingOrder);
        if (receiptView) renderReceipt(lastReceipt);
      }
    } catch {
      const status = cartContent.querySelector('.payment-status');
      if (status) status.textContent = 'Koneksi terputus. Status pembayaran belum terkonfirmasi.';
    } finally { paymentBusy = false; }
  }

  function startPaymentPoll() {
    clearInterval(paymentTimer);
    checkPayment();
    paymentTimer = setInterval(() => { if (!document.hidden && cartDialog.open) checkPayment(); }, 5000);
  }

  async function beginPayment() {
    if (paymentBusy || !lastReceipt?.lines?.length) return;
    paymentBusy = true;
    let alreadyPaid = false;
    try {
      const lines = lastReceipt.lines.map(line => ({ ...line }));
      const response = await fetch(`${paymentApi}/orders`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ lines, checkoutToken:lastReceipt.checkoutToken, customerName:lastReceipt.customerName, tableNumber:lastReceipt.tableNumber }) });
      const order = await response.json();
      if (!response.ok || !['creating', 'pending_qris', 'awaiting_qris_manual', 'payment_error', 'paid_qris', 'paid_qris_manual', 'paid_cash', 'double_paid'].includes(order.status)) throw new Error(order.error || 'Pesanan belum dapat dibuat.');
      alreadyPaid = ['paid_qris', 'paid_qris_manual', 'paid_cash', 'double_paid'].includes(order.status);
      pendingOrder = { ...order, lines, customerName:order.customerName || lastReceipt.customerName, tableNumber:order.tableNumber || lastReceipt.tableNumber };
      writeStore('loka-palace-pending-order', pendingOrder);
      lastReceipt.number = order.id;
      writeStore('loka-palace-last-receipt', lastReceipt);
      renderReceipt(lastReceipt);
      startPaymentPoll();
    } catch (error) {
      notify(error.message || 'Pesanan belum dapat dibuat.');
      if (receiptView) renderReceipt(lastReceipt);
    } finally { paymentBusy = false; if (alreadyPaid) checkPayment(); }
  }

  async function chooseCash() {
    if (!pendingOrder || paymentBusy) return;
    paymentBusy = true;
    try {
      const response = await fetch(`${paymentApi}/orders/${encodeURIComponent(pendingOrder.id)}/cash`, { method: 'POST' });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Pilihan tunai belum tersimpan.');
      pendingOrder = { ...pendingOrder, ...result };
      writeStore('loka-palace-pending-order', pendingOrder);
      renderReceipt(lastReceipt);
    } catch (error) { notify(error.message || 'Pilihan tunai belum tersimpan.'); }
    finally { paymentBusy = false; }
  }

  function renderReceipt(receipt) {
    receiptView = true;
    cartDialog.classList.add('is-receipt');
    cartTitle.textContent = 'Receipt pesanan';
    const orderLines = receipt.lines.map(line => {
      const product = products.get(line.productId);
      const variant = product.variants[line.variantIndex];
      return `${line.qty}x ${product.name} ${variant.label} — ${money(variant.price * line.qty)}`;
    }).join('\n');
    const status = pendingOrder?.status || receipt.status;
    const paid = ['paid_qris', 'paid_qris_manual', 'paid_cash', 'double_paid'].includes(status);
    const customerName = receipt.customerName || pendingOrder?.customerName || '';
    const tableNumber = receipt.tableNumber || pendingOrder?.tableNumber || '';
    const message = `Halo Loka Palace, saya ingin memesan:\nNama: ${customerName}\nMeja: ${tableNumber}\n${orderLines}\nTotal: ${money(total(receipt.lines))}\nNo. receipt: ${receipt.number}${paid ? '\nStatus: lunas' : ''}`;
    const whatsappUrl = `https://wa.me/6285311979470?text=${encodeURIComponent(message)}`;
    const qrSource = pendingOrder?.status === 'awaiting_qris_manual' && merchantQrImage
      ? merchantQrImage
      : pendingOrder?.status === 'pending_qris' && pendingOrder.qrUrl ? `${paymentApi}${pendingOrder.qrUrl}` : '';
    const staticQr = qrSource === merchantQrImage;
    const qrImage = qrSource ? staticQr
      ? `<div class="payment-qr"><img src="${safe(qrSource)}" alt="QRIS GoPay Merchant Loka Palace" width="1129" height="1600"></div>`
      : `<div class="payment-qr"><img src="${safe(qrSource)}" alt="QRIS Loka Palace" width="256" height="256"></div>` : '';
    const qrisPanel = pendingOrder && ['pending_qris', 'awaiting_qris_manual'].includes(status)
      ? `<div class="payment-status" role="status">${status === 'pending_qris' ? 'Menunggu pembayaran QRIS…' : 'QRIS GoPay Merchant · menunggu konfirmasi kasir'}</div>${qrImage}<p class="receipt-note">${status === 'pending_qris' ? 'Scan QRIS ini. Status akan diperiksa otomatis.' : staticQr ? `Scan QRIS, lalu masukkan tepat ${money(total(receipt.lines))} di aplikasi pembayaran. Tunjukkan receipt ke kasir; status lunas setelah kasir mencocokkan transaksi di GoPay Merchant.` : pendingOrder.qrUrl ? 'Scan QRIS sesuai total pesanan. Kasir akan memverifikasi transaksi di GoPay Merchant.' : 'QRIS belum tersedia. Hubungi kasir.'}</p><button type="button" class="cart-secondary" data-cart-action="check-payment">Perbarui status</button>` : '';
    const cashButton = pendingOrder && ['pending_qris', 'awaiting_qris_manual', 'payment_error'].includes(status)
      ? '<button type="button" class="cart-secondary" data-cart-action="cash">Bayar tunai di kasir</button>' : '';
    const receiptStatus = paid ? (status === 'double_paid' ? 'Perlu bantuan kasir: kemungkinan pembayaran ganda.' : status === 'paid_cash' ? 'Lunas tunai · Tunjukkan receipt ini ke kasir.' : 'Lunas via QRIS · Tunjukkan receipt ini ke kasir.') : status === 'awaiting_cash' ? 'Menunggu pembayaran tunai di kasir.' : paymentApi ? pendingOrder ? 'Belum dibayar.' : 'Menyiapkan pesanan dan QRIS…' : 'Belum dibayar · Kirim pesanan via WhatsApp atau tunjukkan receipt ini ke kasir.';
    const whatsappButton = !paymentApi ? `<a class="cart-primary" href="${whatsappUrl}" target="_blank" rel="noopener noreferrer">Kirim pesanan via WhatsApp ↗</a>` : '';
    const retryButton = paymentApi && !pendingOrder && !paid ? '<button type="button" class="cart-primary" data-cart-action="retry-order">Coba sambungkan pesanan</button>' : '';
    cartContent.innerHTML = `<div class="receipt-details"><span>${safe(receipt.number)}</span><span>${safe(receipt.time)}</span></div><div class="receipt-customer"><span>Nama pemesan: <strong>${safe(customerName || '—')}</strong></span><span>Nomor meja: <strong>${safe(tableNumber || '—')}</strong></span></div><div class="cart-body">${receipt.lines.map(line => lineHTML(line, false)).join('')}</div><div class="cart-summary"><span>Total</span><strong>${money(total(receipt.lines))}</strong></div><p class="receipt-note">${receiptStatus}</p>${qrisPanel}${cashButton}${retryButton}${whatsappButton}<button type="button" class="cart-secondary" data-cart-action="back">Kembali ke keranjang</button>`;
  }

  const openCart = () => { if (paymentApi && pendingOrder && lastReceipt) { renderReceipt(lastReceipt); startPaymentPoll(); } else renderCart(); cartDialog.showModal(); };
  cartButton.addEventListener('click', openCart);
  cartDock.addEventListener('click', openCart);
  cartDialog.querySelector('.cart-close').addEventListener('click', () => cartDialog.close());
  cartDialog.addEventListener('close', () => clearInterval(paymentTimer));
  cartDialog.addEventListener('click', event => { if (event.target === cartDialog) cartDialog.close(); });
  cartContent.addEventListener('input', event => {
    if (event.target.id === 'customer-name') customerDetails.customerName = event.target.value;
    else if (event.target.id === 'table-number') customerDetails.tableNumber = event.target.value;
    else return;
    event.target.setCustomValidity('');
    writeStore('loka-palace-customer-details', customerDetails);
  });
  cartDialog.addEventListener('click', event => {
    const button = event.target.closest('[data-cart-action]');
    if (!button) return;
    const action = button.dataset.cartAction;
    if (action === 'continue-payment' && pendingOrder && lastReceipt) { renderReceipt(lastReceipt); startPaymentPoll(); return; }
    if (action === 'check-payment') { checkPayment(); return; }
    if (action === 'retry-order') { beginPayment(); return; }
    if (action === 'cash') { chooseCash(); return; }
    if (action === 'checkout') {
      if (!cart.length) return;
      const nameInput = cartContent.querySelector('#customer-name');
      const tableInput = cartContent.querySelector('#table-number');
      if (!nameInput || !tableInput) return;
      if (!nameInput.value.trim()) nameInput.setCustomValidity('Isi nama pemesan.');
      if (!tableInput.value.trim()) tableInput.setCustomValidity('Isi nomor meja.');
      if (!nameInput.reportValidity() || !tableInput.reportValidity()) return;
      customerDetails = { customerName:nameInput.value.trim(), tableNumber:tableInput.value.trim() };
      writeStore('loka-palace-customer-details', customerDetails);
      const now = new Date();
      lastReceipt = { number: `LP-${Date.now().toString().slice(-8)}`, checkoutToken:crypto.randomUUID(), time: new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium', timeStyle: 'short' }).format(now), lines: cart.map(line => ({ ...line })), ...customerDetails, status: 'unpaid' };
      writeStore('loka-palace-last-receipt', lastReceipt);
      if (!paymentApi) { cart = []; saveCart(); }
      renderReceipt(lastReceipt);
      if (paymentApi) beginPayment();
      return;
    }
    if (action === 'last-receipt' && lastReceipt) { renderReceipt(lastReceipt); return; }
    if (action === 'back') { renderCart(); return; }
    if (action === 'increase' || action === 'decrease') {
      const [productId, variantIndex] = button.dataset.key.split('|');
      const line = cart.find(item => item.productId === productId && item.variantIndex === Number(variantIndex));
      if (!line) return;
      line.qty += action === 'increase' ? 1 : -1;
      if (line.qty < 1) cart = cart.filter(item => item !== line);
      else line.qty = Math.min(line.qty, 99);
      saveCart();
      renderCart();
    }
  });
})();
