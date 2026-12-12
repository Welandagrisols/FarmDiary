import { localDateISO } from "@/lib/local-date";
import React, { useEffect, useState } from "react";
import { reportWriteError } from "@/lib/write-errors";
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  Pressable,
  TextInput,
  Alert,
  Platform,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { router } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { useFarm } from "@/context/FarmContext";
import COLORS from "@/constants/colors";
import { COST_CATEGORIES } from "@/constants/farmData";
import { formatKES, getSeasonBlocks, isPrePlanting } from "@/lib/storage";
import { canManageLabourCosts, isLabourCostCategory } from "@/lib/labour-access";
import { getFarmRole, type FarmRole } from "@/lib/sales-storage";
import * as Haptics from "expo-haptics";

// "farm" = the whole farm (shared cost). Anything else is the id of a block in the active season.
type SectionChoice = string;

const CATEGORIES = Object.keys(COST_CATEGORIES);
const NON_LABOUR_CATEGORIES = CATEGORIES.filter((item) => !isLabourCostCategory(item));
const INITIAL_CATEGORY = NON_LABOUR_CATEGORIES[0] ?? CATEGORIES[0] ?? "";

const dateKey = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
const daysAgoKey = (days: number) => {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return dateKey(d);
};

export default function AddCostScreen() {
  const insets = useSafeAreaInsets();
  const { addCostEntry, activeSeason, seasonId, farmId } = useFarm();

  const [farmRole, setFarmRole] = useState<FarmRole>("none");
  const [category, setCategory] = useState(INITIAL_CATEGORY);
  const [subcategory, setSubcategory] = useState(COST_CATEGORIES[INITIAL_CATEGORY]?.[0] ?? "");
  const [description, setDescription] = useState("");
  const [showMore, setShowMore] = useState(false);
  const [date, setDate] = useState(localDateISO());
  const [sectionChoice, setSectionChoice] = useState<SectionChoice>("farm");
  const seasonBlocks = getSeasonBlocks(activeSeason);
  const [useQtyMode, setUseQtyMode] = useState(false);
  const [amount, setAmount] = useState("");
  const [qty, setQty] = useState("");
  const [unit, setUnit] = useState("L");
  const [unitPrice, setUnitPrice] = useState("");
  const [productName, setProductName] = useState("");
  const [supplier, setSupplier] = useState("");
  const [receipt, setReceipt] = useState("");
  const [notes, setNotes] = useState("");
  const [numWorkers, setNumWorkers] = useState("");
  const [daysWorked, setDaysWorked] = useState("1");
  const [ratePerDay, setRatePerDay] = useState("500");
  const [facilitatorName, setFacilitatorName] = useState("");
  const [tripFrom, setTripFrom] = useState("");
  const [tripTo, setTripTo] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const canManageLabourCostEntries = canManageLabourCosts(farmRole);
  const subcategories = COST_CATEGORIES[category] || [];

  useEffect(() => {
    let active = true;
    setFarmRole("none");
    if (!farmId) return () => { active = false; };
    getFarmRole(farmId)
      .then((role) => { if (active) setFarmRole(role); })
      .catch(() => { if (active) setFarmRole("none"); });
    return () => { active = false; };
  }, [farmId]);

  useEffect(() => {
    if (canManageLabourCostEntries || !isLabourCostCategory(category)) return;
    const fallback = NON_LABOUR_CATEGORIES[0];
    if (!fallback) return;
    setCategory(fallback);
    setSubcategory(COST_CATEGORIES[fallback]?.[0] ?? "");
  }, [canManageLabourCostEntries, category]);

  const handleCategoryChange = (cat: string) => {
    if (isLabourCostCategory(cat) && !canManageLabourCostEntries) {
      Alert.alert("Manager access required", "Only a farm manager can enter labour costs.");
      return;
    }
    setCategory(cat);
    setSubcategory(COST_CATEGORIES[cat][0]);
  };

  const computedAmount = (() => {
    if (isLabourCostCategory(category)) {
      const workers = parseFloat(numWorkers) || 0;
      const days = parseFloat(daysWorked) || 1;
      const rate = parseFloat(ratePerDay) || 500;
      return workers * days * rate;
    }
    if (useQtyMode) return (parseFloat(qty) || 0) * (parseFloat(unitPrice) || 0);
    return parseFloat(amount) || 0;
  })();

  const sectionId = sectionChoice !== "farm" && seasonBlocks.some((block) => block.id === sectionChoice) ? sectionChoice : null;
  const finalDescription = description.trim() || subcategory || category;

  const handleSubmit = async () => {
    if (isLabourCostCategory(category) && !canManageLabourCostEntries) {
      Alert.alert("Manager access required", "Only a farm manager can enter labour costs.");
      return;
    }
    if (computedAmount <= 0) {
      Alert.alert("Error", "Please enter a valid amount.");
      return;
    }

    setSubmitting(true);
    try {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      const plantingDate = seasonBlocks.find((block) => block.id === sectionId)?.planting_date || seasonBlocks[0]?.planting_date || activeSeason?.section_a?.planting_date || "2026-02-17";

      await addCostEntry({
        farm_id: farmId,
        season_id: seasonId,
        section_id: sectionId,
        cost_category: category,
        cost_subcategory: subcategory,
        description: finalDescription,
        cost_date: date,
        is_pre_planting: isPrePlanting(date, plantingDate),
        is_historical: new Date(date) < new Date(new Date().toDateString()),
        amount_kes: computedAmount,
        quantity: useQtyMode ? (parseFloat(qty) || null) : null,
        unit: useQtyMode ? unit || null : null,
        unit_price_kes: useQtyMode ? (parseFloat(unitPrice) || null) : null,
        product_name: category === "Inputs" ? productName || null : null,
        supplier: supplier || null,
        receipt_reference: receipt || null,
        num_workers: isLabourCostCategory(category) ? (parseInt(numWorkers) || null) : null,
        days_worked: isLabourCostCategory(category) ? (parseFloat(daysWorked) || null) : null,
        rate_per_worker_per_day: isLabourCostCategory(category) ? (parseFloat(ratePerDay) || null) : null,
        facilitator_name: category === "Facilitation" ? facilitatorName || null : null,
        trip_from: category === "Facilitation" ? tripFrom || null : null,
        trip_to: category === "Facilitation" ? tripTo || null : null,
        is_deviation: false,
        planned_product: null,
        deviation_reason: null,
        notes: notes || null,
        weather_conditions: null,
      });

      router.back();
    } catch (e) {
      reportWriteError(e, "Failed to save cost. Please try again.", "Error");
    } finally {
      setSubmitting(false);
    }
  };

  const topPadding = Platform.OS === "web" ? 67 : insets.top;
  const isLabour = isLabourCostCategory(category);
  const visibleCategories = CATEGORIES.filter((item) => canManageLabourCostEntries || !isLabourCostCategory(item));
  const today = daysAgoKey(0);
  const yesterday = daysAgoKey(1);

  return (
    <View style={[styles.container, { paddingTop: topPadding }]}>
      <View style={styles.header}>
        <Pressable onPress={() => router.back()} style={styles.closeBtn} hitSlop={12} accessibilityRole="button" accessibilityLabel="Close">
          <Ionicons name="close" size={22} color={COLORS.text} />
        </Pressable>
        <Text style={styles.headerTitle}>Add Cost</Text>
        <View style={{ width: 36 }} />
      </View>

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={[styles.scrollContent, { paddingBottom: 24 }]}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.field}>
          <Text style={styles.fieldLabel}>Who is this cost for?</Text>
          <View style={styles.chipRow}>
            {[{ id: "farm", name: "Whole farm" }, ...seasonBlocks.map((block) => ({ id: block.id, name: block.name }))].map((opt) => (
              <Pressable
                key={opt.id}
                style={[styles.chip, sectionChoice === opt.id && styles.chipActive]}
                onPress={() => setSectionChoice(opt.id)}
                accessibilityRole="button"
                accessibilityState={{ selected: sectionChoice === opt.id }}
              >
                <Text style={[styles.chipText, sectionChoice === opt.id && styles.chipTextActive]}>{opt.name}</Text>
              </Pressable>
            ))}
          </View>
          {sectionChoice === "farm" && seasonBlocks.length > 1 ? (
            <Text style={styles.helper}>A whole-farm cost is shared between the blocks by their size.</Text>
          ) : null}
        </View>

        <View style={styles.field}>
          <Text style={styles.fieldLabel}>What was it for?</Text>
          <View style={styles.chipRow}>
            {visibleCategories.map((item) => (
              <Pressable
                key={item}
                style={[styles.chip, category === item && styles.chipActive]}
                onPress={() => handleCategoryChange(item)}
                accessibilityRole="button"
                accessibilityState={{ selected: category === item }}
              >
                <Text style={[styles.chipText, category === item && styles.chipTextActive]}>{item}</Text>
              </Pressable>
            ))}
          </View>
          {subcategories.length > 1 ? (
            <View style={styles.chipRow}>
              {subcategories.map((item) => (
                <Pressable
                  key={item}
                  style={[styles.chipSmall, subcategory === item && styles.chipSmallActive]}
                  onPress={() => setSubcategory(item)}
                  accessibilityRole="button"
                  accessibilityState={{ selected: subcategory === item }}
                >
                  <Text style={[styles.chipSmallText, subcategory === item && styles.chipSmallTextActive]}>{item}</Text>
                </Pressable>
              ))}
            </View>
          ) : null}
        </View>

        {isLabour ? (
          <View style={styles.field}>
            <Text style={styles.fieldLabel}>Workers, days and pay</Text>
            <View style={styles.row}>
              <View style={styles.col}>
                <Text style={styles.miniLabel}>Workers</Text>
                <TextInput style={styles.input} value={numWorkers} onChangeText={setNumWorkers} keyboardType="numeric" placeholder="0" placeholderTextColor={COLORS.textMuted} accessibilityLabel="Number of workers" />
              </View>
              <View style={styles.col}>
                <Text style={styles.miniLabel}>Days</Text>
                <TextInput style={styles.input} value={daysWorked} onChangeText={setDaysWorked} keyboardType="decimal-pad" placeholder="1" placeholderTextColor={COLORS.textMuted} accessibilityLabel="Days worked" />
              </View>
              <View style={styles.col}>
                <Text style={styles.miniLabel}>Pay per day (KES)</Text>
                <TextInput style={styles.input} value={ratePerDay} onChangeText={setRatePerDay} keyboardType="decimal-pad" placeholder="500" placeholderTextColor={COLORS.textMuted} accessibilityLabel="Pay per worker per day in KES" />
              </View>
            </View>
          </View>
        ) : (
          <View style={styles.field}>
            <View style={styles.labelRow}>
              <Text style={styles.fieldLabel}>{useQtyMode ? "Quantity × price" : "Amount (KES)"}</Text>
              <Pressable onPress={() => setUseQtyMode((on) => !on)} hitSlop={8} accessibilityRole="button">
                <Text style={styles.linkText}>{useQtyMode ? "Enter one total instead" : "Enter quantity × price"}</Text>
              </Pressable>
            </View>
            {useQtyMode ? (
              <View style={styles.row}>
                <View style={styles.col}>
                  <Text style={styles.miniLabel}>Quantity</Text>
                  <TextInput style={styles.input} value={qty} onChangeText={setQty} keyboardType="decimal-pad" placeholder="0" placeholderTextColor={COLORS.textMuted} accessibilityLabel="Quantity" />
                </View>
                <View style={styles.col}>
                  <Text style={styles.miniLabel}>Unit</Text>
                  <TextInput style={styles.input} value={unit} onChangeText={setUnit} placeholder="L, kg, bags" placeholderTextColor={COLORS.textMuted} accessibilityLabel="Unit" />
                </View>
                <View style={styles.col}>
                  <Text style={styles.miniLabel}>Price each (KES)</Text>
                  <TextInput style={styles.input} value={unitPrice} onChangeText={setUnitPrice} keyboardType="decimal-pad" placeholder="0" placeholderTextColor={COLORS.textMuted} accessibilityLabel="Price per unit in KES" />
                </View>
              </View>
            ) : (
              <TextInput
                style={[styles.input, styles.amountInput]}
                value={amount}
                onChangeText={setAmount}
                keyboardType="decimal-pad"
                placeholder="0"
                placeholderTextColor={COLORS.textMuted}
                accessibilityLabel="Amount in KES"
                testID="add-cost-amount"
              />
            )}
          </View>
        )}

        <View style={styles.field}>
          <Text style={styles.fieldLabel}>Date</Text>
          <View style={styles.chipRow}>
            <Pressable style={[styles.chip, date === today && styles.chipActive]} onPress={() => setDate(today)} accessibilityRole="button">
              <Text style={[styles.chipText, date === today && styles.chipTextActive]}>Today</Text>
            </Pressable>
            <Pressable style={[styles.chip, date === yesterday && styles.chipActive]} onPress={() => setDate(yesterday)} accessibilityRole="button">
              <Text style={[styles.chipText, date === yesterday && styles.chipTextActive]}>Yesterday</Text>
            </Pressable>
            <TextInput
              style={[styles.input, styles.dateInput]}
              value={date}
              onChangeText={setDate}
              placeholder="YYYY-MM-DD"
              placeholderTextColor={COLORS.textMuted}
              accessibilityLabel="Cost date"
              maxLength={10}
            />
          </View>
        </View>

        <View style={styles.field}>
          <Text style={styles.fieldLabel}>Note (optional)</Text>
          <TextInput
            style={styles.input}
            value={description}
            onChangeText={setDescription}
            placeholder={subcategory || category}
            placeholderTextColor={COLORS.textMuted}
            accessibilityLabel="Short note about this cost"
          />
          <Text style={styles.helper}>If you leave this empty, it is saved as “{subcategory || category}”.</Text>
        </View>

        <Pressable style={styles.moreRow} onPress={() => setShowMore((open) => !open)} accessibilityRole="button">
          <Text style={styles.linkText}>{showMore ? "Hide extra details" : "Add supplier, receipt or notes"}</Text>
          <Ionicons name={showMore ? "chevron-up" : "chevron-down"} size={16} color={COLORS.primary} />
        </Pressable>

        {showMore ? (
          <View style={styles.field}>
            {category === "Inputs" ? (
              <TextInput style={styles.input} value={productName} onChangeText={setProductName} placeholder="Product name" placeholderTextColor={COLORS.textMuted} accessibilityLabel="Product name" />
            ) : null}
            {category === "Facilitation" ? (
              <>
                <TextInput style={styles.input} value={facilitatorName} onChangeText={setFacilitatorName} placeholder="Facilitator name" placeholderTextColor={COLORS.textMuted} accessibilityLabel="Facilitator name" />
                <View style={styles.row}>
                  <View style={styles.col}><TextInput style={styles.input} value={tripFrom} onChangeText={setTripFrom} placeholder="Trip from" placeholderTextColor={COLORS.textMuted} accessibilityLabel="Trip from" /></View>
                  <View style={styles.col}><TextInput style={styles.input} value={tripTo} onChangeText={setTripTo} placeholder="Trip to" placeholderTextColor={COLORS.textMuted} accessibilityLabel="Trip to" /></View>
                </View>
              </>
            ) : null}
            <TextInput style={styles.input} value={supplier} onChangeText={setSupplier} placeholder="Supplier" placeholderTextColor={COLORS.textMuted} accessibilityLabel="Supplier" />
            <TextInput style={styles.input} value={receipt} onChangeText={setReceipt} placeholder="Receipt or reference" placeholderTextColor={COLORS.textMuted} accessibilityLabel="Receipt reference" />
            <TextInput style={[styles.input, { minHeight: 70, textAlignVertical: "top" }]} value={notes} onChangeText={setNotes} placeholder="Notes" placeholderTextColor={COLORS.textMuted} multiline accessibilityLabel="Notes" />
          </View>
        ) : null}
      </ScrollView>

      <View style={[styles.footer, { paddingBottom: Math.max(insets.bottom, 12) + 8 }]}>
        <Pressable
          style={[styles.saveBtn, (submitting || computedAmount <= 0) && { opacity: 0.55 }]}
          onPress={handleSubmit}
          disabled={submitting}
          accessibilityRole="button"
          accessibilityLabel="Save cost"
          testID="add-cost-save"
        >
          <Text style={styles.saveBtnText}>
            {submitting ? "Saving…" : computedAmount > 0 ? `Save cost · ${formatKES(computedAmount)}` : "Save cost"}
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.cardBg },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 16, paddingBottom: 12, paddingTop: 8, borderBottomWidth: 1, borderBottomColor: COLORS.borderLight },
  closeBtn: { width: 36, height: 36, borderRadius: 18, backgroundColor: COLORS.borderLight, alignItems: "center", justifyContent: "center" },
  headerTitle: { flexShrink: 1, fontFamily: "Manrope_700Bold", fontSize: 24, color: COLORS.text },
  scroll: { flex: 1 },
  scrollContent: { padding: 16, gap: 0 },
  field: { marginBottom: 18, gap: 8 },
  fieldLabel: { fontFamily: "Manrope_600SemiBold", fontSize: 14, color: COLORS.text },
  miniLabel: { fontFamily: "Manrope_500Medium", fontSize: 12, color: COLORS.textSecondary, marginBottom: 4 },
  helper: { fontFamily: "Manrope_400Regular", fontSize: 12, color: COLORS.textMuted },
  labelRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 },
  linkText: { fontFamily: "Manrope_600SemiBold", fontSize: 13, color: COLORS.primary },
  moreRow: { flexDirection: "row", alignItems: "center", gap: 6, paddingVertical: 8, marginBottom: 10 },
  chipRow: { flexDirection: "row", flexWrap: "wrap", gap: 8, alignItems: "center" },
  chip: { minHeight: 40, paddingHorizontal: 14, borderRadius: 20, backgroundColor: COLORS.borderLight, borderWidth: 1.5, borderColor: COLORS.border, alignItems: "center", justifyContent: "center" },
  chipActive: { backgroundColor: COLORS.primary, borderColor: COLORS.primary },
  chipText: { fontFamily: "Manrope_600SemiBold", fontSize: 13, color: COLORS.textSecondary },
  chipTextActive: { color: COLORS.white },
  chipSmall: { minHeight: 34, paddingHorizontal: 12, borderRadius: 17, backgroundColor: COLORS.cardBg, borderWidth: 1, borderColor: COLORS.border, alignItems: "center", justifyContent: "center" },
  chipSmallActive: { backgroundColor: COLORS.primarySurface, borderColor: COLORS.primary },
  chipSmallText: { fontFamily: "Manrope_500Medium", fontSize: 12, color: COLORS.textSecondary },
  chipSmallTextActive: { color: COLORS.primary, fontFamily: "Manrope_700Bold" },
  row: { flexDirection: "row", gap: 10 },
  col: { flex: 1 },
  input: { minHeight: 48, borderWidth: 1, borderColor: COLORS.border, borderRadius: 12, paddingHorizontal: 12, fontFamily: "Manrope_500Medium", fontSize: 15, color: COLORS.text, backgroundColor: COLORS.cardBg },
  amountInput: { fontSize: 22, fontFamily: "Manrope_700Bold", minHeight: 56 },
  dateInput: { flexGrow: 1, minWidth: 130 },
  footer: { paddingHorizontal: 16, paddingTop: 10, borderTopWidth: 1, borderTopColor: COLORS.borderLight, backgroundColor: COLORS.cardBg },
  saveBtn: { minHeight: 54, borderRadius: 14, backgroundColor: COLORS.primary, alignItems: "center", justifyContent: "center" },
  saveBtnText: { fontFamily: "Manrope_700Bold", fontSize: 16, color: COLORS.white },
});
