import assert from "node:assert/strict";
import test from "node:test";
import { blockForVegetable, lastPrice, todayTotals, VEGETABLES } from "../lib/vegetables.ts";

const sale = { product_name: "Tomatoes", unit: "kg", variety: null, status: "recorded", discount_kes: 0,
  unit_price_kes: 70, total_kes: 280, payment_method: "mpesa", sale_date: "2026-12-29", created_at: "2026-12-29T08:00:00Z" };

test("book crops, prices and totals", () => {
  assert.equal(VEGETABLES.length, 5);
  assert.equal(lastPrice([], "Tomatoes", "kg", null, 60), 60);
  assert.equal(lastPrice([sale], "Tomatoes", "kg", null, 60), 70);
  assert.equal(blockForVegetable(["sukuma", "kale"], [{ id: "b", crop: "Kale" }]), "b");
  assert.equal(todayTotals([sale, { ...sale, status: "voided" }], "2026-12-29").mpesa, 280);
});

test("Sunmi text receipt shows a debt as unpaid", async () => {
  const { buildSaleReceiptText } = await import("../lib/sale-receipt.ts");
  const text = buildSaleReceiptText({ ...sale, receipt_number: "FD-1", quantity_kg: 4, buyer_name: "Buyer",
    payment_method: "debt", payment_status: "unpaid", staff_name: "Jane" }, "Farm");
  assert.ok(text.includes("TOTAL DUE") && text.includes("Served by: Jane"));
});
