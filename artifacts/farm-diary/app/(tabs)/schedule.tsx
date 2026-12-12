import React, { useState, useCallback, useMemo } from "react";
import { BrandRow } from "@/components/BrandRow";
import { linkedCostsForActivity } from "@/lib/activity-costs";
import { confirmRemoveActivity } from "@/lib/confirm-remove-activity";
import { reportWriteError } from "@/lib/write-errors";
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  Pressable,
  Modal,
  ScrollView,
  Alert,
  Platform,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { router } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { useFarm } from "@/context/FarmContext";
import COLORS, { CARD_SHADOW } from "@/constants/colors";
import { PlannedActivity } from "@/constants/farmData";
import {
  ActivityLog,
  formatDate,
  formatKES,
  getDaysUntil,
  getSeasonBlockName,
  summarizeLabourEffectiveness,
} from "@/lib/storage";
import ActivityLogDetailModal from "@/components/ActivityLogDetailModal";
import { useSoilGuard } from "@/lib/use-soil-guard";
import { soilNoticesForProducts } from "@/lib/soil-guard";

type ActivityStatus = "completed" | "overdue" | "due-soon" | "upcoming";

function getStatus(activity: PlannedActivity, completedIds: string[]): ActivityStatus {
  if (completedIds.includes(activity.id)) return "completed";
  const daysUntil = getDaysUntil(activity.plannedDate);
  if (daysUntil < -3) return "overdue";
  if (daysUntil <= 3) return "due-soon";
  return "upcoming";
}

function StatusChip({ status }: { status: ActivityStatus }) {
  const config = {
    completed: { label: "Completed", bg: COLORS.primarySurface, color: COLORS.primary, icon: "checkmark-circle" as const },
    overdue: { label: "Overdue", bg: COLORS.redLight, color: COLORS.red, icon: "alert-circle" as const },
    "due-soon": { label: "Due Soon", bg: COLORS.amberLight, color: COLORS.amber, icon: "time-outline" as const },
    upcoming: { label: "Upcoming", bg: COLORS.borderLight, color: COLORS.textSecondary, icon: "calendar-outline" as const },
  }[status];

  return (
    <View style={[styles.statusChip, { backgroundColor: config.bg }]}>
      <Ionicons name={config.icon} size={11} color={config.color} />
      <Text style={[styles.statusChipText, { color: config.color }]}>{config.label}</Text>
    </View>
  );
}

function getTypeColor(type: string) {
  switch (type) {
    case "Spray": return { bg: COLORS.primarySurface, color: COLORS.primary };
    case "Herbicide": return { bg: COLORS.amberLight, color: COLORS.amber };
    case "Earthing Up + Fertilizer":
    case "Earthing Up": return { bg: COLORS.primarySurface, color: COLORS.teal };
    case "Harvest": return { bg: COLORS.primarySurface, color: COLORS.primaryLight };
    case "Observation": return { bg: COLORS.borderLight, color: COLORS.textSecondary };
    default: return { bg: COLORS.borderLight, color: COLORS.textSecondary };
  }
}

function ActivityCard({
  activity,
  status,
  onPress,
  onQuickDone,
  completing,
}: {
  activity: PlannedActivity;
  status: ActivityStatus;
  onPress: () => void;
  onQuickDone?: () => void;
  completing?: boolean;
}) {
  const typeColor = getTypeColor(activity.activityType);
  const daysUntil = getDaysUntil(activity.plannedDate);

  return (
    <Pressable style={({ pressed }) => [styles.activityCard, pressed && { opacity: 0.85 }]} onPress={onPress}>
      <View style={styles.timelineCol}>
        <View style={[styles.timelineDot, status === "completed" ? styles.dotCompleted : status === "overdue" ? styles.dotOverdue : status === "due-soon" ? styles.dotSoon : styles.dotUpcoming]} />
        <View style={styles.timelineLine} />
      </View>
      <View style={styles.cardBody}>
        <View style={styles.cardHeader}>
          <Text style={[styles.activityName, { flex: 1 }]} numberOfLines={2}>{activity.name}</Text>
          <StatusChip status={status} />
        </View>
        <Text style={[styles.dateValue, status === "overdue" && { color: COLORS.red }]} numberOfLines={2}>
          {activity.blockName} · {formatDate(activity.plannedDate)} · {daysUntil === 0 ? "Due today" : daysUntil < 0 ? `${Math.abs(daysUntil)} days late` : `${daysUntil} days left`}
        </Text>
        <View style={styles.cardFooter}>
          <Text style={styles.activityStage} numberOfLines={1}>{activity.activityType}</Text>
          {status !== "completed" && onQuickDone ? (
            <Pressable
              style={[styles.quickDoneBtn, completing && { opacity: 0.5 }]}
              onPress={(e) => { e.stopPropagation?.(); onQuickDone(); }}
              disabled={completing}
              hitSlop={6}
              accessibilityRole="button"
              accessibilityLabel={`Mark ${activity.name} done`}
            >
              <Ionicons name="checkmark" size={12} color={COLORS.primary} />
              <Text style={styles.quickDoneBtnText}>{completing ? "Saving…" : "Done"}</Text>
            </Pressable>
          ) : (
            <Ionicons name="chevron-forward" size={16} color={COLORS.textMuted} />
          )}
        </View>
      </View>
    </Pressable>
  );
}

