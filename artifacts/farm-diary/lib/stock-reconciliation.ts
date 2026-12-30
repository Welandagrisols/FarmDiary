export interface HarvestStockInput {
  section_id?: string | null;
  harvest_date?: string | null;
  total_kg: number | string | null;
}

export interface SaleStockInput {
  product_name?: string | null;
  block_id?: string | null;
  quantity_kg: number | string | null;
  total_kes?: number | string | null;
  status: string;
  created_at: string;
  unit?: string | null;
  sale_date?: string | null;
}

export interface LossStockInput {
  product_name: string;
  loss_date: string;
  quantity_kg: number | string | null;
}

export interface IssueStockInput {
  product_name: string;
  quantity_kg: number | string | null;
  status: string;
}

export interface CountStockInput {
  product_name: string;
  count_date: string;
  quantity_kg: number | string | null;
  status: string;
  created_at: string;
}

export interface StockReconciliationInput {
  productName: string;
  fallbackProductName: string;
  blockProductNames: Readonly<Record<string, string>>;
  harvest: readonly HarvestStockInput[];
  sales: readonly SaleStockInput[];
  losses: readonly LossStockInput[];
  issues: readonly IssueStockInput[];
  counts: readonly CountStockInput[];
  today: string;
}

export interface StockReconciliation {
  harvestedKg: number;
  todayHarvestedKg: number;
  soldKg: number;
  pendingPosKg: number;
  lostKg: number;
  todayLostKg: number;
  issuedKg: number;
  expectedStockKg: number;
  latestConfirmedCount: CountStockInput | null;
  stockVarianceKg: number | null;
  todaySoldKg: number;
  todaySalesKes: number;
  todaySalesCount: number;
  todayPendingPosKg: number;
}

const SOLD_STATUSES = new Set(["recorded", "void_requested"]);
const PENDING_STATUSES = new Set(["pending_check", "discount_pending"]);

export function uniqueProductNames(names: readonly (string | null | undefined)[], fallback = ""): string[] {
  const result: string[] = [];
  const seen = new Set<string>();
  for (const value of names) {
    const name = value?.trim();
    const key = normalizedName(name);
    if (!name || !key || seen.has(key)) continue;
    seen.add(key);
    result.push(name);
  }
  if (result.length === 0 && fallback.trim()) return [fallback.trim()];
  return result;
}

export function requiresBlockSelection(productNames: readonly string[]): boolean {
  return uniqueProductNames(productNames).length > 1;
}

export function resolveSaleProductName(
  blockId: string | null,
  blockProductNames: Readonly<Record<string, string>>,
  seasonProductNames: readonly string[],
  fallbackProductName: string,
): string {
  const blockProduct = blockId ? blockProductNames[blockId]?.trim() : "";
  if (blockProduct) return blockProduct;
  const uniqueSeasonProducts = uniqueProductNames(seasonProductNames);
  if (uniqueSeasonProducts.length === 1) return uniqueSeasonProducts[0];
  return fallbackProductName.trim() || "Farm produce";
}

function numberValue(value: number | string | null | undefined): number {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

function localDateKey(value: string | null | undefined): string {
  if (!value) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/** Only kg sales are weight; pieces and bunches must not reduce kg stock. */
function saleKg(sale: SaleStockInput): number {
  return sale.unit && sale.unit !== "kg" ? 0 : numberValue(sale.quantity_kg);
}

function normalizedName(value: string | null | undefined): string {
  // "Tomatoes" sold at the POS is the same produce as the "Tomato" harvest.
  return (value?.trim().toLocaleLowerCase() ?? "").replace(/oes$/, "o").replace(/([^s])s$/, "$1");
}

function matchesProduct(value: string | null | undefined, productName: string): boolean {
  return normalizedName(value) === normalizedName(productName);
}

function productForRecord(
  storedProductName: string | null | undefined,
  blockId: string | null | undefined,
  blockProductNames: Readonly<Record<string, string>>,
  fallbackProductName: string,
): string {
  const blockProduct = blockId ? blockProductNames[blockId] : null;
  return blockProduct?.trim() || storedProductName?.trim() || fallbackProductName;
}

export function calculateStockReconciliation(
  input: StockReconciliationInput,
): StockReconciliation {
  const {
    productName,
    fallbackProductName,
    blockProductNames,
    harvest,
    sales,
    losses,
    issues,
    counts,
    today,
  } = input;
  const productHarvest = harvest.filter((record) =>
    matchesProduct(
      productForRecord("", record.section_id, blockProductNames, fallbackProductName),
      productName,
    )
  );
  const productSales = sales.filter((sale) =>
    matchesProduct(
      productForRecord(sale.product_name, sale.block_id, blockProductNames, fallbackProductName),
      productName,
    )
  );
  const productLosses = losses.filter((loss) => matchesProduct(loss.product_name, productName));
  const productIssues = issues.filter((issue) => matchesProduct(issue.product_name, productName));
  const productCounts = counts.filter((count) => matchesProduct(count.product_name, productName));

  const harvestedKg = productHarvest.reduce((sum, record) => sum + numberValue(record.total_kg), 0);
  const soldKg = productSales
    .filter((sale) => SOLD_STATUSES.has(sale.status))
    .reduce((sum, sale) => sum + saleKg(sale), 0);
  const pendingPosKg = productSales
    .filter((sale) => PENDING_STATUSES.has(sale.status))
    .reduce((sum, sale) => sum + saleKg(sale), 0);
  const lostKg = productLosses.reduce((sum, loss) => sum + numberValue(loss.quantity_kg), 0);
  const issuedKg = productIssues
    .filter((issue) => issue.status === "confirmed")
    .reduce((sum, issue) => sum + numberValue(issue.quantity_kg), 0);
  const latestConfirmedCount = productCounts
    .filter((count) => count.status === "confirmed")
    .slice()
    .sort((a, b) =>
      b.count_date.localeCompare(a.count_date) || b.created_at.localeCompare(a.created_at)
    )[0] ?? null;
  const expectedStockKg = harvestedKg - soldKg - lostKg - issuedKg;
  const todaySales = productSales.filter((sale) => localDateKey(sale.sale_date || sale.created_at) === today);
  const todayClosedSales = todaySales.filter((sale) => SOLD_STATUSES.has(sale.status));
  const todayPendingSales = todaySales.filter((sale) => PENDING_STATUSES.has(sale.status));

  return {
    harvestedKg,
    todayHarvestedKg: productHarvest
      .filter((record) => localDateKey(record.harvest_date) === today)
      .reduce((sum, record) => sum + numberValue(record.total_kg), 0),
    soldKg,
    pendingPosKg,
    lostKg,
    todayLostKg: productLosses
      .filter((loss) => loss.loss_date === today)
      .reduce((sum, loss) => sum + numberValue(loss.quantity_kg), 0),
    issuedKg,
    expectedStockKg,
    latestConfirmedCount,
    stockVarianceKg: latestConfirmedCount
      ? expectedStockKg - numberValue(latestConfirmedCount.quantity_kg)
      : null,
    todaySoldKg: todayClosedSales.reduce((sum, sale) => sum + saleKg(sale), 0),
    todaySalesKes: todayClosedSales.reduce((sum, sale) => sum + numberValue(sale.total_kes), 0),
    todaySalesCount: todayClosedSales.length,
    todayPendingPosKg: todayPendingSales.reduce((sum, sale) => sum + saleKg(sale), 0),
  };
}
