(() => {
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
  const asset = filename => `assets/${encodeURIComponent(filename)}`;
  const readStore = (key, fallback) => { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } };
  const writeStore = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch {} };
  let cart = [];
  let lastReceipt = readStore('loka-palace-last-receipt', null);
  let receiptView = false;
  let toastTimer;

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
    receiptView = false;
    cartDialog.classList.remove('is-receipt');
    cartTitle.textContent = 'Keranjang';
    if (!cart.length) {
      cartContent.innerHTML = `<div class="cart-empty">Keranjang masih kosong. Pilih minuman dari menu dulu.</div>${lastReceipt ? '<button type="button" class="cart-secondary" data-cart-action="last-receipt">Lihat receipt terakhir</button>' : ''}`;
      return;
    }
    cartContent.innerHTML = `<div class="cart-body">${cart.map(line => lineHTML(line, true)).join('')}</div><div class="cart-summary"><span>Total</span><strong>${money(total(cart))}</strong></div><button type="button" class="cart-primary" data-cart-action="checkout">Checkout & buat receipt</button><p class="receipt-note">Receipt ini dapat ditunjukkan ke kasir. Pembayaran dilakukan di tempat.</p>`;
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
    const message = `Halo Loka Palace, saya ingin memesan:\n${orderLines}\nTotal: ${money(total(receipt.lines))}\nNo. receipt: ${receipt.number}`;
    const whatsappUrl = `https://wa.me/6285311979470?text=${encodeURIComponent(message)}`;
    cartContent.innerHTML = `<div class="receipt-details"><span>${safe(receipt.number)}</span><span>${safe(receipt.time)}</span></div><div class="cart-body">${receipt.lines.map(line => lineHTML(line, false)).join('')}</div><div class="cart-summary"><span>Total</span><strong>${money(total(receipt.lines))}</strong></div><p class="receipt-note">Belum dibayar · Kirim pesanan via WhatsApp atau tunjukkan receipt ini ke kasir.</p><a class="cart-primary" href="${whatsappUrl}" target="_blank" rel="noopener noreferrer">Kirim pesanan via WhatsApp ↗</a><button type="button" class="cart-secondary" data-cart-action="print">Cetak receipt</button><button type="button" class="cart-secondary" data-cart-action="back">Kembali ke keranjang</button>`;
  }

  const openCart = () => { renderCart(); cartDialog.showModal(); };
  cartButton.addEventListener('click', openCart);
  cartDock.addEventListener('click', openCart);
  cartDialog.querySelector('.cart-close').addEventListener('click', () => cartDialog.close());
  cartDialog.addEventListener('click', event => { if (event.target === cartDialog) cartDialog.close(); });
  cartDialog.addEventListener('click', event => {
    const button = event.target.closest('[data-cart-action]');
    if (!button) return;
    const action = button.dataset.cartAction;
    if (action === 'checkout') {
      if (!cart.length) return;
      const now = new Date();
      lastReceipt = { number: `LP-${Date.now().toString().slice(-8)}`, time: new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium', timeStyle: 'short' }).format(now), lines: cart.map(line => ({ ...line })) };
      writeStore('loka-palace-last-receipt', lastReceipt);
      cart = [];
      saveCart();
      renderReceipt(lastReceipt);
      return;
    }
    if (action === 'last-receipt' && lastReceipt) { renderReceipt(lastReceipt); return; }
    if (action === 'back') { renderCart(); return; }
    if (action === 'print') { window.print(); return; }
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