function ActivityModal({ activity, status, onClose }: { activity: PlannedActivity; status: ActivityStatus; onClose: () => void }) {
  const { quickCompleteActivity, farmId } = useFarm();
  const soilGuard = useSoilGuard(farmId);
  const soilWarnings = soilNoticesForProducts(soilGuard, activity.plannedProducts.map((product) => product.name));
  const typeColor = getTypeColor(activity.activityType);
  const [completing, setCompleting] = React.useState(false);

  return (
    <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <View style={styles.modalContainer}>
        <View style={styles.modalHeader}>
          <View style={[styles.stageBadge, { backgroundColor: typeColor.bg }]}>
            <Text style={[styles.stageBadgeText, { color: typeColor.color }]}>{activity.activityType}</Text>
          </View>
          <Pressable onPress={onClose} style={styles.closeBtn} hitSlop={12}>
            <Ionicons name="close" size={22} color={COLORS.textSecondary} />
          </Pressable>
        </View>

        <ScrollView style={styles.modalScroll} showsVerticalScrollIndicator={false}>
          <Text style={styles.modalTitle}>{activity.name}</Text>
          <Text style={styles.modalStage}>{activity.stage}</Text>

          <View style={styles.modalDates}>
            <View style={styles.modalDateCard}>
              <Text style={styles.modalDateLabel}>{activity.blockName}</Text>
              <Text style={styles.modalDateValue}>{formatDate(activity.plannedDate)}</Text>
              <StatusChip status={status} />
            </View>
          </View>

          {activity.alert && (
            <View style={styles.alertBox}>
              <Ionicons name="warning" size={16} color={COLORS.amber} />
              <Text style={styles.alertBoxText}>{activity.alert}</Text>
            </View>
          )}
          {soilWarnings.map((warning) => (
            <View key={warning} style={styles.alertBox}>
              <Ionicons name="flask-outline" size={16} color={COLORS.amber} />
              <Text style={styles.alertBoxText}>{warning}</Text>
            </View>
          ))}

          <View style={styles.modalSection}>
            <Text style={styles.modalSectionTitle}>Purpose</Text>
            <Text style={styles.purposeText}>{activity.purpose}</Text>
          </View>

          {activity.plannedProducts.length > 0 && (
            <View style={styles.modalSection}>
              <Text style={styles.modalSectionTitle}>Products ({activity.plannedProducts.length})</Text>
              {activity.plannedProducts.map((product, idx) => (
                <View key={idx} style={styles.productRow}>
                  <View style={styles.productDot} />
                  <View style={styles.productInfo}>
                    <Text style={styles.productName}>{product.name}</Text>
                    <Text style={styles.productRate}>{product.rate} · {product.qty}</Text>
                  </View>
                  <Text style={styles.productPrice}>KES {product.unitPrice.toLocaleString()}</Text>
                </View>
              ))}
            </View>
          )}

          {activity.estimatedTotalCost > 0 && (
            <View style={styles.costSummary}>
              <Text style={styles.modalCostLabel}>Estimated Total</Text>
              <Text style={styles.modalCostValue}>{formatKES(activity.estimatedTotalCost)}</Text>
            </View>
          )}
        </ScrollView>

        <View style={styles.modalFooter}>
          {status !== "completed" && (
            <Pressable
              style={[styles.quickBtn, completing && { opacity: 0.6 }]}
              disabled={completing}
              onPress={() => {
                Alert.alert(
                  "Confirm Activity Done",
                  `Mark "${activity.name}" as completed with no costs recorded?`,
                  [
                    { text: "Cancel", style: "cancel" },
                    {
                      text: "Yes, Mark Done",
                      onPress: async () => {
                        setCompleting(true);
                        try {
                          await quickCompleteActivity(activity, null);
                          onClose();
                        } catch (e) {
                          reportWriteError(e, "Could not mark this activity done. Please try again.", "Error");
                        } finally {
                          setCompleting(false);
                        }
                      },
                    },
                  ]
                );
              }}
            >
              <Ionicons name="checkmark-done-outline" size={18} color={COLORS.primary} />
              <Text style={styles.quickBtnText}>{completing ? "Saving..." : "Mark Done — No Costs"}</Text>
            </Pressable>
          )}
          <Pressable
            style={[styles.logBtn, status === "completed" && { opacity: 0.6 }]}
            onPress={() => {
              onClose();
              router.push({ pathname: "/log-activity", params: { activityId: activity.id } });
            }}
          >
            <Ionicons name="clipboard-outline" size={18} color={COLORS.white} />
            <Text style={styles.logBtnText}>{status === "completed" ? "Log Again / Amend" : "Log With Costs"}</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

export default function ScheduleScreen() {
  const insets = useSafeAreaInsets();
  const { getCompletedActivityIds, activityLogs, removeActivityLog, currentSchedule, activeSeason, costs, quickCompleteActivity, removeCost, editCostEntry } = useFarm();
  const [selectedActivity, setSelectedActivity] = useState<PlannedActivity | null>(null);
  const [selectedLog, setSelectedLog] = useState<ActivityLog | null>(null);
  const [completingId, setCompletingId] = useState<string | null>(null);
  const [showCatchUp, setShowCatchUp] = useState(false);
  const [showDone, setShowDone] = useState(false);

  const completedIds = getCompletedActivityIds();
  const topPadding = Platform.OS === "web" ? 67 : insets.top;
  const bottomPadding = Platform.OS === "web" ? 34 : 0;

  const data = useMemo(
    () => currentSchedule.map((activity) => ({ ...activity, status: getStatus(activity, completedIds) })),
    [currentSchedule, completedIds]
  );
  const seasonLogs = useMemo(
    () => activityLogs.filter((log) => log.season_id === activeSeason?.id),
    [activityLogs, activeSeason?.id],
  );
  const labourSummary = useMemo(
    () => summarizeLabourEffectiveness(seasonLogs),
    [seasonLogs],
  );
  const recentLogs = useMemo(
    () => [...seasonLogs]
      .sort((a, b) => new Date(b.actual_date).getTime() - new Date(a.actual_date).getTime())
      .slice(0, 5),
    [seasonLogs],
  );

  // Current and coming-up work first. Long-overdue and finished tasks sit in collapsed groups.
  const activeItems = data.filter((item) => item.status === "upcoming" || item.status === "due-soon");
  const catchUp = data.filter((item) => item.status === "overdue");
  const doneItems = data.filter((item) => item.status === "completed");
  const prePlantingCosts = costs.filter((cost) => cost.season_id === activeSeason?.id && cost.is_pre_planting);
  const prePlantingTotal = prePlantingCosts.reduce((sum, cost) => sum + cost.amount_kes, 0);

  const handleQuickDone = useCallback(async (item: typeof data[0]) => {
    setCompletingId(item.id);
    try {
      await quickCompleteActivity(item, item.blockId);
    } catch (e) {
      reportWriteError(e, "Could not mark this activity done. Please try again.", "Error");
    } finally {
      setCompletingId(null);
    }
  }, [quickCompleteActivity]);

  const renderItem = useCallback(
    ({ item }: { item: typeof data[0] }) => (
      <ActivityCard
        activity={item}
        status={item.status}
        completing={completingId === item.id}
        onQuickDone={item.status !== "completed" ? () => handleQuickDone(item) : undefined}
        onPress={() => {
          if (item.status === "completed") {
            const log = [...activityLogs]
              .filter((l) => l.schedule_activity_id === item.id)
              .sort((a, b) => new Date(b.actual_date).getTime() - new Date(a.actual_date).getTime())[0];
            if (log) {
              setSelectedLog(log);
              return;
            }
          }
          setSelectedActivity(item);
        }}
      />
    ),
    [activityLogs, completingId, handleQuickDone]
  );

  return (
    <View style={[styles.container, { paddingTop: topPadding }]}>
      <View style={styles.headerContainer}>
        <BrandRow />
        <Text style={styles.screenTitle}>Schedule</Text>
        <Text style={styles.screenSubtitle}>{activeSeason?.season_name || "Season"} — {currentSchedule.length} activities</Text>
      </View>

      <FlatList
        data={activeItems}
        keyExtractor={(item) => item.id}
        renderItem={renderItem}
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: bottomPadding + 100, gap: 10 }}
        showsVerticalScrollIndicator={false}
        ListEmptyComponent={<Text style={styles.recentWorkEmpty}>Nothing is due right now.</Text>}
        ListFooterComponent={
          <View>
            {catchUp.length > 0 ? (
              <View style={styles.groupBox}>
                <Pressable style={styles.groupHeader} onPress={() => setShowCatchUp((open) => !open)} accessibilityRole="button" testID="schedule-catch-up">
                  <Ionicons name="time-outline" size={18} color={COLORS.amber} />
                  <Text style={styles.groupTitle}>Needs catch-up ({catchUp.length})</Text>
                  <Ionicons name={showCatchUp ? "chevron-up" : "chevron-down"} size={18} color={COLORS.textMuted} />
                </Pressable>
                {showCatchUp ? catchUp.map((item) => <View key={item.id} style={{ marginTop: 10 }}>{renderItem({ item })}</View>) : null}
              </View>
            ) : null}
            {doneItems.length > 0 ? (
              <View style={styles.groupBox}>
                <Pressable style={styles.groupHeader} onPress={() => setShowDone((open) => !open)} accessibilityRole="button">
                  <Ionicons name="checkmark-circle-outline" size={18} color={COLORS.primary} />
                  <Text style={styles.groupTitle}>Done ({doneItems.length})</Text>
                  <Ionicons name={showDone ? "chevron-up" : "chevron-down"} size={18} color={COLORS.textMuted} />
                </Pressable>
                {showDone ? doneItems.map((item) => <View key={item.id} style={{ marginTop: 10 }}>{renderItem({ item })}</View>) : null}
              </View>
            ) : null}
            <View style={{ marginHorizontal: -16, marginTop: 12 }}>
      <View style={styles.labourSummaryCard}>
        <View style={styles.labourSummaryHeader}>
          <View>
            <Text style={styles.labourSummaryTitle}>Labour effectiveness</Text>
            <Text style={styles.labourSummarySubtitle}>
              {labourSummary.records} field {labourSummary.records === 1 ? "record" : "records"}
            </Text>
          </View>
          <Ionicons name="people-outline" size={20} color={COLORS.primary} />
        </View>
        <View style={styles.labourMetricsRow}>
          <View style={styles.labourMetric}>
            <Text style={styles.labourMetricValue}>{labourSummary.workerDays.toFixed(1)}</Text>
            <Text style={styles.labourMetricLabel}>worker-days</Text>
          </View>
          <View style={styles.labourMetric}>
            <Text style={styles.labourMetricValue}>{formatKES(labourSummary.labourCost)}</Text>
            <Text style={styles.labourMetricLabel}>labour cost</Text>
          </View>
          {labourSummary.groups.length > 0 ? (
            <View style={styles.labourMetric}>
              <Text style={styles.labourMetricValue}>
                {labourSummary.groups[0].quantityPerWorkerDay.toFixed(1)} {labourSummary.groups[0].unit}
              </Text>
              <Text style={styles.labourMetricLabel}>per worker-day</Text>
            </View>
          ) : null}
        </View>
        {labourSummary.groups.length > 0 ? (
          <View style={styles.productivityList}>
            {labourSummary.groups.slice(0, 3).map((group) => (
              <View key={`${group.category}-${group.unit}`} style={styles.productivityRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.productivityCategory}>{group.category}</Text>
                  <Text style={styles.productivityMeta}>{group.records} measured {group.records === 1 ? "record" : "records"}</Text>
                </View>
                <Text style={styles.productivityRate}>
                  {group.quantityPerWorkerDay.toFixed(2)} {group.unit}/worker-day
                </Text>
              </View>
            ))}
          </View>
        ) : (
          <>
          <Text style={styles.labourSummaryHint}>
            Record workers, days, and completed quantity to see output per worker-day.
          </Text>
          <Pressable
            style={styles.labourLogButton}
            onPress={() => router.push("/log-activity")}
            accessibilityRole="button"
            testID="schedule-log-work"
          >
            <Ionicons name="add-circle-outline" size={18} color={COLORS.white} />
            <Text style={styles.labourLogButtonText}>Log work and output</Text>
          </Pressable>
          </>
        )}
        {labourSummary.namedWorkers.length > 0 ? (
          <View style={styles.namedWorkerList}>
            <Text style={styles.namedWorkerTitle}>Named worker-days</Text>
            {labourSummary.namedWorkers.slice(0, 3).map((worker) => (
              <View key={worker.name.toLocaleLowerCase()} style={styles.productivityRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.productivityCategory}>{worker.name}</Text>
                  <Text style={styles.productivityMeta}>
                    {worker.records} work {worker.records === 1 ? "record" : "records"}
                  </Text>
                </View>
                <Text style={styles.productivityRate}>{worker.workerDays.toFixed(1)} days</Text>
              </View>
            ))}
          </View>
        ) : null}
      </View>

      {activeSeason && (
        <View style={styles.costSummaryCard}>
          <View style={styles.costSummaryHeader}>
            <View>
              <Text style={styles.costSummaryLabel}>Pre-Planting Costs</Text>
              <Text style={styles.costSummaryTitle}>{formatKES(prePlantingTotal)}</Text>
            </View>
            <View style={styles.costSummaryBadge}>
              <Text style={styles.costSummaryBadgeText}>{prePlantingCosts.length} items</Text>
            </View>
          </View>
          {prePlantingCosts.length > 0 ? (
            <View style={styles.costSummaryList}>
              {prePlantingCosts.slice(0, 3).map((cost) => (
                <View key={cost.id} style={styles.costSummaryRow}>
                  <Text style={styles.costSummaryRowText} numberOfLines={1}>{cost.description}</Text>
                  <Text style={styles.costSummaryRowValue}>{formatKES(cost.amount_kes)}</Text>
                </View>
              ))}
              {prePlantingCosts.length > 3 && (
                <Text style={styles.costSummaryMore}>+{prePlantingCosts.length - 3} more items</Text>
              )}
            </View>
          ) : (
            <Text style={styles.costSummaryEmpty}>No pre-planting costs saved yet.</Text>
          )}
        </View>
      )}

            </View>
          <View style={styles.recentWorkSection}>
            <Text style={styles.recentWorkTitle}>Recent field work</Text>
            {recentLogs.length > 0 ? recentLogs.map((log) => (
              <Pressable
                key={log.id}
                style={styles.recentWorkRow}
                onPress={() => setSelectedLog(log)}
              >
                <View style={styles.recentWorkIcon}>
                  <Ionicons name="leaf-outline" size={16} color={COLORS.primary} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.recentWorkName} numberOfLines={1}>{log.activity_name}</Text>
                  <Text style={styles.recentWorkMeta}>
                    {getSeasonBlockName(activeSeason, log.section_id)} · {formatDate(log.actual_date)}
                    {log.worker_names ? ` · ${log.worker_names}` : ""}
                  </Text>
                </View>
                <Ionicons name="chevron-forward" size={16} color={COLORS.textMuted} />
              </Pressable>
            )) : (
              <Text style={styles.recentWorkEmpty}>Logged farm operations will appear here.</Text>
            )}
          </View>
          </View>
        }
      />

      {selectedActivity && (
        <ActivityModal
          activity={selectedActivity}
          status={getStatus(selectedActivity, completedIds)}
          onClose={() => setSelectedActivity(null)}
        />
      )}

      {selectedLog && (
        <ActivityLogDetailModal
          log={selectedLog}
          onClose={() => setSelectedLog(null)}
          onDelete={() => confirmRemoveActivity({
            log: selectedLog,
            linkedCosts: linkedCostsForActivity(selectedLog.id, costs),
            removeActivityLog, removeCost, editCostEntry,
            onRemoved: () => setSelectedLog(null),
          })}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.background },
  headerContainer: { paddingHorizontal: 16, paddingBottom: 12, paddingTop: 8, gap: 2 },
  screenTitle: {
    fontFamily: "Manrope_600SemiBold",
    fontSize: 32,
    letterSpacing: -0.5,
    color: COLORS.text,
  },
  screenSubtitle: {
    fontFamily: "Manrope_400Regular",
    fontSize: 15,
    color: COLORS.textSecondary,
  },
  upcomingStrip: {
    marginHorizontal: 16,
    marginBottom: 10,
    backgroundColor: COLORS.cardBg,
    borderRadius: 20,
    padding: 14,
    gap: 10,
    ...CARD_SHADOW,
  },
  upcomingHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  upcomingTitle: {
    fontFamily: "Manrope_700Bold",
    fontSize: 14,
    color: COLORS.textSecondary,
    textTransform: "uppercase",
    letterSpacing: 0.5,
  },
  upcomingCount: {
    fontFamily: "Manrope_700Bold",
    fontSize: 14,
    color: COLORS.primary,
  },
  upcomingCard: { backgroundColor: COLORS.primarySurface, borderRadius: 12, padding: 12, gap: 4 },
  upcomingTop: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 10 },
  upcomingName: {
    flex: 1,
    fontFamily: "Manrope_700Bold",
    fontSize: 15,
    color: COLORS.text,
  },
  upcomingDate: {
    fontFamily: "Manrope_400Regular",
    fontSize: 13,
    color: COLORS.textSecondary,
  },
  costSummaryCard: {
    marginHorizontal: 16,
    marginBottom: 10,
    backgroundColor: COLORS.cardBg,
    borderRadius: 20,
    padding: 14,
    gap: 10,
    ...CARD_SHADOW,
  },
  costSummaryHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", gap: 12 },
  costSummaryLabel: {
    fontFamily: "Manrope_700Bold",
    fontSize: 13,
    color: COLORS.textSecondary,
    textTransform: "uppercase",
    letterSpacing: 0.5,
  },
  costSummaryTitle: { fontFamily: "Manrope_700Bold", fontSize: 22, color: COLORS.text, marginTop: 2 },
  costSummaryBadge: { backgroundColor: COLORS.primarySurface, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 5 },
  costSummaryBadgeText: {
    fontFamily: "Manrope_600SemiBold",
    fontSize: 12,
    color: COLORS.primary,
  },
  costSummaryList: { gap: 8 },
  costSummaryRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 12 },
  costSummaryRowText: {
    flex: 1,
    fontFamily: "Manrope_400Regular",
    fontSize: 13,
    color: COLORS.textSecondary,
  },
  costSummaryRowValue: {
    fontFamily: "Manrope_700Bold",
    fontSize: 13,
    color: COLORS.text,
  },
  costSummaryMore: {
    fontFamily: "Manrope_600SemiBold",
    fontSize: 12,
    color: COLORS.primary,
  },
  costSummaryEmpty: {
    fontFamily: "Manrope_400Regular",
    fontSize: 13,
    color: COLORS.textMuted,
  },
  labourSummaryCard: {
    marginHorizontal: 16,
    marginBottom: 10,
    backgroundColor: COLORS.cardBg,
    borderRadius: 20,
    padding: 14,
    gap: 10,
    ...CARD_SHADOW,
  },
  labourSummaryHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  labourSummaryTitle: {
    fontFamily: "Manrope_700Bold",
    fontSize: 15,
    color: COLORS.text,
  },
  labourSummarySubtitle: {
    fontFamily: "Manrope_400Regular",
    fontSize: 12,
    color: COLORS.textSecondary,
    marginTop: 2,
  },
  labourMetricsRow: { flexDirection: "row", gap: 10 },
  labourMetric: { flex: 1, backgroundColor: COLORS.primarySurface, borderRadius: 10, padding: 10 },
  labourMetricValue: {
    fontFamily: "Manrope_700Bold",
    fontSize: 17,
    color: COLORS.primary,
  },
  labourMetricLabel: {
    fontFamily: "Manrope_500Medium",
    fontSize: 12,
    color: COLORS.textSecondary,
    marginTop: 2,
  },
  productivityList: { gap: 8 },
  namedWorkerList: { marginTop: 12, paddingTop: 10, borderTopWidth: 1, borderTopColor: COLORS.borderLight, gap: 7 },
  namedWorkerTitle: { fontFamily: "Manrope_700Bold", fontSize: 12, color: COLORS.textSecondary },
  productivityRow: { flexDirection: "row", alignItems: "center", gap: 10, borderTopWidth: 1, borderTopColor: COLORS.borderLight, paddingTop: 8 },
  productivityCategory: {
    fontFamily: "Manrope_600SemiBold",
    fontSize: 13,
    color: COLORS.text,
  },
  productivityMeta: {
    fontFamily: "Manrope_400Regular",
    fontSize: 12,
    color: COLORS.textMuted,
    marginTop: 2,
  },
  productivityRate: {
    fontFamily: "Manrope_700Bold",
    fontSize: 12,
    color: COLORS.primary,
    textAlign: "right",
  },
  labourSummaryHint: {
    fontFamily: "Manrope_400Regular",
    fontSize: 12,
    color: COLORS.textSecondary,
    lineHeight: 16,
  },
  recentWorkSection: { paddingTop: 16, gap: 8 },
  recentWorkTitle: {
    fontFamily: "Manrope_700Bold",
    fontSize: 17,
    color: COLORS.text,
    marginBottom: 2,
  },
  recentWorkRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    backgroundColor: COLORS.cardBg,
    borderRadius: 20,
    padding: 12,
    ...CARD_SHADOW,
  },
  recentWorkIcon: { width: 32, height: 32, borderRadius: 16, backgroundColor: COLORS.primarySurface, alignItems: "center", justifyContent: "center" },
  recentWorkName: {
    fontFamily: "Manrope_600SemiBold",
    fontSize: 13,
    color: COLORS.text,
  },
  recentWorkMeta: {
    fontFamily: "Manrope_400Regular",
    fontSize: 12,
    color: COLORS.textSecondary,
    marginTop: 3,
  },
  recentWorkEmpty: {
    fontFamily: "Manrope_400Regular",
    fontSize: 13,
    color: COLORS.textMuted,
    paddingVertical: 8,
  },
  legend: { flexDirection: "row", paddingHorizontal: 16, paddingBottom: 12, gap: 16, flexWrap: "wrap" },
  legendItem: { flexDirection: "row", alignItems: "center", gap: 5 },
  legendDot: { width: 7, height: 7, borderRadius: 4 },
  legendLabel: {
    fontFamily: "Manrope_400Regular",
    fontSize: 12,
    color: COLORS.textSecondary,
  },
  activityCard: {
    flexDirection: "row",
    gap: 12,
    marginHorizontal: 16,
    backgroundColor: COLORS.cardBg,
    borderRadius: 20,
    padding: 14,
    ...CARD_SHADOW,
  },
  timelineCol: { width: 12, alignItems: "center" },
  timelineDot: { width: 10, height: 10, borderRadius: 5, marginTop: 3 },
  dotCompleted: { backgroundColor: COLORS.primary },
  dotOverdue: { backgroundColor: COLORS.red },
  dotSoon: { backgroundColor: COLORS.amber },
  dotUpcoming: { backgroundColor: COLORS.textMuted },
  timelineLine: { flex: 1, width: 2, backgroundColor: COLORS.borderLight, marginTop: 6, borderRadius: 1 },
  cardBody: { flex: 1, gap: 6 },
  groupBox: { marginTop: 8 },
  groupHeader: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: 44, paddingHorizontal: 4 },
  groupTitle: { flex: 1, fontFamily: "Manrope_700Bold", fontSize: 15, color: COLORS.text },
  labourLogButton: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, minHeight: 46, borderRadius: 12, backgroundColor: COLORS.primary, marginTop: 8 },
  labourLogButtonText: { fontFamily: "Manrope_700Bold", fontSize: 14, color: COLORS.white },
  cardHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", gap: 10 },
  stageBadge: { alignSelf: "flex-start", paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6 },
  stageBadgeText: {
    fontFamily: "Manrope_600SemiBold",
    fontSize: 12,
    letterSpacing: 0.3,
  },
  activityName: {
    fontFamily: "Manrope_600SemiBold",
    fontSize: 15,
    color: COLORS.text,
    lineHeight: 20,
  },
  quickDoneBtn: { flexDirection: "row", alignItems: "center", gap: 4, backgroundColor: COLORS.primarySurface, borderRadius: 8, paddingHorizontal: 9, paddingVertical: 5 },
  quickDoneBtnText: {
    fontFamily: "Manrope_600SemiBold",
    fontSize: 12,
    color: COLORS.primary,
  },
  activityStage: {
    fontFamily: "Manrope_400Regular",
    fontSize: 12,
    color: COLORS.textSecondary,
  },
  datesRow: { gap: 2 },
  dateValue: {
    fontFamily: "Manrope_400Regular",
    fontSize: 12,
    color: COLORS.textSecondary,
  },
  cardFooter: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  dueText: {
    fontFamily: "Manrope_600SemiBold",
    fontSize: 13,
  },
  statusChip: { flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6 },
  statusChipText: {
    fontFamily: "Manrope_600SemiBold",
    fontSize: 12,
    letterSpacing: 0.3,
  },
  modalContainer: { flex: 1, backgroundColor: COLORS.cardBg },
  modalHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", padding: 16, paddingTop: 20, borderBottomWidth: 1, borderBottomColor: COLORS.borderLight },
  closeBtn: { width: 36, height: 36, borderRadius: 18, backgroundColor: COLORS.borderLight, alignItems: "center", justifyContent: "center" },
  modalScroll: { flex: 1, padding: 16 },
  modalTitle: { fontFamily: "Manrope_700Bold", fontSize: 22, color: COLORS.text, letterSpacing: -0.3, marginBottom: 4 },
  modalStage: {
    fontFamily: "Manrope_400Regular",
    fontSize: 15,
    color: COLORS.textSecondary,
    marginBottom: 16,
  },
  modalDates: { flexDirection: "row", gap: 10, marginBottom: 16 },
  modalDateCard: { flex: 1, backgroundColor: COLORS.borderLight, borderRadius: 12, padding: 12, gap: 6 },
  modalDateLabel: {
    fontFamily: "Manrope_600SemiBold",
    fontSize: 12,
    color: COLORS.textMuted,
    textTransform: "uppercase",
    letterSpacing: 0.5,
  },
  modalDateValue: {
    fontFamily: "Manrope_700Bold",
    fontSize: 15,
    color: COLORS.text,
  },
  alertBox: { flexDirection: "row", gap: 10, alignItems: "flex-start", backgroundColor: COLORS.amberLight, borderRadius: 10, padding: 12, marginBottom: 16 },
  alertBoxText: {
    flex: 1,
    fontFamily: "Manrope_500Medium",
    fontSize: 14,
    color: COLORS.amberDark,
    lineHeight: 19,
  },
  modalSection: { marginBottom: 20, gap: 10 },
  modalSectionTitle: {
    fontFamily: "Manrope_700Bold",
    fontSize: 14,
    color: COLORS.textSecondary,
    textTransform: "uppercase",
    letterSpacing: 0.5,
  },
  purposeText: {
    fontFamily: "Manrope_400Regular",
    fontSize: 15,
    color: COLORS.text,
    lineHeight: 21,
  },
  productRow: { flexDirection: "row", alignItems: "flex-start", gap: 10, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: COLORS.borderLight },
  productDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: COLORS.primary, marginTop: 5 },
  productInfo: { flex: 1, gap: 2 },
  productName: {
    fontFamily: "Manrope_600SemiBold",
    fontSize: 14,
    color: COLORS.text,
  },
  productRate: {
    fontFamily: "Manrope_400Regular",
    fontSize: 12,
    color: COLORS.textSecondary,
  },
  productPrice: {
    fontFamily: "Manrope_600SemiBold",
    fontSize: 13,
    color: COLORS.text,
  },
  costSummary: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", backgroundColor: COLORS.primarySurface, borderRadius: 10, padding: 14, marginBottom: 20 },
  modalCostLabel: {
    fontFamily: "Manrope_600SemiBold",
    fontSize: 15,
    color: COLORS.primary,
  },
  modalCostValue: {
    fontFamily: "Manrope_700Bold",
    fontSize: 17,
    color: COLORS.primary,
  },
  modalFooter: { padding: 16, paddingBottom: 34, borderTopWidth: 1, borderTopColor: COLORS.borderLight, gap: 10 },
  quickBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, backgroundColor: COLORS.primarySurface, borderWidth: 1.5, borderColor: COLORS.primaryLight, borderRadius: 14, paddingVertical: 14 },
  quickBtnText: {
    fontFamily: "Manrope_600SemiBold",
    fontSize: 16,
    color: COLORS.primary,
  },
  logBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, backgroundColor: COLORS.primary, borderRadius: 14, paddingVertical: 16 },
  logBtnText: {
    fontFamily: "Manrope_600SemiBold",
    fontSize: 17,
    color: COLORS.white,
  }});