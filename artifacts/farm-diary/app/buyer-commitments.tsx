import React, { useCallback, useState } from "react";
import {
  ActivityIndicator, Alert, Platform, Pressable, ScrollView, Share, StyleSheet, Text, TextInput, View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { router, useFocusEffect } from "expo-router";
import COLORS, { CARD_SHADOW } from "@/constants/colors";
import { confirmChange } from "@/lib/confirm-change";
import { useFarm } from "@/context/FarmContext";
import { getFarmRole, getSales, type FarmRole, type SaleRecord } from "@/lib/sales-storage";
import {
  createCommitment, deleteCommitment, listCommitments, updateCommitment,
} from "@/lib/commitment-storage";
import {
  ambiguousCommitmentSales, commitmentProgress, validateCommitment,
  weeklyBuyerDeliveryShareText, weeklyBuyerDeliverySummary,
  type BuyerCommitment, type CommitmentInput,
} from "@/lib/buyer-commitments";
import { getSeasonBlocks } from "@/lib/storage";
import { blockCropTemplate, seasonTemplateIds } from "@/lib/season-crops";
import { getTemplate } from "@/constants/farmData";

const todayKey = () => {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
};
const kg = (value: number) => `${value.toLocaleString(undefined, { maximumFractionDigits: 1 })} kg`;
const EMPTY: CommitmentInput = {
  buyer_name: "", product_name: "", weekly_kg: "", agreed_price_kes: "", start_date: "", end_date: "",
};

const STATUS = {
  met: { label: "Met this week", bg: COLORS.primarySurface, color: COLORS.primary },
  booked: { label: "Booked pending review", bg: COLORS.amberLight, color: COLORS.amberDark },
  open: { label: "In progress", bg: COLORS.amberLight, color: COLORS.amber },
  not_started: { label: "Not started", bg: COLORS.background, color: COLORS.textSecondary },
  ended: { label: "Ended", bg: COLORS.background, color: COLORS.textSecondary },
} as const;

export default function BuyerCommitmentsScreen() {
  const insets = useSafeAreaInsets();
  const { activeFarm, activeSeason } = useFarm();
  const [commitments, setCommitments] = useState<BuyerCommitment[]>([]);
  const [sales, setSales] = useState<SaleRecord[]>([]);
  const [role, setRole] = useState<FarmRole>("none");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [expandedCommitmentId, setExpandedCommitmentId] = useState<string | null>(null);
  const [form, setForm] = useState<CommitmentInput>(EMPTY);
  const [saving, setSaving] = useState(false);
  const [sharingSummary, setSharingSummary] = useState(false);

  const farmId = activeFarm?.id;
  const seasonId = activeSeason?.id;
  const canManage = ["admin", "owner", "manager"].includes(role);
  const topPadding = Platform.OS === "web" ? 67 : insets.top + 8;

  const load = useCallback(async () => {
    if (!farmId) {
      setCommitments([]);
      setSales([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const [list, farmRole, seasonSales] = await Promise.all([
        listCommitments(farmId),
        getFarmRole(farmId),
        seasonId ? getSales(farmId, seasonId) : Promise.resolve([] as SaleRecord[]),
      ]);
      setCommitments(list);
      setRole(farmRole);
      setSales(seasonSales);
    } catch (cause) {
      setCommitments([]);
      setSales([]);
      setError(cause instanceof Error ? cause.message : "Could not load buyer commitments.");
    } finally {
      setLoading(false);
    }
  }, [farmId, seasonId]);

  useFocusEffect(useCallback(() => { void load(); }, [load]));

  const blocks = getSeasonBlocks(activeSeason);
  const cropOfBlock = (blockId: string) => {
    const block = blocks.find((item) => item.id === blockId);
    return block ? blockCropTemplate(activeSeason, block).cropType : null;
  };
  const cropChoices = [...new Set(seasonTemplateIds(activeSeason).map((id) => getTemplate(id).cropType))];
  const visible = commitments.filter((item) => !item.season_id || item.season_id === seasonId);
  const today = todayKey();
  const weeklySummary = weeklyBuyerDeliverySummary(visible, sales, today, seasonId, cropOfBlock);
  const ambiguousSales = ambiguousCommitmentSales(visible, sales, today, cropOfBlock);
  const update = (field: keyof CommitmentInput, value: string) =>
    setForm((previous) => ({ ...previous, [field]: value }));

  const shareWeeklySummary = async () => {
    setSharingSummary(true);
    try {
      await Share.share({
        title: `${activeFarm?.name ?? "Farm"} weekly buyer delivery summary`,
        message: weeklyBuyerDeliveryShareText(weeklySummary, {
          farmName: activeFarm?.name,
          seasonName: activeSeason?.season_name,
        }),
      });
    } catch (cause) {
      Alert.alert(
        "Could not share summary",
        cause instanceof Error ? cause.message : "Try again.",
      );
    } finally {
      setSharingSummary(false);
    }
  };

  const startEditing = (commitment: BuyerCommitment) => {
    setEditingId(commitment.id);
    setForm({
      buyer_name: commitment.buyer_name,
      product_name: commitment.product_name,
      weekly_kg: String(commitment.weekly_kg),
      agreed_price_kes: commitment.agreed_price_kes == null ? "" : String(commitment.agreed_price_kes),
      start_date: commitment.start_date ?? "",
      end_date: commitment.end_date ?? "",
    });
    setShowForm(true);
  };

  const cancelForm = () => {
    setShowForm(false);
    setEditingId(null);
    setForm(EMPTY);
  };

  const handleSave = async () => {
    const problem = validateCommitment(form);
    if (problem) { Alert.alert("Check the details", problem); return; }
    if (!farmId) return;
    if (editingId && !(await confirmChange("buyer commitment"))) return;
    setSaving(true);
    try {
      const details = {
        buyer_name: form.buyer_name,
        product_name: form.product_name,
        weekly_kg: Number(form.weekly_kg.replace(",", ".")),
        agreed_price_kes: form.agreed_price_kes.trim() ? Number(form.agreed_price_kes.replace(",", ".")) : null,
        start_date: form.start_date.trim() || null,
        end_date: form.end_date.trim() || null,
      };
      if (editingId) {
        const saved = await updateCommitment(editingId, details);
        setCommitments((previous) => previous.map((item) => item.id === saved.id ? saved : item));
      } else {
        const created = await createCommitment({
          farm_id: farmId,
          season_id: seasonId ?? null,
          ...details,
          notes: null,
        });
        setCommitments((previous) => [...previous, created]);
      }
      cancelForm();
    } catch (cause) {
      Alert.alert(
        editingId ? "Could not update" : "Could not save",
        cause instanceof Error ? cause.message : "Check your connection and try again.",
      );
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = (commitment: BuyerCommitment) => {
    Alert.alert("Remove commitment?", `${commitment.buyer_name} · ${commitment.product_name}. Sales already recorded are not affected.`, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Remove",
        style: "destructive",
        onPress: async () => {
          try {
            await deleteCommitment(commitment.id);
            setCommitments((previous) => previous.filter((item) => item.id !== commitment.id));
            if (editingId === commitment.id) cancelForm();
          } catch (cause) {
            Alert.alert("Could not remove", cause instanceof Error ? cause.message : "Try again.");
          }
        },
      },
    ]);
  };

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={{ paddingTop: topPadding, paddingBottom: insets.bottom + 40 }}
      keyboardShouldPersistTaps="handled"
    >
      <View style={styles.header}>
        <Pressable onPress={() => router.back()} style={styles.backButton} accessibilityRole="button" accessibilityLabel="Go back">
          <Ionicons name="chevron-back" size={22} color={COLORS.text} />
        </Pressable>
        <View style={{ flex: 1 }}>
          <Text style={styles.title}>Buyer commitments</Text>
          <Text style={styles.subtitle}>Weekly target with booked and sold amounts</Text>
        </View>
      </View>

      {loading ? <ActivityIndicator color={COLORS.primary} style={{ marginTop: 40 }} /> : null}
      {error ? (
        <View style={styles.notice}>
          <Ionicons name="alert-circle-outline" size={16} color={COLORS.red} />
          <Text style={styles.noticeText}>{error}</Text>
        </View>
      ) : null}

      {!loading && !error && visible.length === 0 ? (
        <View style={styles.empty}>
          <Ionicons name="people-outline" size={32} color={COLORS.textMuted} />
          <Text style={styles.emptyTitle}>No commitments yet</Text>
          <Text style={styles.emptyText}>Record who agreed to buy how much each week before harvest.</Text>
        </View>
      ) : null}

      {!loading && !error && canManage && visible.length > 0 ? (
        <View style={styles.summaryCard} testID="weekly-buyer-delivery-summary">
          <View style={styles.summaryHeader}>
            <View style={{ flex: 1 }}>
              <Text style={styles.summaryTitle}>Weekly delivery summary</Text>
              <Text style={styles.summaryDate}>
                {weeklySummary.weekStart} – {weeklySummary.weekEnd}
                {activeSeason?.season_name ? ` · ${activeSeason.season_name}` : ""}
              </Text>
            </View>
            <Pressable
              style={[styles.shareButton, (sharingSummary || weeklySummary.rows.length === 0) && styles.shareButtonDisabled]}
              onPress={() => void shareWeeklySummary()}
              disabled={sharingSummary || weeklySummary.rows.length === 0}
              accessibilityRole="button"
              accessibilityLabel="Share weekly buyer delivery summary"
              testID="share-weekly-buyer-delivery-summary"
            >
              {sharingSummary
                ? <ActivityIndicator color={COLORS.primary} size="small" />
                : <Ionicons name="share-outline" size={18} color={COLORS.primary} />}
              <Text style={styles.shareButtonText}>Share</Text>
            </Pressable>
          </View>

          {weeklySummary.rows.length === 0 ? (
            <Text style={styles.noActiveCommitments}>No active commitments this week.</Text>
          ) : (
            <>
              <View style={styles.summaryTotals}>
                {[
                  { label: "Expected", value: weeklySummary.expectedKg, tone: styles.summaryExpected },
                  { label: "Sold", value: weeklySummary.soldKg, tone: styles.summarySold },
                  { label: "Booked", value: weeklySummary.bookedKg, tone: styles.summaryBooked },
                  { label: "Remaining", value: weeklySummary.remainingKg, tone: styles.summaryRemaining },
                ].map((metric) => (
                  <View key={metric.label} style={[styles.summaryMetric, metric.tone]}>
                    <Text style={styles.summaryMetricLabel}>{metric.label}</Text>
                    <Text style={styles.summaryMetricValue}>{kg(metric.value)}</Text>
                  </View>
                ))}
              </View>

              <View style={styles.summaryCommitmentList}>
                {weeklySummary.rows.map(({ commitment, progress }) => (
                  <View key={commitment.id} style={styles.summaryCommitment}>
                    <Text style={styles.summaryCommitmentTitle}>{commitment.buyer_name}</Text>
                    <Text style={styles.summaryCommitmentCrop}>{commitment.product_name}</Text>
                    <View style={styles.summaryCommitmentMetrics}>
                      {[
                        { label: "Expected", value: progress.expectedKg },
                        { label: "Sold", value: progress.soldKg },
                        { label: "Booked", value: progress.bookedKg },
                        { label: "Remaining", value: progress.remainingKg },
                      ].map((metric) => (
                        <Text key={metric.label} style={styles.summaryCommitmentMetric}>
                          {metric.label}: {kg(metric.value)}
                        </Text>
                      ))}
                    </View>
                  </View>
                ))}
              </View>

              {weeklySummary.ambiguousSalesCount > 0 ? (
                <View style={styles.summaryNotice}>
                  <Ionicons name="information-circle-outline" size={16} color={COLORS.amberDark} />
                  <Text style={styles.summaryNoticeText}>
                    {weeklySummary.ambiguousSalesCount} sale{weeklySummary.ambiguousSalesCount === 1 ? "" : "s"} match more than one commitment. Each is counted once in the farm totals.
                  </Text>
                </View>
              ) : null}
            </>
          )}
        </View>
      ) : null}

      {visible.map((commitment) => {
        const progress = commitmentProgress(commitment, sales, today, cropOfBlock);
        const chip = STATUS[progress.status];
        const soldPct = progress.expectedKg > 0
          ? Math.min(100, (progress.soldKg / progress.expectedKg) * 100)
          : 0;
        const bookedPct = progress.expectedKg > 0
          ? Math.min(100 - soldPct, (progress.bookedKg / progress.expectedKg) * 100)
          : 0;
        return (
          <View key={commitment.id} style={styles.card}>
            <View style={styles.cardTop}>
              <View style={{ flex: 1 }}>
                <Text style={styles.cardTitle}>{commitment.buyer_name}</Text>
                <Text style={styles.cardSub}>
                  {commitment.product_name} · {kg(commitment.weekly_kg)} per week
                  {commitment.agreed_price_kes != null ? ` · KES ${commitment.agreed_price_kes.toLocaleString()}/kg` : ""}
                </Text>
              </View>
              <View style={[styles.chip, { backgroundColor: chip.bg }]}>
                <Text style={[styles.chipText, { color: chip.color }]}>{chip.label}</Text>
              </View>
            </View>
            <View style={styles.track}>
              <View style={[styles.fill, { width: `${soldPct}%` }]} />
              {bookedPct > 0 ? <View style={[styles.bookedFill, { width: `${bookedPct}%` }]} /> : null}
            </View>
            <Text style={styles.progressText}>
              This week: {kg(progress.soldKg)} sold · {kg(progress.bookedKg)} booked
              {progress.remainingKg > 0 ? ` · ${kg(progress.remainingKg)} still open` : progress.extraKg > 0 ? ` · ${kg(progress.extraKg)} over target` : ""}
            </Text>
            <Text style={styles.progressMeta}>
              Last week: {kg(progress.lastWeekSoldKg)} sold · {kg(progress.lastWeekBookedKg)} booked
              {commitment.start_date || commitment.end_date ? ` · ${commitment.start_date ?? "…"} to ${commitment.end_date ?? "open"}` : ""}
            </Text>
            {canManage ? (
              <>
                <Pressable
                  style={styles.salesToggle}
                  onPress={() => setExpandedCommitmentId((current) => current === commitment.id ? null : commitment.id)}
                  accessibilityRole="button"
                  accessibilityLabel={`Show current-week sales for ${commitment.buyer_name} ${commitment.product_name}`}
                  accessibilityState={{ expanded: expandedCommitmentId === commitment.id }}
                  testID={`toggle-commitment-sales-${commitment.id}`}
                >
                  <Text style={styles.salesToggleText}>
                    Current-week sales · {progress.currentWeekSales.length}
                  </Text>
                  <Ionicons
                    name={expandedCommitmentId === commitment.id ? "chevron-up" : "chevron-down"}
                    size={16}
                    color={COLORS.textSecondary}
                  />
                </Pressable>
                {expandedCommitmentId === commitment.id ? (
                  <View style={styles.salesList}>
                    {progress.currentWeekSales.length === 0 ? (
                      <Text style={styles.noSalesText}>No matching sales this week.</Text>
                    ) : progress.currentWeekSales.map((match, index) => {
                      const allMatches = ambiguousSales.get(match.sale) ?? [];
                      const otherMatches = allMatches.filter((other) => other.id !== commitment.id);
                      const saleStatus = match.sale.status === "recorded"
                        ? "Approved"
                        : match.sale.status === "void_requested"
                          ? "Void requested (still counted as sold)"
                          : match.sale.status === "discount_pending"
                            ? "Discount awaiting approval"
                            : "Awaiting review";
                      return (
                        <View
                          key={match.sale.id ?? `${match.date}-${match.sale.receipt_number ?? index}`}
                          style={styles.saleRow}
                        >
                          <View style={styles.saleRowTop}>
                            <View style={{ flex: 1 }}>
                              <Text style={styles.saleTitle}>
                                {match.sale.receipt_number || match.sale.id || `Sale ${index + 1}`}
                                {" · "}
                                {kg(match.quantityKg)}
                              </Text>
                              <Text style={styles.saleMeta}>
                                {match.date} · {match.sale.buyer_name} · {match.sale.product_name}
                              </Text>
                              <Text style={styles.saleMeta}>
                                {saleStatus}
                                {match.matchedViaBlockCrop ? ` · Matched via block crop: ${match.matchedViaBlockCrop}` : ""}
                              </Text>
                            </View>
                            <View style={[
                              styles.saleBucket,
                              match.bucket === "sold" ? styles.saleBucketSold : styles.saleBucketBooked,
                            ]}>
                              <Text style={[
                                styles.saleBucketText,
                                match.bucket === "sold" ? styles.saleBucketSoldText : styles.saleBucketBookedText,
                              ]}>
                                {match.bucket === "sold" ? "Sold" : "Booked"}
                              </Text>
                            </View>
                          </View>
                          {otherMatches.length > 0 ? (
                            <View style={styles.ambiguityNotice}>
                              <Ionicons name="alert-circle-outline" size={16} color={COLORS.amberDark} />
                              <Text style={styles.ambiguityText}>
                                Also matches {otherMatches.map((other) => `${other.buyer_name} · ${other.product_name}`).join("; ")}.
                                This sale appears in more than one commitment total.
                              </Text>
                            </View>
                          ) : null}
                        </View>
                      );
                    })}
                  </View>
                ) : null}
              </>
            ) : null}
            {canManage ? (
              <View style={styles.manageActions}>
                <Pressable
                  onPress={() => startEditing(commitment)}
                  style={styles.manageAction}
                  accessibilityRole="button"
                  accessibilityLabel={`Edit ${commitment.buyer_name} commitment`}
                  testID={`edit-commitment-${commitment.id}`}
                >
                  <Ionicons name="create-outline" size={16} color={COLORS.primary} />
                  <Text style={styles.editText}>Edit</Text>
                </Pressable>
                <Pressable
                  onPress={() => handleDelete(commitment)}
                  style={styles.manageAction}
                  accessibilityRole="button"
                  accessibilityLabel={`Remove ${commitment.buyer_name} commitment`}
                  testID={`remove-commitment-${commitment.id}`}
                >
                  <Ionicons name="trash-outline" size={15} color={COLORS.red} />
                  <Text style={styles.removeText}>Remove</Text>
                </Pressable>
              </View>
            ) : null}
          </View>
        );
      })}

      {visible.length > 0 ? (
        <Text style={styles.footnote}>
          Sales awaiting manager review count as booked; approved and void-requested sales count as sold under the current rules. Voided sales are excluded. Weeks run Monday to Sunday.
        </Text>
      ) : null}

      {canManage && !error ? (
        showForm ? (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>{editingId ? "Edit commitment" : "New commitment"}</Text>
            <Text style={styles.label}>Buyer</Text>
            <TextInput style={styles.input} value={form.buyer_name} onChangeText={(value) => update("buyer_name", value)} placeholder="e.g. Mama Mboga Network" placeholderTextColor={COLORS.textMuted} />
            <Text style={styles.label}>Crop / product</Text>
            {cropChoices.length > 0 ? (
              <View style={styles.chipRow}>
                {cropChoices.map((name) => (
                  <Pressable key={name} style={[styles.pick, form.product_name === name && styles.pickActive]} onPress={() => update("product_name", name)}>
                    <Text style={[styles.pickText, form.product_name === name && styles.pickTextActive]}>{name}</Text>
                  </Pressable>
                ))}
              </View>
            ) : null}
            <TextInput style={styles.input} value={form.product_name} onChangeText={(value) => update("product_name", value)} placeholder="Or type another product" placeholderTextColor={COLORS.textMuted} />
            <Text style={styles.label}>Agreed weekly volume (kg)</Text>
            <TextInput style={styles.input} value={form.weekly_kg} onChangeText={(value) => update("weekly_kg", value)} placeholder="e.g. 100" placeholderTextColor={COLORS.textMuted} keyboardType="decimal-pad" />
            <Text style={styles.label}>Agreed price per kg (KES, optional)</Text>
            <TextInput style={styles.input} value={form.agreed_price_kes} onChangeText={(value) => update("agreed_price_kes", value)} placeholder="Optional" placeholderTextColor={COLORS.textMuted} keyboardType="decimal-pad" />
            <View style={styles.dateRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.label}>Start (optional)</Text>
                <TextInput style={styles.input} value={form.start_date} onChangeText={(value) => update("start_date", value)} placeholder="YYYY-MM-DD" placeholderTextColor={COLORS.textMuted} keyboardType="numbers-and-punctuation" />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.label}>End (optional)</Text>
                <TextInput style={styles.input} value={form.end_date} onChangeText={(value) => update("end_date", value)} placeholder="YYYY-MM-DD" placeholderTextColor={COLORS.textMuted} keyboardType="numbers-and-punctuation" />
              </View>
            </View>
            <View style={styles.actions}>
              <Pressable style={styles.cancelBtn} onPress={cancelForm} disabled={saving}>
                <Text style={styles.cancelText}>Cancel</Text>
              </Pressable>
              <Pressable
                style={[styles.saveBtn, saving && { opacity: 0.6 }]}
                onPress={() => void handleSave()}
                disabled={saving}
                accessibilityRole="button"
                testID={editingId ? "update-commitment" : "save-commitment"}
              >
                {saving
                  ? <ActivityIndicator color={COLORS.white} />
                  : <Text style={styles.saveText}>{editingId ? "Save changes" : "Save commitment"}</Text>}
              </Pressable>
            </View>
          </View>
        ) : (
          <Pressable
            style={styles.addBtn}
            onPress={() => {
              setEditingId(null);
              setForm(EMPTY);
              setShowForm(true);
            }}
            accessibilityRole="button"
          >
            <Ionicons name="add-circle-outline" size={18} color={COLORS.primary} />
            <Text style={styles.addText}>Add buyer commitment</Text>
          </Pressable>
        )
      ) : null}
      {!canManage && !loading && !error ? <Text style={styles.footnote}>Only a farm manager can add or remove commitments.</Text> : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.background },
  header: { flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 16, paddingBottom: 14 },
  backButton: { width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center", backgroundColor: COLORS.cardBg },
  title: { flexShrink: 1, fontFamily: "Manrope_700Bold", fontSize: 32, color: COLORS.text },
  subtitle: { fontFamily: "Manrope_400Regular", fontSize: 13, color: COLORS.textSecondary, marginTop: 2 },
  summaryCard: { backgroundColor: COLORS.ink, borderRadius: 18, padding: 16, gap: 12, marginHorizontal: 16, marginBottom: 14, ...CARD_SHADOW },
  summaryHeader: { flexDirection: "row", alignItems: "center", gap: 10 },
  summaryTitle: { fontFamily: "Manrope_700Bold", fontSize: 16, color: COLORS.inkText },
  summaryDate: { fontFamily: "Manrope_400Regular", fontSize: 13, lineHeight: 18, color: COLORS.inkMuted, marginTop: 3 },
  shareButton: { flexDirection: "row", alignItems: "center", gap: 5, minHeight: 38, paddingHorizontal: 10, borderRadius: 10, backgroundColor: COLORS.white },
  shareButtonDisabled: { opacity: 0.55 },
  shareButtonText: { fontFamily: "Manrope_600SemiBold", fontSize: 12, color: COLORS.primary },
  noActiveCommitments: { fontFamily: "Manrope_400Regular", fontSize: 13, color: COLORS.inkMuted, paddingVertical: 4 },
  summaryTotals: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  summaryMetric: { width: "48%", minHeight: 56, justifyContent: "center", paddingHorizontal: 10, paddingVertical: 8, borderRadius: 12 },
  summaryExpected: { backgroundColor: COLORS.inkSoft },
  summarySold: { backgroundColor: COLORS.primary },
  summaryBooked: { backgroundColor: COLORS.amberDark },
  summaryRemaining: { backgroundColor: COLORS.inkSoft },
  summaryMetricLabel: { fontFamily: "Manrope_500Medium", fontSize: 13, color: COLORS.inkMuted },
  summaryMetricValue: { fontFamily: "Manrope_700Bold", fontSize: 14, color: COLORS.inkText, marginTop: 2 },
  summaryCommitmentList: { borderTopWidth: 1, borderTopColor: COLORS.inkLine },
  summaryCommitment: { borderBottomWidth: 1, borderBottomColor: COLORS.inkLine, paddingVertical: 10 },
  summaryCommitmentTitle: { fontFamily: "Manrope_700Bold", fontSize: 13, color: COLORS.inkText },
  summaryCommitmentCrop: { fontFamily: "Manrope_400Regular", fontSize: 13, color: COLORS.inkMuted, marginTop: 1 },
  summaryCommitmentMetrics: { flexDirection: "row", flexWrap: "wrap", columnGap: 10, rowGap: 4, marginTop: 7 },
  summaryCommitmentMetric: { width: "48%", fontFamily: "Manrope_500Medium", fontSize: 13, color: COLORS.inkText },
  summaryNotice: { flexDirection: "row", alignItems: "flex-start", gap: 6, padding: 9, borderRadius: 10, backgroundColor: COLORS.amberLight },
  summaryNoticeText: { flex: 1, fontFamily: "Manrope_500Medium", fontSize: 13, lineHeight: 18, color: COLORS.amberDark },
  notice: { flexDirection: "row", gap: 8, alignItems: "flex-start", marginHorizontal: 16, marginBottom: 12, padding: 12, borderRadius: 12, backgroundColor: COLORS.redLight },
  noticeText: { flex: 1, fontFamily: "Manrope_500Medium", fontSize: 13, lineHeight: 18, color: COLORS.red },
  empty: { alignItems: "center", gap: 8, marginHorizontal: 24, marginTop: 30 },
  emptyTitle: { fontFamily: "Manrope_700Bold", fontSize: 16, color: COLORS.text },
  emptyText: { fontFamily: "Manrope_400Regular", fontSize: 13, lineHeight: 19, color: COLORS.textSecondary, textAlign: "center" },
  card: { backgroundColor: COLORS.cardBg, borderRadius: 18, padding: 16, gap: 8, marginHorizontal: 16, marginBottom: 12, ...CARD_SHADOW },
  cardTop: { flexDirection: "row", alignItems: "flex-start", gap: 10 },
  cardTitle: { fontFamily: "Manrope_700Bold", fontSize: 17, color: COLORS.text },
  cardSub: { fontFamily: "Manrope_400Regular", fontSize: 13, lineHeight: 18, color: COLORS.textSecondary, marginTop: 2 },
  chip: { borderRadius: 12, paddingHorizontal: 10, paddingVertical: 4 },
  chipText: { fontFamily: "Manrope_600SemiBold", fontSize: 13 },
  track: { height: 8, borderRadius: 4, backgroundColor: COLORS.background, overflow: "hidden", marginTop: 4, flexDirection: "row" },
  fill: { height: 8, backgroundColor: COLORS.primary },
  bookedFill: { height: 8, backgroundColor: COLORS.amber },
  progressText: { fontFamily: "Manrope_600SemiBold", fontSize: 13, color: COLORS.text },
  progressMeta: { fontFamily: "Manrope_400Regular", fontSize: 12, color: COLORS.textSecondary },
  salesToggle: { minHeight: 40, flexDirection: "row", alignItems: "center", justifyContent: "space-between", borderTopWidth: 1, borderTopColor: COLORS.borderLight, paddingTop: 6, marginTop: 2 },
  salesToggleText: { fontFamily: "Manrope_600SemiBold", fontSize: 12, color: COLORS.textSecondary },
  salesList: { gap: 8 },
  noSalesText: { fontFamily: "Manrope_400Regular", fontSize: 12, color: COLORS.textMuted, paddingVertical: 6 },
  saleRow: { borderTopWidth: 1, borderTopColor: COLORS.borderLight, paddingTop: 9, gap: 8 },
  saleRowTop: { flexDirection: "row", alignItems: "center", gap: 10 },
  saleTitle: { fontFamily: "Manrope_600SemiBold", fontSize: 12, color: COLORS.text },
  saleMeta: { fontFamily: "Manrope_400Regular", fontSize: 13, lineHeight: 18, color: COLORS.textSecondary, marginTop: 2 },
  saleBucket: { borderRadius: 10, paddingHorizontal: 8, paddingVertical: 4 },
  saleBucketSold: { backgroundColor: COLORS.primarySurface },
  saleBucketBooked: { backgroundColor: COLORS.amberLight },
  saleBucketText: { fontFamily: "Manrope_600SemiBold", fontSize: 13 },
  saleBucketSoldText: { color: COLORS.primary },
  saleBucketBookedText: { color: COLORS.amberDark },
  ambiguityNotice: { flexDirection: "row", alignItems: "flex-start", gap: 6, padding: 9, borderRadius: 10, backgroundColor: COLORS.amberLight },
  ambiguityText: { flex: 1, fontFamily: "Manrope_500Medium", fontSize: 13, lineHeight: 18, color: COLORS.amberDark },
  manageActions: { flexDirection: "row", alignItems: "center", gap: 18, alignSelf: "flex-start" },
  manageAction: { flexDirection: "row", alignItems: "center", gap: 4, minHeight: 36, paddingVertical: 4 },
  editText: { fontFamily: "Manrope_600SemiBold", fontSize: 12, color: COLORS.primary },
  removeText: { fontFamily: "Manrope_600SemiBold", fontSize: 12, color: COLORS.red },
  footnote: { fontFamily: "Manrope_400Regular", fontSize: 12, lineHeight: 17, color: COLORS.textMuted, marginHorizontal: 20, marginBottom: 14 },
  addBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, marginHorizontal: 16, paddingVertical: 14, borderRadius: 14, borderWidth: 1, borderColor: COLORS.primary },
  addText: { fontFamily: "Manrope_600SemiBold", fontSize: 14, color: COLORS.primary },
  label: { fontFamily: "Manrope_600SemiBold", fontSize: 12, color: COLORS.textSecondary, marginTop: 4 },
  input: { fontFamily: "Manrope_500Medium", fontSize: 15, color: COLORS.text, borderWidth: 1, borderColor: COLORS.border, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, backgroundColor: COLORS.background },
  chipRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  pick: { paddingHorizontal: 14, paddingVertical: 7, borderRadius: 18, borderWidth: 1, borderColor: COLORS.border, backgroundColor: COLORS.background },
  pickActive: { backgroundColor: COLORS.primarySurface, borderColor: COLORS.primary },
  pickText: { fontFamily: "Manrope_600SemiBold", fontSize: 13, color: COLORS.textSecondary },
  pickTextActive: { color: COLORS.primary },
  dateRow: { flexDirection: "row", gap: 10 },
  actions: { flexDirection: "row", gap: 10, marginTop: 8 },
  cancelBtn: { flex: 1, alignItems: "center", paddingVertical: 12, borderRadius: 12, backgroundColor: COLORS.background },
  cancelText: { fontFamily: "Manrope_600SemiBold", fontSize: 14, color: COLORS.textSecondary },
  saveBtn: { flex: 2, alignItems: "center", paddingVertical: 12, borderRadius: 12, backgroundColor: COLORS.primary },
  saveText: { fontFamily: "Manrope_700Bold", fontSize: 14, color: COLORS.white },
});
