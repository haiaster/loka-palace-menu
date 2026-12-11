// Prices are in whole rupiah. Keep this list in sync with the public menu.
// The server never accepts a price supplied by the browser.
export const catalog = Object.freeze({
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

export function priceOrder(lines, extraCatalog = {}) {
  if (!Array.isArray(lines) || lines.length < 1 || lines.length > 30) throw new Error('Keranjang tidak valid.');
  const priced = lines.map(line => {
    const product = catalog[line?.productId] || extraCatalog[line?.productId];
    const variant = product?.variants[line?.variantIndex];
    if (!variant || !Number.isInteger(line.qty) || line.qty < 1 || line.qty > 99) throw new Error('Isi keranjang tidak valid.');
    return { productId: line.productId, variantIndex: line.variantIndex, name: product.name, variant: variant[0], qty: line.qty, unitPrice: variant[1] };
  });
  const amount = priced.reduce((sum, line) => sum + line.unitPrice * line.qty, 0);
  if (amount > 10000000) throw new Error('Total pesanan terlalu besar.');
  return { lines: priced, amount };
}
