import type { SaleRecord, SaleUnit } from "./sales-storage";

/** The crops on the headings of the vegetable counter book. */
export const VEGETABLES: {
  name: string; units: SaleUnit[]; matches: string[]; price?: number; hasType?: boolean;
}[] = [
  { name: "Tomatoes", units: ["kg"], matches: ["tomat"], price: 60 },
  { name: "Cabbages", units: ["pieces"], matches: ["cabbage"], price: 80 },
  { name: "Sukuma Wiki", units: ["kg"], matches: ["sukuma", "kale"], hasType: true },
  { name: "Spinach", units: ["kg", "bunches"], matches: ["spinach"] },
  { name: "Terere", units: ["kg", "bunches"], matches: ["terere", "amaranth"] },
];

export function blockForVegetable(matches: string[], blocks: { id: string; crop: string }[]): string | null {
  return blocks.find((block) => matches.some((word) => block.crop.toLowerCase().includes(word)))?.id ?? null;
}

/** The price used last time for this crop, unit and type; otherwise the price from the book. */
export function lastPrice(
  sales: SaleRecord[], name: string, unit: SaleUnit, variety: string | null, fallback?: number,
): number | null {
  const last = sales
    .filter((sale) => sale.product_name === name && (sale.unit || "kg") === unit
      && (sale.variety ?? null) === variety && sale.status !== "voided" && !(Number(sale.discount_kes) > 0))
    .sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
  return last ? Number(last.unit_price_kes) : fallback ?? null;
}

export function todayTotals(sales: SaleRecord[], today: string) {
  const totals = { cash: 0, mpesa: 0, debt: 0, bank: 0 };
  for (const sale of sales) {
    const date = sale.sale_date || sale.created_at.slice(0, 10);
    if (date !== today || (sale.status !== "recorded" && sale.status !== "void_requested")) continue;
    totals[sale.payment_method] += Number(sale.total_kes) || 0;
  }
  return totals;
}
