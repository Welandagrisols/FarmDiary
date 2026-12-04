import assert from "node:assert/strict";
import test from "node:test";
import {
  calculateStockReconciliation,
  requiresBlockSelection,
  resolveSaleProductName,
  uniqueProductNames,
} from "../lib/stock-reconciliation.ts";

test("mixed crop sales must select a block and use that block's crop", () => {
  const products = uniqueProductNames(["Potato", "Tomato", " tomato ", ""]);

  assert.deepEqual(products, ["Potato", "Tomato"]);
  assert.equal(requiresBlockSelection(products), true);
  assert.equal(resolveSaleProductName("tomato-block", {
    "potato-block": "Potato",
    "tomato-block": "Tomato",
  }, products, "Potato"), "Tomato");
  assert.equal(resolveSaleProductName(null, {}, products, "Potato"), "Potato");
  assert.equal(requiresBlockSelection(["Potato", " potato "]), false);
  assert.equal(resolveSaleProductName(null, {}, ["Tomato"], "Potato"), "Tomato");
});

test("stock reconciliation counts only the selected crop and corrects block-tagged sales", () => {
  const result = calculateStockReconciliation({
    productName: "Tomato",
    fallbackProductName: "Potato",
    blockProductNames: {
      "potato-block": "Potato",
      "tomato-block": "Tomato",
    },
    harvest: [
      { section_id: "potato-block", harvest_date: "2026-12-04", total_kg: 80 },
      { section_id: "tomato-block", harvest_date: "2026-12-04", total_kg: 45 },
      { section_id: "removed-block", harvest_date: "2026-12-04", total_kg: 7 },
    ],
    sales: [
      {
        product_name: "Potato",
        block_id: "tomato-block",
        quantity_kg: 15,
        total_kes: 750,
        status: "recorded",
        created_at: "2026-12-04T08:00:00",
      },
      {
        product_name: "Potato",
        block_id: "potato-block",
        quantity_kg: 20,
        total_kes: 800,
        status: "recorded",
        created_at: "2026-12-04T08:00:00",
      },
      {
        product_name: "Tomato",
        block_id: "tomato-block",
        quantity_kg: 5,
        total_kes: 250,
        status: "pending_check",
        created_at: "2026-12-04T09:00:00",
      },
      {
        product_name: "Tomato",
        block_id: "tomato-block",
        quantity_kg: 50,
        total_kes: 2500,
        status: "voided",
        created_at: "2026-12-04T10:00:00",
      },
    ],
    losses: [
      { product_name: "Tomato", loss_date: "2026-12-04", quantity_kg: 2 },
      { product_name: "Potato", loss_date: "2026-12-04", quantity_kg: 9 },
    ],
    issues: [
      { product_name: "Tomato", quantity_kg: 3, status: "confirmed" },
      { product_name: "Tomato", quantity_kg: 4, status: "pending_approval" },
    ],
    counts: [
      {
        product_name: "Tomato",
        count_date: "2026-12-04",
        quantity_kg: 20,
        status: "confirmed",
        created_at: "2026-12-04T08:00:00",
      },
      {
        product_name: "Tomato",
        count_date: "2026-12-04",
        quantity_kg: 12,
        status: "confirmed",
        created_at: "2026-12-04T09:00:00",
      },
      {
        product_name: "Potato",
        count_date: "2026-12-04",
        quantity_kg: 70,
        status: "confirmed",
        created_at: "2026-12-04T10:00:00",
      },
    ],
    today: "2026-12-04",
  });

  assert.deepEqual(
    [
      result.harvestedKg,
      result.todayHarvestedKg,
      result.soldKg,
      result.pendingPosKg,
      result.lostKg,
      result.todayLostKg,
      result.issuedKg,
      result.expectedStockKg,
      result.latestConfirmedCount?.quantity_kg,
      result.stockVarianceKg,
      result.todaySoldKg,
      result.todaySalesKes,
      result.todaySalesCount,
      result.todayPendingPosKg,
    ],
    [45, 45, 15, 5, 2, 2, 3, 25, 12, 13, 15, 750, 1, 5],
  );
});
