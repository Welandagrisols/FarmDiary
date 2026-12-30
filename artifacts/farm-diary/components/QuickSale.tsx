import React, { useEffect, useState } from "react";
import { Alert, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import COLORS, { CARD_SHADOW } from "@/constants/colors";
import { SyncBadge } from "@/components/SyncBadge";
import { formatKES } from "@/lib/storage";
import { parseDecimalInput } from "@/lib/numeric-input";
import {
  createSale, FarmRole, markSalePaid, SaleRecord, SaleUnit, voidSale,
} from "@/lib/sales-storage";
import { blockForVegetable, lastPrice, todayTotals, VEGETABLES } from "@/lib/vegetables";
import { StaffLock, StaffManager } from "@/components/StaffPins";
import { loadStaff, PosStaff } from "@/lib/pos-staff";

const PAYMENTS = [
  { value: "cash", label: "Cash" },
  { value: "mpesa", label: "M-Pesa" },
  { value: "debt", label: "Debt" },
] as const;
const REASONS = ["Wrong quantity", "Wrong amount", "Entered twice", "Other mistake"];

const dayKey = (date = new Date()) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;

type Props = {
  farmId: string;
  seasonId: string;
  seasonClosed: boolean;
  blocks: { id: string; crop: string }[];
  sales: SaleRecord[];
  role: FarmRole;
  userId: string;
  onChanged: () => Promise<void> | void;
  onPrint: (sale: SaleRecord) => void;
  staff: PosStaff | null;
  onStaffChange: (staff: PosStaff | null) => void;
};

export function QuickSale({ farmId, seasonId, seasonClosed, blocks, sales, role, userId, onChanged, onPrint, staff, onStaffChange }: Props) {
  const [cropName, setCropName] = useState("");
  const [unit, setUnit] = useState<SaleUnit>("kg");
  const [variety, setVariety] = useState<"A" | "B" | null>(null);
  const [quantity, setQuantity] = useState("");
  const [typedAmount, setTypedAmount] = useState<string | null>(null);
  const [payment, setPayment] = useState<"cash" | "mpesa" | "debt" | null>(null);
  const [buyer, setBuyer] = useState("");
  const [fixing, setFixing] = useState<SaleRecord | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [showAll, setShowAll] = useState(false);

  const [team, setTeam] = useState<PosStaff[] | null>(null);
  const [teamVersion, setTeamVersion] = useState(0);
  useEffect(() => {
    let current = true;
    void loadStaff(farmId).then((rows) => { if (current) setTeam(rows); });
    return () => { current = false; };
  }, [farmId, teamVersion]);
  // Lock after two minutes without use, so the next person enters their own PIN.
  useEffect(() => {
    if (!staff) return;
    const timer = setTimeout(() => onStaffChange(null), 120_000);
    return () => clearTimeout(timer);
  }, [staff, cropName, quantity, typedAmount, payment, buyer, sales.length, onStaffChange]);
  const locked = Boolean(team?.length) && !staff;

  const crop = VEGETABLES.find((item) => item.name === cropName);
  const qty = parseDecimalInput(quantity);
  const price = crop ? lastPrice(sales, crop.name, unit, variety, crop.price) : null;
  const amountText = typedAmount ?? (qty && price ? String(Math.round(qty * price)) : "");

  const today = dayKey();
  const totals = todayTotals(sales, today);
  const todays = sales
    .filter((sale) => (sale.sale_date || dayKey(new Date(sale.created_at))) === today && sale.status !== "voided")
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
  const owed = sales.filter((sale) => sale.payment_status === "unpaid" && sale.status !== "voided");
  const debtors = Array.from(new Set(sales.filter((sale) => sale.payment_method === "debt").map((sale) => sale.buyer_name))).slice(0, 6);
  const isManager = ["admin", "owner", "manager"].includes(role);
  const mayDelete = (sale: SaleRecord) => sale.localSyncState !== "queued"
    && (isManager || (sale.seller_id === userId && dayKey(new Date(sale.created_at)) === today));

  const reset = () => {
    setCropName(""); setVariety(null); setQuantity(""); setTypedAmount(null);
    setPayment(null); setBuyer(""); setFixing(null);
  };

  const pickCrop = (name: string) => {
    const next = VEGETABLES.find((item) => item.name === name)!;
    setCropName(name); setUnit(next.units[0]); setVariety(null); setTypedAmount(null);
  };

  const startFix = (sale: SaleRecord) => {
    const known = VEGETABLES.find((item) => item.name === sale.product_name);
    if (!known) return;
    setFixing(sale); setCropName(known.name); setUnit(sale.unit || "kg"); setVariety(sale.variety ?? null);
    setQuantity(String(sale.quantity_kg)); setTypedAmount(String(sale.total_kes));
    setPayment(sale.payment_method === "bank" ? null : sale.payment_method);
    setBuyer(sale.payment_method === "debt" ? sale.buyer_name : "");
  };

  const run = async (action: () => Promise<void>, failTitle: string) => {
    setBusy(true);
    try {
      await action();
    } catch (error: any) {
      Alert.alert(failTitle, error?.message || "Check the internet and try again.");
    } finally {
      setBusy(false);
    }
  };

  const save = () => {
    const amount = parseDecimalInput(amountText);
    if (!crop) return Alert.alert("Choose a crop");
    if (crop.hasType && !variety) return Alert.alert("Choose Type A or Type B");
    if (qty === null || qty <= 0) return Alert.alert("Enter the quantity");
    if (amount === null || amount <= 0) return Alert.alert("Enter the amount in KES");
    if (!payment) return Alert.alert("Tap Cash, M-Pesa or Debt");
    if (payment === "debt" && !buyer.trim()) return Alert.alert("Who owes the money?", "Enter the buyer’s name.");
    if (seasonClosed) return Alert.alert("Crop cycle closed", "Start or select an active season.");

    const write = () => run(async () => {
      // A correction deletes the old entry first, so a sale is never counted twice.
      if (fixing) {
        await voidSale(fixing.id, `Corrected and entered again${staff ? ` (${staff.name})` : ""}`);
        setFixing(null); // Already deleted: a retry must only save the new entry.
      }
      const { sale, queued } = await createSale({
        farmId, seasonId,
        blockId: blockForVegetable(crop.matches, blocks),
        productName: crop.name,
        buyerName: payment === "debt" ? buyer : "Walk-in buyer",
        quantityKg: qty, unit, variety,
        unitPriceKes: amount / qty, totalKes: amount, discountKes: 0,
        paymentMethod: payment, paymentReference: "", staff,
      });
      reset();
      await onChanged();
      Alert.alert(queued ? "Saved on this POS" : "Sale saved",
        `${crop.name} · ${qty} ${unit} · ${formatKES(amount)}`,
        [{ text: "Done" }, { text: "Print receipt", onPress: () => onPrint(sale) }]);
    }, "Sale not saved");

    if (fixing) {
      return Alert.alert("Replace this sale?", "The old entry is kept on record as deleted.",
        [{ text: "Cancel", style: "cancel" }, { text: "Replace", onPress: () => void write() }]);
    }
    void write();
  };

  const chip = (label: string, selected: boolean, onPress: () => void, key = label) => (
    <Pressable key={key} style={[styles.chip, selected && styles.chipOn]} onPress={onPress}
      accessibilityRole="button" accessibilityState={{ selected }}>
      <Text style={[styles.chipText, selected && styles.chipTextOn]}>{label}</Text>
    </Pressable>
  );

  if (team === null) return <Text style={[styles.text, { padding: 16 }]}>Loading staff…</Text>;
  if (locked) return <StaffLock farmId={farmId} onUnlock={onStaffChange} />;

  const byStaff = new Map<string, { count: number; total: number }>();
  for (const sale of todays) {
    if (!sale.staff_name) continue;
    const row = byStaff.get(sale.staff_name) ?? { count: 0, total: 0 };
    byStaff.set(sale.staff_name, { count: row.count + 1, total: row.total + Number(sale.total_kes) });
  }

  return (
    <>
      <View style={styles.card}>
        {staff ? (
          <Pressable onPress={() => { reset(); onStaffChange(null); }} accessibilityRole="button">
            <Text style={styles.link}>Serving: {staff.name} · Change staff</Text>
          </Pressable>
        ) : null}
        <Text style={styles.title}>{fixing ? "Fix sale" : "New sale"} · {new Date().toLocaleDateString("en-GB")}</Text>
        <SyncBadge />
        <View style={styles.cropGrid}>{VEGETABLES.map((item) => (
          <View key={item.name} style={styles.cropCell}>{chip(item.name, cropName === item.name, () => pickCrop(item.name))}</View>
        ))}</View>
        {crop?.hasType ? (
          <View style={styles.row}>
            {(["A", "B"] as const).map((type) => chip(`Type ${type}`, variety === type, () => { setVariety(type); setTypedAmount(null); }, type))}
          </View>
        ) : null}
        {crop && crop.units.length > 1 ? (
          <View style={styles.row}>{crop.units.map((item) => chip(item, unit === item, () => { setUnit(item); setTypedAmount(null); }))}</View>
        ) : null}
        {crop ? (
          <>
            <Text style={styles.label}>Quantity ({unit})</Text>
            <View style={styles.row}>
              {([["½", "0.5"], ["1", "1"], ["2", "2"], ["5", "5"]] as const).map(([label, value]) =>
                chip(label, quantity === value, () => { setQuantity(value); setTypedAmount(null); }, value))}
            </View>
            <TextInput style={styles.input} value={quantity} keyboardType="decimal-pad"
              onChangeText={(value) => { setQuantity(value); setTypedAmount(null); }} accessibilityLabel="Quantity" />
            <Text style={styles.label}>Amount (KES)</Text>
            <TextInput style={styles.input} value={amountText} keyboardType="decimal-pad"
              onChangeText={setTypedAmount} accessibilityLabel="Amount in shillings" />
            <View style={styles.row}>{PAYMENTS.map((item) => chip(item.label, payment === item.value, () => setPayment(item.value)))}</View>
            {payment === "debt" ? (
              <>
                <TextInput style={styles.input} value={buyer} onChangeText={setBuyer} placeholder="Buyer name"
                  placeholderTextColor={COLORS.textMuted} accessibilityLabel="Buyer name" />
                <View style={styles.row}>{debtors.map((name) => chip(name, buyer === name, () => setBuyer(name)))}</View>
              </>
            ) : null}
            <Pressable style={[styles.save, busy && styles.dim]} onPress={save} disabled={busy} testID="quick-sale-save">
              <Text style={styles.saveText}>{busy ? "Saving…" : "Save sale"}</Text>
            </Pressable>
            <Pressable onPress={reset}><Text style={styles.link}>Clear</Text></Pressable>
          </>
        ) : null}
      </View>

      <View style={styles.card}>
        <Text style={styles.title}>Today</Text>
        <Text style={styles.text}>Cash {formatKES(totals.cash)} · M-Pesa {formatKES(totals.mpesa)} · Debt {formatKES(totals.debt)}</Text>
        {Array.from(byStaff).map(([name, row]) => (
          <Text key={name} style={styles.text}>{name}: {row.count} sale{row.count === 1 ? "" : "s"} · {formatKES(row.total)}</Text>
        ))}
        {(showAll ? todays : todays.slice(0, 5)).map((sale) => (
          <View key={sale.id} style={styles.item}>
            <Text style={styles.text}>
              {sale.product_name}{sale.variety ? ` ${sale.variety}` : ""} · {sale.quantity_kg} {sale.unit || "kg"} · {formatKES(sale.total_kes)} · {sale.payment_method}{sale.staff_name ? ` · ${sale.staff_name}` : ""}
            </Text>
            <View style={styles.actions}>
              <Pressable style={styles.action} onPress={() => onPrint(sale)} accessibilityRole="button"><Text style={styles.actionText}>Print</Text></Pressable>
              {mayDelete(sale) ? (
                <>
                  {VEGETABLES.some((item) => item.name === sale.product_name)
                    && !(sale.payment_method === "debt" && sale.payment_status === "paid") ? (
                    <Pressable style={styles.action} onPress={() => startFix(sale)} accessibilityRole="button"><Text style={styles.actionText}>Fix</Text></Pressable>
                  ) : null}
                  <Pressable style={[styles.action, styles.actionDelete]} onPress={() => setDeleting(deleting === sale.id ? null : sale.id)} accessibilityRole="button">
                    <Text style={styles.danger}>Delete</Text>
                  </Pressable>
                </>
              ) : null}
            </View>
            {deleting === sale.id ? (
              <>
                <Text style={[styles.danger, { paddingVertical: 8 }]}>Delete this sale? Tap the reason.</Text>
                <View style={styles.row}>
                  {REASONS.map((reason) => chip(reason, false, () => void run(async () => {
                    await voidSale(sale.id, staff ? `${reason} (${staff.name})` : reason);
                    setDeleting(null);
                    await onChanged();
                  }, "Not deleted")))}
                </View>
              </>
            ) : null}
          </View>
        ))}
        {todays.length > 5 ? (
          <Pressable onPress={() => setShowAll((shown) => !shown)} accessibilityRole="button">
            <Text style={styles.link}>{showAll ? "Show last 5" : `See all (${todays.length})`}</Text>
          </Pressable>
        ) : null}
      </View>

      {owed.length ? (
        <View style={styles.card}>
          <Text style={styles.title}>Owed to the farm</Text>
          {owed.map((sale) => (
            <View key={sale.id} style={styles.item}>
              <Text style={styles.text}>{sale.buyer_name} · {formatKES(sale.total_kes)} · {sale.product_name}</Text>
              <View style={styles.row}>
                {(["cash", "mpesa"] as const).map((method) => chip(
                  method === "cash" ? "Paid cash" : "Paid M-Pesa", false,
                  () => Alert.alert("Confirm payment", `${sale.buyer_name} paid ${formatKES(sale.total_kes)}?`, [
                    { text: "Cancel", style: "cancel" },
                    { text: "Yes, paid", onPress: () => void run(async () => {
                      await markSalePaid(sale.id, method);
                      await onChanged();
                    }, "Payment not saved") },
                  ]), method))}
              </View>
            </View>
          ))}
        </View>
      ) : null}
      {isManager ? (
        <StaffManager farmId={farmId} team={team} onChanged={() => setTeamVersion((version) => version + 1)} />
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  card: { marginHorizontal: 16, marginBottom: 12, padding: 14, borderRadius: 14, backgroundColor: COLORS.white, gap: 10, ...CARD_SHADOW },
  title: { fontSize: 18, fontWeight: "700", color: COLORS.text },
  row: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: { minHeight: 44, justifyContent: "center", paddingHorizontal: 14, borderWidth: 1, borderColor: COLORS.border, borderRadius: 22 },
  chipOn: { backgroundColor: COLORS.primary, borderColor: COLORS.primary },
  chipText: { fontSize: 16, color: COLORS.text },
  chipTextOn: { color: COLORS.white, fontWeight: "700" },
  label: { fontSize: 16, color: COLORS.textSecondary },
  input: { borderWidth: 1, borderColor: COLORS.border, borderRadius: 10, padding: 12, fontSize: 20, color: COLORS.text },
  save: { minHeight: 52, alignItems: "center", justifyContent: "center", borderRadius: 12, backgroundColor: COLORS.primary },
  saveText: { color: COLORS.white, fontSize: 16, fontWeight: "700" },
  dim: { opacity: 0.6 },
  item: { borderTopWidth: 1, borderTopColor: COLORS.border, paddingTop: 8, gap: 6 },
  text: { fontSize: 16, color: COLORS.text },
  link: { fontSize: 16, color: COLORS.primary, padding: 8 },
  danger: { fontSize: 16, color: "#b42318" },
  cropGrid: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", rowGap: 8 },
  cropCell: { width: "48.5%" },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: 16 },
  action: { minHeight: 44, minWidth: 72, alignItems: "center", justifyContent: "center", paddingHorizontal: 12, borderWidth: 1, borderColor: COLORS.border, borderRadius: 10 },
  actionText: { fontSize: 16, color: COLORS.primary },
  actionDelete: { marginLeft: "auto", borderColor: "#b42318" },
});
