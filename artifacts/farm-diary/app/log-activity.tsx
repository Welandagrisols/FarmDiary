import React, { useState, useCallback, useRef, useEffect } from "react";
import { activityLinksAvailable } from "@/lib/activity-links";
import { buildInputCost, buildLabourCost, laborSubcategory, type CostContext } from "@/lib/activity-costs";
import { savePendingRecords } from "@/lib/save-pending-records";
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  Pressable,
  TextInput,
  Alert,
  BackHandler,
  Platform,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { router, useLocalSearchParams } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { useFarm } from "@/context/FarmContext";
import COLORS from "@/constants/colors";
import { INVENTORY_MASTER, SEASON_SEED } from "@/constants/farmData";
import { resolveInputSubcategory } from "@/lib/cost-subcategory";
import { formatKES, getSeasonBlocks, getSeasonBlockName, isPrePlanting } from "@/lib/storage";
import type { CostEntry, FarmWorker, HarvestRecord } from "@/lib/storage";
import { KeyboardAwareScrollViewCompat } from "@/components/KeyboardAwareScrollViewCompat";
import WorkerPicker from "@/components/WorkerPicker";
import IrrigationFields from "@/components/IrrigationFields";
import { composeNotes, emptyIrrigation, hasIrrigationDetails, irrigationLine, validateIrrigation } from "@/lib/irrigation";
import type { IrrigationInput } from "@/lib/irrigation";
import { getFarmWorkers } from "@/lib/supabase-storage";
import { getFarmRole, type FarmRole } from "@/lib/sales-storage";
import { canManageLabourCosts as roleCanManageLabourCosts } from "@/lib/labour-access";
import { loadLastDailyRate, saveLastDailyRate } from "@/lib/labour-defaults";
import { blockCropTemplate } from "@/lib/season-crops";
import * as Haptics from "expo-haptics";

const WEATHER_OPTIONS = ["Sunny", "Cloudy", "Light Rain", "Heavy Rain"];
const OPERATION_CATEGORIES = [
  { id: "irrigation", label: "Watering", icon: "water-outline" as const },
  { id: "weeding", label: "Weeding", icon: "leaf-outline" as const },
  { id: "land_preparation", label: "Land preparation", icon: "construct-outline" as const },
  { id: "harvesting", label: "Harvesting", icon: "basket-outline" as const },
  { id: "pest_disease_control", label: "Spraying", icon: "bug-outline" as const },
  { id: "scouting", label: "Crop check", icon: "search-outline" as const },
  { id: "other", label: "Other", icon: "ellipsis-horizontal-outline" as const },
];

// Fertilizer (soil top-dressing) has no category of its own, so it is saved as "other" with this name.
// Spray covers pesticide, fungicide and foliar feed.
const FERTILIZER_NAME = "Top-dressing / Fertilizer";
type QuickChip = { key: string; label: string; hint?: string; category: string; name?: string; icon: React.ComponentProps<typeof Ionicons>["name"] };
const QUICK_PRIMARY_CHIPS: QuickChip[] = [
  { key: "spray", label: "Spray", hint: "Pesticide, fungicide, foliar", category: "pest_disease_control", icon: "bug-outline" },
  { key: "fertilizer", label: "Fertilizer", hint: "Top-dressing", category: "other", name: FERTILIZER_NAME, icon: "nutrition-outline" },
  { key: "weeding", label: "Weeding", category: "weeding", icon: "leaf-outline" },
  { key: "irrigation", label: "Watering", category: "irrigation", icon: "water-outline" },
  { key: "harvest", label: "Harvest", category: "harvesting", icon: "basket-outline" },
];
const QUICK_MORE_CHIPS: QuickChip[] = [
  { key: "scouting", label: "Crop check", category: "scouting", icon: "search-outline" },
  { key: "land", label: "Land preparation", category: "land_preparation", icon: "construct-outline" },
  { key: "other", label: "Other", category: "other", icon: "ellipsis-horizontal-outline" },
];
const HARVEST_UNITS = ["kg", "crates", "bags"];

interface ProductRow {
  name: string;
  isDeviation: boolean;
  actualProduct: string;
  deviationReason: string;
  qty: string;
  unit: string;
  unitPrice: string;
}

interface OtherCostRow {
  typeKey: string;
  category: string;
  subcategory: string;
  description: string;
  amount: string;
  waterContainers?: string;
  waterPricePerContainer?: string;
}

const OTHER_COST_TYPES: { key: string; label: string; category: string; subcategory: string }[] = [
  { key: "boda", label: "Motorcycle / Boda", category: "Facilitation", subcategory: "Motorcycle / Boda Hire" },
  { key: "matatu", label: "Matatu / Bus / Taxi", category: "Facilitation", subcategory: "Matatu / Bus / Taxi Fare" },
  { key: "car", label: "Vehicle / Car Hire", category: "Facilitation", subcategory: "Vehicle / Car Hire" },
  { key: "fuel", label: "Fuel", category: "Facilitation", subcategory: "Fuel — Manager / Supervisor Trip" },
  { key: "accommodation", label: "Accommodation", category: "Facilitation", subcategory: "Accommodation — Overnight Stay" },
  { key: "meals", label: "Meals / Food", category: "Facilitation", subcategory: "Meals / Food / Per Diem" },
  { key: "airtime", label: "Airtime / Data", category: "Facilitation", subcategory: "Mobile / Communication / Airtime" },
  { key: "agronomist", label: "Agronomist Fee", category: "Facilitation", subcategory: "Agronomist / Consultant Fee" },
  { key: "professional", label: "Professional Fee", category: "Facilitation", subcategory: "Professional Service Fee (Accountant / Legal)" },
  { key: "token_neighbour", label: "Token — Neighbour", category: "Community & Goodwill", subcategory: "Token of Appreciation — Neighbour" },
  { key: "token_leader", label: "Token — Leader", category: "Community & Goodwill", subcategory: "Token of Appreciation — Community Leader" },
  { key: "community", label: "Community Gift", category: "Community & Goodwill", subcategory: "Community / Harambee Contribution" },
  { key: "security", label: "Local Security", category: "Community & Goodwill", subcategory: "Local Security Contribution" },
  { key: "equipment", label: "Equipment Hire", category: "Equipment", subcategory: "Tractor Hire — Other" },
  { key: "packaging", label: "Packaging / Bags", category: "Logistics", subcategory: "Packaging / Bags" },
  { key: "water", label: "Water (Spraying)", category: "Inputs", subcategory: "Other Agrochemical" },
  { key: "other", label: "Other", category: "Overhead", subcategory: "Other Overhead" },
];

const localDateKey = (date: Date) => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
};

export default function LogActivityScreen() {
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ activityId?: string; type?: string; blockId?: string }>();
  const { logActivity, addCostEntry, addHarvestEntry, activeFarm, activeSeason, currentSchedule, farmId, inventory } = useFarm();
  const seasonBlocks = getSeasonBlocks(activeSeason);

  const preSelected = params.activityId
    ? currentSchedule.find((a) => a.id === params.activityId)
    : null;

  // Opened from a one-tap chip on the Log tab or Home (?type=spray&blockId=…).
  const startChip = !preSelected
    ? [...QUICK_PRIMARY_CHIPS, ...QUICK_MORE_CHIPS].find((chip) => chip.key === params.type)
    : undefined;
  const startBlockId = !preSelected && params.blockId && seasonBlocks.some((block) => block.id === params.blockId)
    ? params.blockId
    : null;

  const [step, setStep] = useState(1);
  const [showFullDetails, setShowFullDetails] = useState(false);
  const [showQuickDetails, setShowQuickDetails] = useState(Boolean(preSelected?.plannedProducts.length) || ["spray", "fertilizer", "irrigation"].includes(startChip?.key ?? ""));
  const [showQuickMaterials, setShowQuickMaterials] = useState(startChip?.key === "fertilizer");
  const [showQuickCosts, setShowQuickCosts] = useState(false);
  const [activityType, setActivityType] = useState<"planned" | "other" | "historical">(preSelected ? "planned" : "other");
  const [selectedActivityId, setSelectedActivityId] = useState<string>(preSelected?.id ?? "");
  const [customActivityName, setCustomActivityName] = useState(startChip?.name ?? "");
  const [operationCategory, setOperationCategory] = useState(startChip?.category ?? "other");
  const [selectedBlockId, setSelectedBlockId] = useState<string | null>(
    preSelected?.blockId ?? startBlockId ?? (seasonBlocks.length === 1 ? seasonBlocks[0].id : null),
  );
  const [blockSelectionMade, setBlockSelectionMade] = useState(
    Boolean(preSelected) || Boolean(startBlockId) || seasonBlocks.length <= 1,
  );
  const [date, setDate] = useState(() => localDateKey(new Date()));
  const [showCustomDateInput, setShowCustomDateInput] = useState(false);
  const [weather, setWeather] = useState("");
  const [products, setProducts] = useState<ProductRow[]>(() => {
    if (preSelected) {
      return preSelected.plannedProducts.map((p) => ({
        name: p.name,
        isDeviation: false,
        actualProduct: "",
        deviationReason: "",
        qty: "",
        unit: p.unit,
        unitPrice: p.unitPrice.toString(),
      }));
    }
    return [];
  });
  const [numWorkers, setNumWorkers] = useState("");
  const [workers, setWorkers] = useState<FarmWorker[]>([]);
  const [workersLoading, setWorkersLoading] = useState(false);
  const [selectedWorkerIds, setSelectedWorkerIds] = useState<string[]>([]);
  const [farmRole, setFarmRole] = useState<FarmRole>("none");
  const [dailyRate, setDailyRate] = useState("");
  const [rateTouched, setRateTouched] = useState(false);
  const [leadWorkerId, setLeadWorkerId] = useState<string | null>(null);
  const [kgPerUnit, setKgPerUnit] = useState("");
  const [shift, setShift] = useState<"full" | "half" | "hours" | null>(null);
  const [hoursEach, setHoursEach] = useState("");
  const [showCostOverride, setShowCostOverride] = useState(false);
  const [daysWorked, setDaysWorked] = useState("");
  const [workQuantity, setWorkQuantity] = useState("");
  const [workUnit, setWorkUnit] = useState(startChip?.key === "harvest" ? "kg" : "");
  const [laborMode, setLaborMode] = useState<"per_day" | "per_acre" | "per_pump">("per_day");
  const [acresWorked, setAcresWorked] = useState("");
  const [ratePerAcre, setRatePerAcre] = useState("");
  const [numPumps, setNumPumps] = useState("");
  const [ratePerPump, setRatePerPump] = useState("");
  const [totalLaborCostInput, setTotalLaborCostInput] = useState("");
  const [otherCosts, setOtherCosts] = useState<OtherCostRow[]>([]);
  const [notes, setNotes] = useState("");
  const [irrigation, setIrrigation] = useState<IrrigationInput>(() => emptyIrrigation());
  const [submitting, setSubmitting] = useState(false);
  const [partialSavePending, setPartialSavePending] = useState(false);
  const pendingActivityIdRef = useRef<string | null>(null);
  const pendingHarvestRef = useRef<Omit<HarvestRecord, "id" | "created_at"> | null>(null);
  const harvestSavedRef = useRef(false);
  const pendingCostEntriesRef = useRef<Omit<CostEntry, "id" | "created_at">[] | null>(null);
  const completedCostIndexesRef = useRef(new Set<number>());
  const pendingInventoryWarningRef = useRef<string | null>(null);

  useEffect(() => {
    let active = true;
    if (!farmId) {
      setWorkers([]);
      setWorkersLoading(false);
      setFarmRole("none");
      return () => { active = false; };
    }

    setFarmRole("none");
    setWorkersLoading(true);
    getFarmWorkers(farmId)
      .then((roster) => {
        if (active) setWorkers(roster);
      })
      .catch((error) => {
        console.warn("[activity] Could not load named workers:", error);
        if (active) setWorkers([]);
      })
      .finally(() => {
        if (active) setWorkersLoading(false);
      });
    getFarmRole(farmId)
      .then((role) => {
        if (active) setFarmRole(role);
      })
      .catch((error) => console.warn("[activity] Could not load farm role:", error));
    return () => { active = false; };
  }, [farmId]);

  // Pre-fill the labour rate with the last one used on this phone (never overwrites what is typed).
  useEffect(() => {
    let active = true;
    if (!farmId) return () => { active = false; };
    loadLastDailyRate(farmId).then((rate) => {
      if (active && rate) setDailyRate((current) => current || String(rate));
    });
    return () => { active = false; };
  }, [farmId]);

  const selectedActivity = selectedActivityId
    ? currentSchedule.find((a) => a.id === selectedActivityId)
    : null;

  const selectedOperation = OPERATION_CATEGORIES.find((category) => category.id === operationCategory);
  const isIrrigationActivity = operationCategory === "irrigation"
    || /\b(irrigation|watering)\b/i.test(`${selectedActivity?.activityType ?? ""} ${selectedActivity?.name ?? ""}`);
  const notesForSave = composeNotes(
    isIrrigationActivity && hasIrrigationDetails(irrigation) ? irrigationLine(irrigation) : "",
    notes,
  );
  const activityName = activityType === "planned"
    ? (selectedActivity?.name ?? "")
    : operationCategory === "other"
      ? customActivityName
      : selectedOperation?.label ?? customActivityName;
  const canManageLabourCostEntries = roleCanManageLabourCosts(farmRole);
  const isFertilizer = operationCategory === "other" && customActivityName === FERTILIZER_NAME;
  const isHarvest = operationCategory === "harvesting";
  const showQuickProducts = operationCategory === "pest_disease_control" || isFertilizer || showQuickMaterials || products.length > 0;

  const calculatedLaborCost = Math.round(
    laborMode === "per_day"
      ? (selectedWorkerIds.length + (parseFloat(numWorkers) || 0)) * (parseFloat(dailyRate) || 0) * (parseFloat(daysWorked) || 0)
      : laborMode === "per_acre"
      ? (parseFloat(acresWorked) || 0) * (parseFloat(ratePerAcre) || 0)
      : (parseFloat(numPumps) || 0) * (parseFloat(ratePerPump) || 0)
  );
  const laborCost = canManageLabourCostEntries
    ? totalLaborCostInput.trim()
      ? Math.max(0, Number(totalLaborCostInput) || 0)
      : calculatedLaborCost
    : 0;
  const measuredQuantity = workQuantity.trim()
    ? Number(workQuantity)
    : laborMode === "per_acre"
    ? Number(acresWorked) || null
    : laborMode === "per_pump"
    ? Number(numPumps) || null
    : null;
  const measuredUnit = workUnit.trim() ||
    (laborMode === "per_acre" ? "acres" : laborMode === "per_pump" ? "pumps" : null);
  const selectedWorkers = workers.filter((worker) => selectedWorkerIds.includes(worker.id));
  const totalWorkerCount = selectedWorkerIds.length + (Number(numWorkers) || 0);
  const selectedWorkerNames = selectedWorkers.map((worker) => worker.name).join(", ");
  const toggleWorker = (workerId: string) => {
    setSelectedWorkerIds((current) => current.includes(workerId)
      ? current.filter((id) => id !== workerId)
      : [...current, workerId]);
    setLeadWorkerId((lead) => (lead === workerId ? null : lead));
  };

  // Suggested daily pay: each selected worker's own rate, else the farm default.
  const farmDefaultRate = Number(activeFarm?.default_daily_rate_kes) || 0;
  const suggestedRate = (() => {
    const rates = workers
      .filter((worker) => selectedWorkerIds.includes(worker.id))
      .map((worker) => Number(worker.daily_rate_kes) || farmDefaultRate)
      .filter((rate) => rate > 0);
    if (rates.length) return Math.round(rates.reduce((sum, rate) => sum + rate, 0) / rates.length);
    return farmDefaultRate;
  })();
  useEffect(() => {
    if (!rateTouched && suggestedRate > 0) setDailyRate(String(suggestedRate));
  }, [suggestedRate, rateTouched]);

  const productCost = products.reduce((sum, p) => {
    const qty = parseFloat(p.qty) || 0;
    const price = parseFloat(p.unitPrice) || 0;
    return sum + qty * price;
  }, 0);

  const getOtherCostAmount = (c: OtherCostRow): number => {
    if (c.typeKey === "water") {
      return Math.round((parseFloat(c.waterContainers || "0") || 0) * (parseFloat(c.waterPricePerContainer || "20") || 20));
    }
    return parseFloat(c.amount) || 0;
  };
  const otherTotal = otherCosts.reduce((sum, c) => sum + getOtherCostAmount(c), 0);
  const totalCost = laborCost + productCost + otherTotal;

  const handleActivitySelect = useCallback(
    (id: string) => {
      setSelectedActivityId(id);
      const activity = currentSchedule.find((a) => a.id === id);
      setSelectedBlockId(activity?.blockId ?? null);
      setBlockSelectionMade(true);
      if (activity) {
        setProducts(
          activity.plannedProducts.map((p) => ({
            name: p.name,
            isDeviation: false,
            actualProduct: "",
            deviationReason: "",
            qty: "",
            unit: p.unit,
            unitPrice: p.unitPrice.toString(),
          }))
        );
        if (activity.plannedProducts.length > 0) setShowQuickDetails(true);
      }
    },
    [currentSchedule]
  );

  const addProduct = () => {
    setProducts((prev) => [
      ...prev,
      { name: "", isDeviation: false, actualProduct: "", deviationReason: "", qty: "", unit: "L", unitPrice: "" },
    ]);
  };

  const updateProduct = (idx: number, field: keyof ProductRow, value: string | boolean) => {
    setProducts((prev) => prev.map((p, i) => (i === idx ? { ...p, [field]: value } : p)));
  };

  const removeProduct = (idx: number) => {
    setProducts((prev) => prev.filter((_, i) => i !== idx));
  };

  const addOtherCost = () => {
    const def = OTHER_COST_TYPES.find((type) => type.key === "other") ?? OTHER_COST_TYPES[0];
    setOtherCosts((prev) => [
      ...prev,
      { typeKey: def.key, category: def.category, subcategory: def.subcategory, description: "", amount: "" },
    ]);
  };

  const setOtherCostType = (idx: number, key: string) => {
    const found = OTHER_COST_TYPES.find((t) => t.key === key);
    if (!found) return;
    setOtherCosts((prev) =>
      prev.map((c, i) =>
        i === idx
          ? {
              ...c,
              typeKey: found.key,
              category: found.category,
              subcategory: found.subcategory,
              waterContainers: key === "water" ? (c.waterContainers ?? "") : c.waterContainers,
              waterPricePerContainer: key === "water" ? (c.waterPricePerContainer ?? "20") : c.waterPricePerContainer,
            }
          : c
      )
    );
  };

  const handleClose = useCallback(() => {
    if (!partialSavePending) {
      router.back();
      return;
    }
    Alert.alert(
      "Cost records still need saving",
      "The activity is already recorded, but some linked costs are not. Retry the remaining saves or leave without saving those costs.",
      [
        { text: "Stay", style: "cancel" },
        { text: "Leave", style: "destructive", onPress: () => router.back() },
      ],
    );
  }, [partialSavePending]);

  useEffect(() => {
    if (!partialSavePending) return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      handleClose();
      return true;
    });
    return () => subscription.remove();
  }, [handleClose, partialSavePending]);

  const handleSubmit = async () => {
    if (!activityName.trim()) {
      Alert.alert("Error", "Please select or enter an activity name.");
      return;
    }
    if (isIrrigationActivity) {
      const irrigationProblem = validateIrrigation(irrigation);
      if (irrigationProblem) {
        Alert.alert("Check watering details", irrigationProblem);
        return;
      }
    }
    if (seasonBlocks.length > 1 && !blockSelectionMade) {
      Alert.alert("Choose a planting block", "Select a block or choose All blocks before saving.");
      return;
    }
    const extraWorkerCount = Number(numWorkers);
    const workerCount = selectedWorkerIds.length + extraWorkerCount;
    const workDays = Number(daysWorked);
    if (!Number.isInteger(extraWorkerCount) || extraWorkerCount < 0 || !Number.isFinite(workDays) || workDays < 0) {
      Alert.alert("Check labour details", "Enter a valid worker count and number of days.");
      return;
    }
    if (workerCount > 0 && workDays <= 0) {
      Alert.alert("Check labour details", "Enter the number of days worked by the crew.");
      return;
    }
    if (
      measuredQuantity !== null &&
      (!Number.isFinite(measuredQuantity) || measuredQuantity <= 0 || !measuredUnit)
    ) {
      Alert.alert("Check completed work", "Enter a positive quantity and its unit, or leave both fields blank.");
      return;
    }

    const harvestUnitIsWeight = measuredUnit === "kg";
    if (isHarvest && measuredQuantity && measuredQuantity > 0 && !harvestUnitIsWeight && !(Number(kgPerUnit) > 0)) {
      Alert.alert("Weight needed", `Enter the weight of one ${measuredUnit === "crates" ? "crate" : "bag"} in kg, so the harvest record has a total.`);
      return;
    }

    if (farmId && laborMode === "per_day" && Number(dailyRate) > 0) {
      void saveLastDailyRate(farmId, Number(dailyRate));
    }

    setSubmitting(true);
    try {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);

      const sectionId = selectedBlockId;
      const plantingDate =
        seasonBlocks.find((block) => block.id === sectionId)?.planting_date ||
        seasonBlocks[0]?.planting_date ||
        activeSeason?.section_a.planting_date ||
        date;
      const activeSeasonId = activeSeason?.id || SEASON_SEED.id;
      const isHist = activityType === "historical";

      const productsUsed = products
        .filter((p) => p.name)
        .map((p) => ({
          name: p.isDeviation ? (p.actualProduct || p.name) : p.name,
          qty: parseFloat(p.qty) || 0,
          unit: p.unit,
          unit_price: parseFloat(p.unitPrice) || 0,
          total: (parseFloat(p.qty) || 0) * (parseFloat(p.unitPrice) || 0),
          is_deviation: p.isDeviation,
          actual_product: p.isDeviation ? p.actualProduct : null,
          deviation_reason: p.isDeviation ? p.deviationReason : null,
        }));

      const inventoryUpdates = products
        .filter((p) => p.name && parseFloat(p.qty) > 0)
        .map((p) => ({
          name: p.isDeviation ? (p.actualProduct || p.name) : p.name,
          qty: parseFloat(p.qty) || 0,
        }));

      if (!pendingActivityIdRef.current) {
        const linksOn = await activityLinksAvailable();
        const result = await logActivity({
          farm_id: farmId,
          season_id: activeSeasonId,
          section_id: sectionId,
          schedule_activity_id: activityType === "planned" ? selectedActivityId : null,
          activity_name: activityName.trim(),
          activity_category: activityType === "planned"
            ? selectedActivity?.activityType || "scheduled"
            : operationCategory,
          planned_date:
            activityType === "planned" && selectedActivity
              ? selectedActivity.plannedDate
              : null,
          actual_date: date,
          products_used: productsUsed,
          is_deviation: products.some((p) => p.isDeviation),
          deviation_reason: null,
          num_workers: workerCount,
          worker_names: selectedWorkerNames || null,
          worker_assignments: selectedWorkers.map((worker) => ({
            worker_id: worker.id,
            worker_name: worker.name,
            days_worked: Number(daysWorked) || 0,
            ...(worker.id === leadWorkerId ? { is_lead: true } : {}),
          })),
          days_worked: parseFloat(daysWorked) || 0,
          work_quantity: measuredQuantity,
          work_unit: measuredUnit,
          labor_cost_kes: laborCost,
          total_cost_kes: totalCost,
          weather_conditions: weather || null,
          is_historical: isHist,
          notes: notesForSave,
        }, inventoryUpdates);

        pendingActivityIdRef.current = result.record.id;
        pendingInventoryWarningRef.current = result.inventoryError;

        // Build this list once so a retry can save only entries that did not finish.
        const costEntries: Omit<CostEntry, "id" | "created_at">[] = [];
        pendingCostEntriesRef.current = costEntries;
        const costCtx: CostContext = {
          activityLogId: linksOn ? result.record.id : null,
          farmId,
          seasonId: activeSeasonId,
          sectionId,
          activityName,
          date,
          isPrePlanting: isPrePlanting(date, plantingDate),
          isHistorical: isHist,
          notes: notesForSave,
          weather,
        };

        if (laborCost > 0) {
          costEntries.push(buildLabourCost(costCtx, {
            amount: laborCost,
            numWorkers: workerCount,
            daysWorked: parseFloat(daysWorked) || 0,
            dailyRate: parseFloat(dailyRate) || null,
            subcategory: laborSubcategory(activityType === "planned" ? selectedActivityId : customActivityName.toLowerCase()),
          }));
        }

        for (const product of productsUsed) {
          if (product.total > 0) {
            costEntries.push(buildInputCost(costCtx, product, resolveInputSubcategory(product.name, inventory, INVENTORY_MASTER)));
          }
        }

        for (const cost of otherCosts) {
          const costAmount = getOtherCostAmount(cost);
          if (costAmount > 0) {
            costEntries.push({
              farm_id: farmId,
              season_id: activeSeasonId,
              section_id: sectionId,
              ...(linksOn ? { activity_log_id: result.record.id } : {}),
              cost_category: cost.category,
              cost_subcategory: cost.subcategory,
              description: cost.description || cost.subcategory,
              cost_date: date,
              is_pre_planting: isPrePlanting(date, plantingDate),
              is_historical: isHist,
              amount_kes: costAmount,
              quantity: null,
              unit: null,
              unit_price_kes: null,
              product_name: null,
              supplier: null,
              receipt_reference: null,
              num_workers: null,
              days_worked: null,
              rate_per_worker_per_day: null,
              facilitator_name: null,
              trip_from: null,
              trip_to: null,
              is_deviation: false,
              planned_product: null,
              deviation_reason: null,
              notes: null,
              weather_conditions: weather || null,
            });
          }
        }

        const harvestBlockId = sectionId || seasonBlocks[0]?.id || null;
        if (isHarvest && measuredQuantity && measuredQuantity > 0 && harvestBlockId && (measuredUnit === "kg" || Number(kgPerUnit) > 0)) {
          const perUnit = measuredUnit === "kg" ? 1 : Number(kgPerUnit);
          pendingHarvestRef.current = {
            farm_id: farmId,
            season_id: activeSeasonId,
            section_id: harvestBlockId,
            harvest_date: date,
            bags: measuredQuantity,
            kg_per_bag: perUnit,
            total_kg: Math.round(measuredQuantity * perUnit * 100) / 100,
            price_per_bag_kes: 0,
            total_revenue_kes: 0,
            unit: measuredUnit,
            buyer: null,
            notes: "Added from the activity log",
            activity_log_id: result.record.id,
          };
          harvestSavedRef.current = false;
        }
      }

      await savePendingRecords(
        pendingCostEntriesRef.current ?? [],
        completedCostIndexesRef.current,
        (cost) => addCostEntry(cost),
      );

      if (pendingHarvestRef.current && !harvestSavedRef.current) {
        await addHarvestEntry(pendingHarvestRef.current);
        harvestSavedRef.current = true;
      }

      const inventoryWarning = pendingInventoryWarningRef.current;
      pendingActivityIdRef.current = null;
      pendingCostEntriesRef.current = null;
      pendingHarvestRef.current = null;
      harvestSavedRef.current = false;
      completedCostIndexesRef.current.clear();
      pendingInventoryWarningRef.current = null;
      setPartialSavePending(false);

      if (inventoryWarning) {
        Alert.alert(
          "Activity saved",
          `The activity and its cost records were saved, but inventory usage could not be updated. Check Inventory before making another change.\n\n${inventoryWarning}`,
          [{ text: "OK", onPress: () => router.back() }],
        );
      } else {
        router.back();
      }
    } catch (e) {
      if (pendingActivityIdRef.current) {
        setPartialSavePending(true);
        const total = pendingCostEntriesRef.current?.length ?? 0;
        const remaining = total - completedCostIndexesRef.current.size;
        const detail = e instanceof Error ? `\n\nDetails: ${e.message}` : "";
        const message = remaining > 0
          ? `${remaining} cost record${remaining === 1 ? "" : "s"} still need saving. Tap “Retry remaining saves”; the activity and completed costs will not be duplicated.${detail}`
          : `The activity is already recorded. Tap “Retry remaining saves” to finish the outstanding step without creating another activity.${detail}`;
        Alert.alert("Activity saved; costs need attention", message);
      } else {
        Alert.alert("Could not save activity", e instanceof Error ? e.message : "Your entries are still on this screen. Please try again.");
      }
    } finally {
      setSubmitting(false);
    }
  };

  const formatDateFriendly = (dateStr: string): string => {
    const days = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
    const months = ["January", "February", "March", "April", "May", "June",
      "July", "August", "September", "October", "November", "December"];
    const parts = dateStr.split("-");
    if (parts.length !== 3) return dateStr;
    const d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
    return `${days[d.getDay()]}, ${Number(parts[2])} ${months[d.getMonth()]} ${parts[0]}`;
  };

  const getQuickDates = (): { label: string; value: string }[] => {
    const result: { label: string; value: string }[] = [];
    const today = new Date();
    for (let i = 0; i <= 5; i++) {
      const d = new Date(today);
      d.setDate(today.getDate() - i);
      const val = localDateKey(d);
      let label = "";
      if (i === 0) label = "Today";
      else if (i === 1) label = "Yesterday";
      else label = `${i} days ago`;
      result.push({ label, value: val });
    }
    return result;
  };

  const topPadding = Platform.OS === "web" ? 67 : insets.top;
  const canProceed = step === 1
    ? (activityType === "planned"
        ? !!selectedActivityId
        : operationCategory !== "other" || !!customActivityName.trim())
      && (seasonBlocks.length <= 1 || blockSelectionMade)
    : true;

  if (!showFullDetails) {
    const quickDates = getQuickDates();
    const today = quickDates[0]?.value ?? date;
    const yesterday = quickDates[1]?.value ?? today;

    const isChipActive = (chip: QuickChip) => {
      if (chip.key === "fertilizer") return isFertilizer;
      if (chip.key === "other") return operationCategory === "other" && !isFertilizer;
      return operationCategory === chip.category;
    };
    const chooseChip = (chip: QuickChip) => {
      // Don't leave a harvest unit behind (it would be saved with no quantity) when switching away.
      if (chip.key !== "harvest" && HARVEST_UNITS.includes(workUnit) && !workQuantity.trim()) setWorkUnit("");
      setActivityType((current) => (current === "historical" ? "historical" : "other"));
      setOperationCategory(chip.category);
      setCustomActivityName(chip.name ?? (customActivityName === FERTILIZER_NAME ? "" : customActivityName));
      if (chip.key === "spray") setShowQuickDetails(true);
      if (chip.key === "fertilizer") { setShowQuickDetails(true); setShowQuickMaterials(true); }
      if (chip.key === "irrigation") setShowQuickDetails(true);
      if (chip.key === "harvest") setWorkUnit((current) => current || "kg");
      Haptics.selectionAsync();
    };
    const chooseShift = (next: "full" | "half" | "hours") => {
      setShift(next);
      if (next === "full") setDaysWorked("1");
      if (next === "half") setDaysWorked("0.5");
      if (next === "hours") {
        const hours = parseFloat(hoursEach);
        setDaysWorked(hours > 0 ? String(Math.round((hours / 8) * 100) / 100) : "");
      }
      Haptics.selectionAsync();
    };
    const changeHours = (value: string) => {
      setHoursEach(value);
      const hours = parseFloat(value);
      setDaysWorked(hours > 0 ? String(Math.round((hours / 8) * 100) / 100) : "");
    };
    const selectedBlock = seasonBlocks.find((block) => block.id === selectedBlockId) ?? null;
    const cropDay = selectedBlock
      ? Math.floor((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${selectedBlock.planting_date}T00:00:00Z`)) / 86400000)
      : NaN;
    const cropLine = selectedBlock
      ? [
          blockCropTemplate(activeSeason, selectedBlock).cropType,
          selectedBlock.variety && selectedBlock.variety !== "Not planted" ? selectedBlock.variety : "",
          Number.isFinite(cropDay) ? (cropDay >= 0 ? `Day ${cropDay + 1}` : "Not planted yet") : "",
        ].filter(Boolean).join(" · ")
      : "";
    const workerTotal = selectedWorkerIds.length + (Number(numWorkers) || 0);

    return (
      <View style={[styles.container, { paddingTop: topPadding }]}>
        <View style={styles.quickHeader}>
          <Pressable onPress={handleClose} style={styles.closeBtn} hitSlop={12} accessibilityLabel="Close activity form">
            <Ionicons name="close" size={22} color={COLORS.text} />
          </Pressable>
          <View style={styles.quickHeaderCopy}>
            <Text style={styles.headerTitle}>Record work</Text>
            <Text style={styles.quickHeaderHint}>A few details, then save</Text>
          </View>
          <Pressable
            onPress={() => { setStep(1); setShowFullDetails(true); }}
            style={styles.quickDetailsButton}
            accessibilityRole="button"
          >
            <Text style={styles.quickDetailsText}>Full form</Text>
          </Pressable>
        </View>

        <KeyboardAwareScrollViewCompat
          style={styles.scroll}
          contentContainerStyle={styles.quickContent}
          keyboardShouldPersistTaps="handled"
          pointerEvents={partialSavePending ? "none" : "auto"}
        >
          <View style={styles.quickSection}>
            <Text style={styles.quickSectionTitle}>What work was done?</Text>

            {activityType === "planned" ? (
              <>
                <View style={styles.quickOptionList}>
                  {currentSchedule.length ? currentSchedule.map((activity) => (
                    <Pressable
                      key={activity.id}
                      style={[styles.quickActivityChoice, selectedActivityId === activity.id && styles.quickActivityChoiceActive]}
                      onPress={() => { handleActivitySelect(activity.id); Haptics.selectionAsync(); }}
                      accessibilityRole="button"
                      accessibilityState={{ selected: selectedActivityId === activity.id }}
                    >
                      <View style={{ flex: 1 }}>
                        <Text style={styles.quickActivityName} numberOfLines={1}>{activity.name}</Text>
                        <Text style={styles.quickActivityMeta}>{activity.blockName} · {activity.plannedDate}</Text>
                      </View>
                      <Ionicons
                        name={selectedActivityId === activity.id ? "checkmark-circle" : "ellipse-outline"}
                        size={22}
                        color={selectedActivityId === activity.id ? COLORS.primary : COLORS.textMuted}
                      />
                    </Pressable>
                  )) : (
                    <Text style={styles.quickHint}>There are no planned activities. Choose the type of work instead.</Text>
                  )}
                </View>
                <Pressable
                  style={styles.quickTextLink}
                  onPress={() => setActivityType("other")}
                  accessibilityRole="button"
                >
                  <Ionicons name="grid-outline" size={16} color={COLORS.primary} />
                  <Text style={styles.quickTextLinkText}>Choose the type of work instead</Text>
                </Pressable>
              </>
            ) : (
              <>
                <View style={styles.quickCategoryGrid}>
                  {QUICK_PRIMARY_CHIPS.map((chip) => (
                    <Pressable
                      key={chip.key}
                      style={[styles.quickCategory, styles.quickBigChip, isChipActive(chip) && styles.quickCategoryActive]}
                      onPress={() => chooseChip(chip)}
                      accessibilityRole="button"
                      accessibilityState={{ selected: isChipActive(chip) }}
                      accessibilityLabel={chip.label}
                      testID={`activity-chip-${chip.key}`}
                    >
                      <Ionicons name={chip.icon} size={22} color={isChipActive(chip) ? COLORS.white : COLORS.primary} />
                      <Text style={[styles.quickCategoryText, isChipActive(chip) && styles.quickCategoryTextActive]}>{chip.label}</Text>
                      {chip.hint ? (
                        <Text style={[styles.quickChipHint, isChipActive(chip) && styles.quickChipHintActive]}>{chip.hint}</Text>
                      ) : null}
                    </Pressable>
                  ))}
                </View>
                <View style={styles.quickChipRow}>
                  {QUICK_MORE_CHIPS.map((chip) => (
                    <Pressable
                      key={chip.key}
                      style={[styles.quickChoice, isChipActive(chip) && styles.quickChoiceActive]}
                      onPress={() => chooseChip(chip)}
                      accessibilityRole="button"
                      accessibilityState={{ selected: isChipActive(chip) }}
                      accessibilityLabel={chip.label}
                      testID={`activity-category-${chip.category}`}
                    >
                      <Text style={[styles.quickChoiceText, isChipActive(chip) && styles.quickChoiceTextActive]}>{chip.label}</Text>
                    </Pressable>
                  ))}
                </View>
                {operationCategory === "other" && !isFertilizer ? (
                  <>
                    <Text style={styles.quickFieldLabel}>Name this work</Text>
                    <TextInput
                      style={styles.input}
                      value={customActivityName}
                      onChangeText={setCustomActivityName}
                      placeholder="e.g. Repair water line"
                      placeholderTextColor={COLORS.textMuted}
                      accessibilityLabel="Name of the work"
                      returnKeyType="done"
                    />
                  </>
                ) : null}
                {currentSchedule.length > 0 ? (
                  <Pressable
                    style={styles.quickTextLink}
                    onPress={() => setActivityType("planned")}
                    accessibilityRole="button"
                    testID="activity-from-plan"
                  >
                    <Ionicons name="calendar-outline" size={16} color={COLORS.primary} />
                    <Text style={styles.quickTextLinkText}>Or pick from today’s plan ({currentSchedule.length})</Text>
                  </Pressable>
                ) : null}
                <Pressable
                  style={styles.quickTextLink}
                  onPress={() => setActivityType((current) => (current === "historical" ? "other" : "historical"))}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: activityType === "historical" }}
                  testID="activity-past-work"
                >
                  <Ionicons
                    name={activityType === "historical" ? "checkbox" : "square-outline"}
                    size={18}
                    color={COLORS.primary}
                  />
                  <Text style={styles.quickTextLinkText}>This was done earlier (past work)</Text>
                </Pressable>
              </>
            )}
          </View>

          <View style={styles.quickSection}>
            <Text style={styles.quickSectionTitle}>Where and when?</Text>
            <Text style={styles.quickFieldLabel}>Planting block</Text>
            {seasonBlocks.length > 1 && !blockSelectionMade ? (
              <Text style={styles.quickHint}>Choose the block, or choose All blocks.</Text>
            ) : null}
            <View style={styles.quickChipRow}>
              {seasonBlocks.length > 1 ? (
                <Pressable
                  testID="activity-block-all"
                  style={[styles.quickChoice, blockSelectionMade && selectedBlockId === null && styles.quickChoiceActive]}
                  onPress={() => {
                    setSelectedBlockId(null);
                    setBlockSelectionMade(true);
                  }}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: blockSelectionMade && selectedBlockId === null }}
                  accessibilityLabel="All blocks"
                >
                  <Text style={[styles.quickChoiceText, blockSelectionMade && selectedBlockId === null && styles.quickChoiceTextActive]}>All blocks</Text>
                </Pressable>
              ) : null}
              {seasonBlocks.map((block) => (
                <Pressable
                  key={block.id}
                  testID={`activity-block-${block.id}`}
                  style={[styles.quickChoice, selectedBlockId === block.id && styles.quickChoiceActive]}
                  onPress={() => {
                    setSelectedBlockId(block.id);
                    setBlockSelectionMade(true);
                  }}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: selectedBlockId === block.id }}
                  accessibilityLabel={block.name}
                >
                  <Text style={[styles.quickChoiceText, selectedBlockId === block.id && styles.quickChoiceTextActive]}>{block.name}</Text>
                </Pressable>
              ))}
            </View>

            {cropLine ? <Text style={styles.quickCropLine}>{cropLine}</Text> : null}

            <View style={styles.quickDateDisplayRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.quickFieldLabel}>Date</Text>
                <Text style={styles.quickDateText}>
                  {date === today ? "Today" : date === yesterday ? "Yesterday" : formatDateFriendly(date)}
                </Text>
              </View>
              <Pressable
                style={styles.quickChangeButton}
                onPress={() => setShowCustomDateInput((visible) => !visible)}
                accessibilityRole="button"
              >
                <Text style={styles.quickDetailsText}>{showCustomDateInput ? "Hide dates" : "Change date"}</Text>
              </Pressable>
            </View>
            {showCustomDateInput && (
              <View style={styles.quickDatePicker}>
                <View style={styles.quickChipRow}>
                  {[{ label: "Today", value: today }, { label: "Yesterday", value: yesterday }].map((option) => (
                    <Pressable
                      key={option.label}
                      style={[styles.quickChoice, date === option.value && styles.quickChoiceActive]}
                      onPress={() => setDate(option.value)}
                    >
                      <Text style={[styles.quickChoiceText, date === option.value && styles.quickChoiceTextActive]}>{option.label}</Text>
                    </Pressable>
                  ))}
                </View>
                <TextInput
                  style={styles.input}
                  value={date}
                  onChangeText={setDate}
                  placeholder="YYYY-MM-DD for another date"
                  placeholderTextColor={COLORS.textMuted}
                  keyboardType="numbers-and-punctuation"
                  accessibilityLabel="Activity date"
                />
              </View>
            )}
          </View>

          <View style={styles.quickSection}>
            <Text style={styles.quickSectionTitle}>{isHarvest ? "Harvest and people" : "People and work done"}</Text>

            {isHarvest ? (
              <View style={styles.quickHarvestBox}>
                <Text style={styles.quickFieldLabel}>How much was picked?</Text>
                <View style={styles.quickInputRow}>
                  <View style={styles.quickInputColumn}>
                    <TextInput
                      style={styles.quickNumberInput}
                      value={workQuantity}
                      onChangeText={setWorkQuantity}
                      keyboardType="decimal-pad"
                      placeholder="0"
                      placeholderTextColor={COLORS.textMuted}
                      accessibilityLabel="Amount picked"
                      testID="activity-harvest-quantity"
                    />
                  </View>
                  <View style={[styles.quickChipRow, { flex: 1.4, alignItems: "center" }]}>
                    {HARVEST_UNITS.map((unit) => (
                      <Pressable
                        key={unit}
                        style={[styles.quickChoice, workUnit === unit && styles.quickChoiceActive]}
                        onPress={() => { setWorkUnit(unit); Haptics.selectionAsync(); }}
                        accessibilityRole="button"
                        accessibilityState={{ selected: workUnit === unit }}
                      >
                        <Text style={[styles.quickChoiceText, workUnit === unit && styles.quickChoiceTextActive]}>{unit}</Text>
                      </Pressable>
                    ))}
                  </View>
                </View>
                {workUnit !== "kg" && Number(workQuantity) > 0 ? (
                  <View style={styles.quickInputRow}>
                    <View style={styles.quickInputColumn}>
                      <Text style={styles.quickFieldLabel}>Weight of one {workUnit === "crates" ? "crate" : "bag"} (kg)</Text>
                      <TextInput
                        style={styles.quickNumberInput}
                        value={kgPerUnit}
                        onChangeText={setKgPerUnit}
                        keyboardType="decimal-pad"
                        placeholder="e.g. 60"
                        placeholderTextColor={COLORS.textMuted}
                        accessibilityLabel="Weight of one crate or bag in kilograms"
                      />
                    </View>
                  </View>
                ) : null}
                <Text style={styles.quickHint}>
                  {Number(workQuantity) > 0 ? "A harvest record is created from this." : "Leave blank if it has not been weighed yet."}
                </Text>
              </View>
            ) : null}

            <WorkerPicker
              workers={workers}
              selectedIds={selectedWorkerIds}
              onToggle={toggleWorker}
              loading={workersLoading}
              leadId={leadWorkerId}
              onSetLead={setLeadWorkerId}
            />
            <View style={styles.quickInputRow}>
              <View style={styles.quickInputColumn}>
                <Text style={styles.quickFieldLabel}>
                  {selectedWorkerIds.length ? "Extra people" : "People"}
                </Text>
                <TextInput
                  style={styles.quickNumberInput}
                  value={numWorkers}
                  onChangeText={setNumWorkers}
                  keyboardType="numeric"
                  placeholder="0"
                  placeholderTextColor={COLORS.textMuted}
                  accessibilityLabel="Number of workers"
                />
              </View>
              <View style={styles.quickInputColumn}>
                <Text style={styles.quickFieldLabel}>Days worked</Text>
                <TextInput
                  style={styles.quickNumberInput}
                  value={daysWorked}
                  onChangeText={(value) => { setDaysWorked(value); setShift(null); }}
                  keyboardType="decimal-pad"
                  placeholder="0"
                  placeholderTextColor={COLORS.textMuted}
                  accessibilityLabel="Days worked"
                />
              </View>
            </View>

            <Text style={styles.quickFieldLabel}>Shift (fills in the days)</Text>
            <View style={styles.quickChipRow}>
              {([["full", "Full day"], ["half", "Half day"], ["hours", "Hours"]] as const).map(([key, label]) => (
                <Pressable
                  key={key}
                  style={[styles.quickChoice, shift === key && styles.quickChoiceActive]}
                  onPress={() => chooseShift(key)}
                  accessibilityRole="button"
                  accessibilityState={{ selected: shift === key }}
                  testID={`activity-shift-${key}`}
                >
                  <Text style={[styles.quickChoiceText, shift === key && styles.quickChoiceTextActive]}>{label}</Text>
                </Pressable>
              ))}
            </View>
            {shift === "hours" ? (
              <View style={styles.quickInputRow}>
                <View style={styles.quickInputColumn}>
                  <Text style={styles.quickFieldLabel}>Hours each (8 hours = 1 day)</Text>
                  <TextInput
                    style={styles.quickNumberInput}
                    value={hoursEach}
                    onChangeText={changeHours}
                    keyboardType="decimal-pad"
                    placeholder="e.g. 4"
                    placeholderTextColor={COLORS.textMuted}
                    accessibilityLabel="Hours worked by each person"
                  />
                </View>
              </View>
            ) : null}

            {workerTotal > 0 ? (
              canManageLabourCostEntries ? (
                <View style={styles.quickCostBox}>
                  {laborMode === "per_day" ? (
                    <View style={styles.quickInputRow}>
                      <View style={styles.quickInputColumn}>
                        <Text style={styles.quickFieldLabel}>Pay per person per day (KES)</Text>
                        <TextInput
                          style={styles.quickNumberInput}
                          value={dailyRate}
                          onChangeText={(value) => { setRateTouched(true); setDailyRate(value); }}
                          keyboardType="decimal-pad"
                          placeholder="e.g. 500"
                          placeholderTextColor={COLORS.textMuted}
                          accessibilityLabel="Daily pay per person in KES"
                          testID="activity-daily-rate"
                        />
                      </View>
                    </View>
                  ) : null}
                  <Text style={styles.quickCostTotal}>Labour cost: {formatKES(laborCost)}</Text>
                  {laborMode === "per_day" && !(Number(dailyRate) > 0) ? (
                    <Text style={styles.quickHint}>Enter the daily pay. A manager can set a default in Farm Team.</Text>
                  ) : null}
                  <Pressable
                    style={styles.quickTextLink}
                    onPress={() => setShowCostOverride((visible) => !visible)}
                    accessibilityRole="button"
                  >
                    <Ionicons name="create-outline" size={16} color={COLORS.primary} />
                    <Text style={styles.quickTextLinkText}>{showCostOverride ? "Use the calculated cost" : "Change the amount"}</Text>
                  </Pressable>
                  {showCostOverride ? (
                    <View style={styles.amountRow}>
                      <Text style={styles.kesPre}>KES</Text>
                      <TextInput
                        style={[styles.input, { flex: 1 }]}
                        value={totalLaborCostInput}
                        onChangeText={setTotalLaborCostInput}
                        keyboardType="decimal-pad"
                        placeholder="Total labour cost"
                        placeholderTextColor={COLORS.textMuted}
                        accessibilityLabel="Total labour cost override in KES"
                      />
                    </View>
                  ) : null}
                </View>
              ) : (
                <Text style={styles.quickHint}>The labour cost for this work is recorded by a manager.</Text>
              )
            ) : null}

            {!isHarvest ? (
              <View style={styles.quickInputRow}>
                <View style={styles.quickInputColumn}>
                  <Text style={styles.quickFieldLabel}>Work completed (optional)</Text>
                  <TextInput
                    style={styles.quickNumberInput}
                    value={workQuantity}
                    onChangeText={setWorkQuantity}
                    keyboardType="decimal-pad"
                    placeholder="Optional"
                    placeholderTextColor={COLORS.textMuted}
                    accessibilityLabel="Amount of work completed"
                  />
                </View>
                <View style={styles.quickInputColumn}>
                  <Text style={styles.quickFieldLabel}>Unit</Text>
                  <TextInput
                    style={styles.quickNumberInput}
                    value={workUnit}
                    onChangeText={setWorkUnit}
                    placeholder="Acres, rows…"
                    placeholderTextColor={COLORS.textMuted}
                    accessibilityLabel="Unit of work completed"
                  />
                </View>
              </View>
            ) : null}
          </View>

          <Pressable
            style={styles.quickMoreDetails}
            onPress={() => setShowQuickDetails((visible) => !visible)}
            accessibilityRole="button"
            accessibilityState={{ expanded: showQuickDetails }}
            testID="activity-quick-details-toggle"
          >
            <Ionicons name="options-outline" size={19} color={COLORS.primary} />
            <View style={{ flex: 1 }}>
              <Text style={styles.quickMoreTitle}>
                {showQuickDetails ? "Hide optional details" : "Add optional details"}
              </Text>
              <Text style={styles.quickHint}>Weather, materials, extra costs or notes</Text>
            </View>
            <Ionicons
              name={showQuickDetails ? "chevron-up" : "chevron-down"}
              size={18}
              color={COLORS.primary}
            />
          </Pressable>

          {showQuickDetails && (
            <View style={styles.quickSection}>
              <Text style={styles.quickSectionTitle}>Optional details</Text>

              <View style={styles.quickOptionalField}>
                <Text style={styles.quickFieldLabel}>Weather</Text>
                <View style={styles.weatherSelector}>
                  {WEATHER_OPTIONS.map((option) => (
                    <Pressable
                      key={option}
                      style={[styles.weatherOption, weather === option && styles.weatherOptionActive]}
                      onPress={() => setWeather((current) => current === option ? "" : option)}
                      accessibilityRole="button"
                      accessibilityState={{ selected: weather === option }}
                      accessibilityLabel={option}
                      testID={`activity-weather-${option.toLowerCase().replace(/ /g, "-")}`}
                    >
                      <Ionicons
                        name={
                          option === "Sunny" ? "sunny-outline" :
                          option === "Cloudy" ? "cloud-outline" :
                          option === "Light Rain" ? "rainy-outline" :
                          "thunderstorm-outline"
                        }
                        size={18}
                        color={weather === option ? COLORS.white : COLORS.textSecondary}
                      />
                      <Text style={[styles.weatherOptionText, weather === option && styles.weatherOptionTextActive]}>
                        {option}
                      </Text>
                    </Pressable>
                  ))}
                </View>
              </View>

              {isIrrigationActivity ? (
                <IrrigationFields value={irrigation} onChange={setIrrigation} />
              ) : null}

              {showQuickProducts ? (
                <View style={styles.quickOptionalField}>
                  <View style={styles.quickOptionalHeading}>
                    <Text style={styles.quickFieldLabel}>Materials used</Text>
                    <Text style={styles.quickHint}>Add only what was used</Text>
                  </View>
                  {products.map((product, index) => (
                    <View key={`${product.name}-${index}`} style={styles.productCard}>
                      <View style={styles.productCardHeader}>
                        <Text style={styles.productCardName}>
                          {product.name || `Material ${index + 1}`}
                        </Text>
                        <Pressable
                          onPress={() => removeProduct(index)}
                          hitSlop={8}
                          accessibilityRole="button"
                          accessibilityLabel={`Remove material ${index + 1}`}
                          testID={`activity-remove-material-${index}`}
                        >
                          <Ionicons name="close-circle" size={20} color={COLORS.textMuted} />
                        </Pressable>
                      </View>
                      <TextInput
                        style={styles.input}
                        value={product.name}
                        onChangeText={(value) => updateProduct(index, "name", value)}
                        placeholder="Product name"
                        placeholderTextColor={COLORS.textMuted}
                        accessibilityLabel={`Material ${index + 1} name`}
                      />
                      <View style={styles.quickInputRow}>
                        <View style={styles.quickInputColumn}>
                          <Text style={styles.quickFieldLabel}>Amount</Text>
                          <TextInput
                            style={styles.quickNumberInput}
                            value={product.qty}
                            onChangeText={(value) => updateProduct(index, "qty", value)}
                            keyboardType="decimal-pad"
                            placeholder="Optional"
                            placeholderTextColor={COLORS.textMuted}
                            accessibilityLabel={`Material ${index + 1} amount`}
                          />
                        </View>
                        <View style={styles.quickInputColumn}>
                          <Text style={styles.quickFieldLabel}>Unit</Text>
                          <TextInput
                            style={styles.quickNumberInput}
                            value={product.unit}
                            onChangeText={(value) => updateProduct(index, "unit", value)}
                            placeholder="L / kg"
                            placeholderTextColor={COLORS.textMuted}
                            accessibilityLabel={`Material ${index + 1} unit`}
                          />
                        </View>
                        <View style={styles.quickInputColumn}>
                          <Text style={styles.quickFieldLabel}>KES/unit</Text>
                          <TextInput
                            style={styles.quickNumberInput}
                            value={product.unitPrice}
                            onChangeText={(value) => updateProduct(index, "unitPrice", value)}
                            keyboardType="decimal-pad"
                            placeholder="Optional"
                            placeholderTextColor={COLORS.textMuted}
                            accessibilityLabel={`Material ${index + 1} price per unit`}
                          />
                        </View>
                      </View>
                      {product.qty && product.unitPrice ? (
                        <Text style={styles.productTotal}>
                          Cost: {formatKES((parseFloat(product.qty) || 0) * (parseFloat(product.unitPrice) || 0))}
                        </Text>
                      ) : null}
                    </View>
                  ))}
                  <Pressable
                    style={styles.addProductBtn}
                    onPress={addProduct}
                    accessibilityRole="button"
                    testID="activity-add-material"
                  >
                    <Ionicons name="add-circle-outline" size={18} color={COLORS.primary} />
                    <Text style={styles.addProductBtnText}>Add material</Text>
                  </Pressable>
                </View>
              ) : (
                <Pressable
                  style={styles.quickInlineAction}
                  onPress={() => setShowQuickMaterials(true)}
                  accessibilityRole="button"
                  testID="activity-add-materials-toggle"
                >
                  <Ionicons name="flask-outline" size={19} color={COLORS.primary} />
                  <Text style={styles.quickInlineActionText}>Add materials</Text>
                </Pressable>
              )}

              {showQuickCosts || otherCosts.length > 0 ? (
                <View style={styles.quickOptionalField}>
                  <Text style={styles.quickFieldLabel}>Extra costs</Text>
                  {otherCosts.map((cost, index) => (
                    <View key={`${cost.typeKey}-${index}`} style={styles.otherCostCard}>
                      <View style={styles.otherCostHeader}>
                        <Text style={styles.otherCostTitle}>
                          {OTHER_COST_TYPES.find((type) => type.key === cost.typeKey)?.label ?? "Extra cost"}
                        </Text>
                        <Pressable
                          onPress={() => setOtherCosts((current) => current.filter((_, i) => i !== index))}
                          hitSlop={8}
                          accessibilityRole="button"
                          accessibilityLabel={`Remove extra cost ${index + 1}`}
                          testID={`activity-remove-cost-${index}`}
                        >
                          <Ionicons name="close-circle" size={18} color={COLORS.textMuted} />
                        </Pressable>
                      </View>
                      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                        <View style={{ flexDirection: "row", gap: 6 }}>
                          {OTHER_COST_TYPES.map((type) => (
                            <Pressable
                              key={type.key}
                              style={[styles.typeChip, cost.typeKey === type.key && styles.typeChipActive]}
                              onPress={() => setOtherCostType(index, type.key)}
                              accessibilityRole="button"
                              accessibilityState={{ selected: cost.typeKey === type.key }}
                              accessibilityLabel={type.label}
                            >
                              <Text style={[styles.typeChipText, cost.typeKey === type.key && styles.typeChipTextActive]}>
                                {type.label}
                              </Text>
                            </Pressable>
                          ))}
                        </View>
                      </ScrollView>
                      <TextInput
                        style={styles.input}
                        value={cost.description}
                        onChangeText={(value) => setOtherCosts((current) =>
                          current.map((item, i) => i === index ? { ...item, description: value } : item)
                        )}
                        placeholder="What was the cost for?"
                        placeholderTextColor={COLORS.textMuted}
                        accessibilityLabel={`Extra cost ${index + 1} description`}
                      />
                      {cost.typeKey === "water" ? (
                        <View style={styles.quickInputRow}>
                          <View style={styles.quickInputColumn}>
                            <Text style={styles.quickFieldLabel}>20L containers</Text>
                            <TextInput
                              style={styles.quickNumberInput}
                              value={cost.waterContainers ?? ""}
                              onChangeText={(value) => setOtherCosts((current) =>
                                current.map((item, i) => i === index ? { ...item, waterContainers: value } : item)
                              )}
                              keyboardType="decimal-pad"
                              placeholder="0"
                              placeholderTextColor={COLORS.textMuted}
                              accessibilityLabel="Number of water containers"
                            />
                          </View>
                          <View style={styles.quickInputColumn}>
                            <Text style={styles.quickFieldLabel}>KES/container</Text>
                            <TextInput
                              style={styles.quickNumberInput}
                              value={cost.waterPricePerContainer ?? "20"}
                              onChangeText={(value) => setOtherCosts((current) =>
                                current.map((item, i) => i === index ? { ...item, waterPricePerContainer: value } : item)
                              )}
                              keyboardType="decimal-pad"
                              placeholder="20"
                              placeholderTextColor={COLORS.textMuted}
                              accessibilityLabel="Price per water container"
                            />
                          </View>
                        </View>
                      ) : (
                        <View style={styles.amountRow}>
                          <Text style={styles.kesPre}>KES</Text>
                          <TextInput
                            style={[styles.input, { flex: 1 }]}
                            value={cost.amount}
                            onChangeText={(value) => setOtherCosts((current) =>
                              current.map((item, i) => i === index ? { ...item, amount: value } : item)
                            )}
                            keyboardType="decimal-pad"
                            placeholder="0"
                            placeholderTextColor={COLORS.textMuted}
                            accessibilityLabel={`Extra cost ${index + 1} amount in KES`}
                          />
                        </View>
                      )}
                      <Text style={styles.productTotal}>Amount: {formatKES(getOtherCostAmount(cost))}</Text>
                    </View>
                  ))}
                  <Pressable
                    style={styles.addProductBtn}
                    onPress={addOtherCost}
                    accessibilityRole="button"
                    testID="activity-add-extra-cost"
                  >
                    <Ionicons name="add-circle-outline" size={18} color={COLORS.primary} />
                    <Text style={styles.addProductBtnText}>Add another cost</Text>
                  </Pressable>
                  {otherTotal > 0 ? (
                    <Text style={styles.productTotal}>Extra costs total: {formatKES(otherTotal)}</Text>
                  ) : null}
                </View>
              ) : (
                <Pressable
                  style={styles.quickInlineAction}
                  onPress={() => {
                    setShowQuickCosts(true);
                    if (!otherCosts.length) addOtherCost();
                  }}
                  accessibilityRole="button"
                  testID="activity-add-cost-toggle"
                >
                  <Ionicons name="add-circle-outline" size={19} color={COLORS.primary} />
                  <Text style={styles.quickInlineActionText}>Add an extra cost</Text>
                </Pressable>
              )}

              <View style={styles.quickOptionalField}>
                <Text style={styles.quickFieldLabel}>Notes</Text>
                <TextInput
                  style={[styles.input, styles.notesInput]}
                  value={notes}
                  onChangeText={setNotes}
                  placeholder="Optional notes about the work"
                  placeholderTextColor={COLORS.textMuted}
                  multiline
                  numberOfLines={3}
                  accessibilityLabel="Activity notes"
                  testID="activity-quick-notes"
                />
              </View>
            </View>
          )}
        </KeyboardAwareScrollViewCompat>

        <View style={[styles.quickFooter, { paddingBottom: insets.bottom + 12 }]}>
          <Pressable
            style={[styles.quickSaveButton, submitting && { opacity: 0.7 }]}
            onPress={handleSubmit}
            disabled={submitting}
            accessibilityRole="button"
          >
            <Ionicons name="checkmark-circle" size={20} color={COLORS.white} />
            <Text style={styles.quickSaveText}>
              {submitting ? "Saving…" : partialSavePending ? "Retry remaining saves" : "Save work record"}
            </Text>
          </Pressable>
        </View>
      </View>
    );
  }

  return (
    <View style={[styles.container, { paddingTop: topPadding }]}>
      <View style={styles.header}>
        <Pressable onPress={handleClose} style={styles.closeBtn} hitSlop={12}>
          <Ionicons name="close" size={22} color={COLORS.text} />
        </Pressable>
        <Text style={styles.headerTitle}>Log Activity</Text>
        <Pressable
          onPress={() => setShowFullDetails(false)}
          style={styles.quickDetailsButton}
          accessibilityRole="button"
        >
          <Text style={styles.quickDetailsText}>Quick entry</Text>
        </Pressable>
        <View style={styles.stepIndicator}>
          <Text style={styles.stepText}>{step}/6</Text>
        </View>
      </View>

      <View style={styles.progressBar}>
        <View style={[styles.progressFill, { width: `${(step / 6) * 100}%` }]} />
      </View>

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        pointerEvents={partialSavePending ? "none" : "auto"}
      >
        {/* Step 1: What are you logging */}
        {step === 1 && (
          <View style={styles.stepContent}>
            <Text style={styles.stepTitle}>What are you logging?</Text>

            <View style={styles.typeSelector}>
              {[
                { key: "planned", label: "Planned Activity" },
                { key: "other", label: "Unplanned" },
                { key: "historical", label: "Historical" },
              ].map((opt) => (
                <Pressable
                  key={opt.key}
                  style={[styles.typeOption, activityType === opt.key && styles.typeOptionActive]}
                  onPress={() => setActivityType(opt.key as typeof activityType)}
                >
                  <Text
                    style={[styles.typeOptionText, activityType === opt.key && styles.typeOptionTextActive]}
                  >
                    {opt.label}
                  </Text>
                </Pressable>
              ))}
            </View>

            {activityType === "planned" && (
              <View style={styles.activityList}>
                <Text style={styles.fieldLabel}>Select Activity</Text>
                {currentSchedule.map((activity) => (
                  <Pressable
                    key={activity.id}
                    style={[styles.activityOption, selectedActivityId === activity.id && styles.activityOptionSelected]}
                    onPress={() => handleActivitySelect(activity.id)}
                  >
                    <View style={styles.activityOptionLeft}>
                      <Text
                        style={[styles.activityOptionName, selectedActivityId === activity.id && { color: COLORS.primary }]}
                        numberOfLines={1}
                      >
                        {activity.name}
                      </Text>
                      <Text style={styles.activityOptionDate}>{activity.blockName} · {activity.plannedDate}</Text>
                    </View>
                    {selectedActivityId === activity.id && (
                      <Ionicons name="checkmark-circle" size={20} color={COLORS.primary} />
                    )}
                  </Pressable>
                ))}
              </View>
            )}

            {(activityType === "other" || activityType === "historical") && (
              <View>
                <Text style={styles.fieldLabel}>Farm operation</Text>
                <View style={styles.operationCategoryRow}>
                  {OPERATION_CATEGORIES.map((category) => (
                    <Pressable
                      key={category.id}
                      style={[
                        styles.sectionOption,
                        operationCategory === category.id && styles.sectionOptionActive,
                      ]}
                      onPress={() => setOperationCategory(category.id)}
                      accessibilityRole="button"
                      accessibilityState={{ selected: operationCategory === category.id }}
                    >
                    <Ionicons
                      name={category.icon}
                      size={18}
                      color={operationCategory === category.id ? COLORS.white : COLORS.primary}
                    />
                      <Text
                        style={[
                          styles.sectionOptionText,
                          operationCategory === category.id && styles.sectionOptionTextActive,
                        ]}
                      >
                        {category.label}
                      </Text>
                    </Pressable>
                  ))}
                </View>
                <Text style={styles.fieldLabel}>Activity Name</Text>
                <TextInput
                  style={styles.input}
                  value={customActivityName}
                  onChangeText={setCustomActivityName}
                  placeholder="Describe the work, including any custom operation"
                  placeholderTextColor={COLORS.textMuted}
                />
              </View>
            )}

            <Text style={styles.fieldLabel}>Planting block</Text>
            {seasonBlocks.length > 1 && !blockSelectionMade ? (
              <Text style={styles.fieldHint}>Choose the block, or choose All blocks.</Text>
            ) : null}
            <View style={[styles.sectionSelector, styles.blockSelector]}>
              {seasonBlocks.length > 1 ? (
                <Pressable
                  testID="activity-full-block-all"
                  style={[styles.sectionOption, blockSelectionMade && selectedBlockId === null && styles.sectionOptionActive]}
                  onPress={() => {
                    setSelectedBlockId(null);
                    setBlockSelectionMade(true);
                  }}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: blockSelectionMade && selectedBlockId === null }}
                >
                  <Text style={[styles.sectionOptionText, blockSelectionMade && selectedBlockId === null && styles.sectionOptionTextActive]}>
                    All blocks
                  </Text>
                </Pressable>
              ) : null}
              {seasonBlocks.map((block) => (
                <Pressable
                  key={block.id}
                  testID={`activity-full-block-${block.id}`}
                  style={[styles.sectionOption, selectedBlockId === block.id && styles.sectionOptionActive]}
                  onPress={() => {
                    setSelectedBlockId(block.id);
                    setBlockSelectionMade(true);
                  }}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: selectedBlockId === block.id }}
                >
                  <Text style={[styles.sectionOptionText, selectedBlockId === block.id && styles.sectionOptionTextActive]}>
                    {block.name}
                  </Text>
                </Pressable>
              ))}
            </View>
          </View>
        )}

        {/* Step 2: Date & Weather */}
        {step === 2 && (
          <View style={styles.stepContent}>
            <Text style={styles.stepTitle}>Date & Weather</Text>

            <Text style={styles.fieldLabel}>When did this activity happen?</Text>

            <View style={styles.dateDisplayBox}>
              <Ionicons name="calendar-outline" size={20} color={COLORS.primary} />
              <Text style={styles.dateDisplayText}>{formatDateFriendly(date)}</Text>
            </View>

            <View style={styles.quickDateRow}>
              {getQuickDates().map(({ label, value }) => (
                <Pressable
                  key={value}
                  style={[styles.quickDateChip, date === value && styles.quickDateChipActive]}
                  onPress={() => {
                    setDate(value);
                    setShowCustomDateInput(false);
                    Haptics.selectionAsync();
                  }}
                >
                  <Text style={[styles.quickDateChipText, date === value && styles.quickDateChipTextActive]}>
                    {label}
                  </Text>
                </Pressable>
              ))}
              <Pressable
                style={[styles.quickDateChip, showCustomDateInput && styles.quickDateChipActive]}
                onPress={() => setShowCustomDateInput(true)}
              >
                <Text style={[styles.quickDateChipText, showCustomDateInput && styles.quickDateChipTextActive]}>
                  Earlier...
                </Text>
              </Pressable>
            </View>

            {showCustomDateInput && (
              <View>
                <TextInput
                  style={styles.input}
                  value={date}
                  onChangeText={setDate}
                  placeholder="YYYY-MM-DD e.g. 2026-03-15"
                  placeholderTextColor={COLORS.textMuted}
                  keyboardType="numbers-and-punctuation"
                  autoFocus
                />
                <Text style={styles.fieldHint}>Type the exact date the activity took place.</Text>
              </View>
            )}

            <Text style={[styles.fieldLabel, { marginTop: 20 }]}>Weather Conditions</Text>
            <View style={styles.weatherSelector}>
              {WEATHER_OPTIONS.map((w) => (
                <Pressable
                  key={w}
                  style={[styles.weatherOption, weather === w && styles.weatherOptionActive]}
                  onPress={() => setWeather(w)}
                >
                  <Ionicons
                    name={
                      w === "Sunny" ? "sunny-outline" :
                      w === "Cloudy" ? "cloud-outline" :
                      w === "Light Rain" ? "rainy-outline" :
                      "thunderstorm-outline"
                    }
                    size={18}
                    color={weather === w ? COLORS.white : COLORS.textSecondary}
                  />
                  <Text style={[styles.weatherOptionText, weather === w && styles.weatherOptionTextActive]}>{w}</Text>
                </Pressable>
              ))}
            </View>
          </View>
        )}

        {/* Step 3: Products */}
        {step === 3 && (
          <View style={styles.stepContent}>
            <Text style={styles.stepTitle}>Products Used</Text>

            {products.map((product, idx) => (
              <View key={idx} style={styles.productCard}>
                <View style={styles.productCardHeader}>
                  <Text style={styles.productCardName} numberOfLines={1}>{product.name || `Product ${idx + 1}`}</Text>
                  <Pressable onPress={() => removeProduct(idx)} hitSlop={8}>
                    <Ionicons name="close-circle" size={20} color={COLORS.textMuted} />
                  </Pressable>
                </View>

                {!product.name ? (
                  <View>
                    <Text style={styles.fieldLabel}>Product Name</Text>
                    <TextInput
                      style={styles.input}
                      value={product.name}
                      onChangeText={(v) => updateProduct(idx, "name", v)}
                      placeholder="Product name"
                      placeholderTextColor={COLORS.textMuted}
                    />
                  </View>
                ) : null}

                <View style={styles.deviationRow}>
                  <Pressable
                    style={[styles.deviationBtn, !product.isDeviation && styles.deviationBtnActive]}
                    onPress={() => updateProduct(idx, "isDeviation", false)}
                  >
                    <Ionicons name="checkmark-circle" size={14} color={!product.isDeviation ? COLORS.white : COLORS.textSecondary} />
                    <Text style={[styles.deviationBtnText, !product.isDeviation && styles.deviationBtnTextActive]}>
                      Used as planned
                    </Text>
                  </Pressable>
                  <Pressable
                    style={[styles.deviationBtn, product.isDeviation && styles.deviationBtnDeviation]}
                    onPress={() => updateProduct(idx, "isDeviation", true)}
                  >
                    <Ionicons name="warning-outline" size={14} color={product.isDeviation ? COLORS.white : COLORS.textSecondary} />
                    <Text style={[styles.deviationBtnText, product.isDeviation && styles.deviationBtnTextActive]}>
                      Different product
                    </Text>
                  </Pressable>
                </View>

                {product.isDeviation && (
                  <View style={{ gap: 8 }}>
                    <TextInput
                      style={styles.input}
                      value={product.actualProduct}
                      onChangeText={(v) => updateProduct(idx, "actualProduct", v)}
                      placeholder="Actual product used"
                      placeholderTextColor={COLORS.textMuted}
                    />
                    <TextInput
                      style={styles.input}
                      value={product.deviationReason}
                      onChangeText={(v) => updateProduct(idx, "deviationReason", v)}
                      placeholder="Reason for change"
                      placeholderTextColor={COLORS.textMuted}
                    />
                  </View>
                )}

                <View style={styles.productInputRow}>
                  <View style={{ flex: 2 }}>
                    <Text style={styles.fieldLabelSm}>Qty Used</Text>
                    <TextInput
                      style={styles.input}
                      value={product.qty}
                      onChangeText={(v) => updateProduct(idx, "qty", v)}
                      placeholder="0"
                      placeholderTextColor={COLORS.textMuted}
                      keyboardType="numeric"
                    />
                  </View>
                  <View style={{ flex: 2 }}>
                    <Text style={styles.fieldLabelSm}>Unit</Text>
                    <TextInput
                      style={styles.input}
                      value={product.unit}
                      onChangeText={(v) => updateProduct(idx, "unit", v)}
                      placeholder="L / kg"
                      placeholderTextColor={COLORS.textMuted}
                    />
                  </View>
                  <View style={{ flex: 3 }}>
                    <Text style={styles.fieldLabelSm}>KES/unit</Text>
                    <TextInput
                      style={styles.input}
                      value={product.unitPrice}
                      onChangeText={(v) => updateProduct(idx, "unitPrice", v)}
                      placeholder="0"
                      placeholderTextColor={COLORS.textMuted}
                      keyboardType="numeric"
                    />
                  </View>
                </View>

                {product.qty && product.unitPrice && (
                  <Text style={styles.productTotal}>
                    Line total: {formatKES((parseFloat(product.qty) || 0) * (parseFloat(product.unitPrice) || 0))}
                  </Text>
                )}
              </View>
            ))}

            <Pressable style={styles.addProductBtn} onPress={addProduct}>
              <Ionicons name="add-circle-outline" size={18} color={COLORS.primary} />
              <Text style={styles.addProductBtnText}>Add Product</Text>
            </Pressable>
          </View>
        )}

        {/* Step 4: Labor */}
        {step === 4 && (
          <View style={styles.stepContent}>
            <Text style={styles.stepTitle}>Labour & work completed</Text>

            <WorkerPicker
              workers={workers}
              selectedIds={selectedWorkerIds}
              onToggle={toggleWorker}
              loading={workersLoading}
              leadId={leadWorkerId}
              onSetLead={setLeadWorkerId}
            />
            <Text style={styles.fieldHint}>Days worked apply to each selected person.</Text>

            <View style={styles.productInputRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.fieldLabel}>
                  {selectedWorkerIds.length ? "Extra people" : "Crew size"}
                </Text>
                <TextInput
                  style={styles.input}
                  value={numWorkers}
                  onChangeText={setNumWorkers}
                  keyboardType="numeric"
                  placeholder="0"
                  placeholderTextColor={COLORS.textMuted}
                  accessibilityLabel="Additional workers not selected by name"
                />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.fieldLabel}>
                  {selectedWorkerIds.length ? "Days per person" : "Days worked"}
                </Text>
                <TextInput
                  style={styles.input}
                  value={daysWorked}
                  onChangeText={setDaysWorked}
                  keyboardType="decimal-pad"
                  placeholder="0"
                  placeholderTextColor={COLORS.textMuted}
                />
              </View>
            </View>
            <Text style={styles.fieldHint}>
              {(totalWorkerCount * (Number(daysWorked) || 0)).toFixed(1)} worker-days
            </Text>

            <View style={styles.productInputRow}>
              <View style={{ flex: 2 }}>
                <Text style={styles.fieldLabel}>Work completed (optional)</Text>
                <TextInput
                  style={styles.input}
                  value={workQuantity}
                  onChangeText={setWorkQuantity}
                  keyboardType="decimal-pad"
                  placeholder={laborMode === "per_acre" ? acresWorked : laborMode === "per_pump" ? numPumps : "e.g. 2.5"}
                  placeholderTextColor={COLORS.textMuted}
                />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.fieldLabel}>Unit</Text>
                <TextInput
                  style={styles.input}
                  value={workUnit}
                  onChangeText={setWorkUnit}
                  placeholder={laborMode === "per_acre" ? "acres" : laborMode === "per_pump" ? "pumps" : "acres, kg…"}
                  placeholderTextColor={COLORS.textMuted}
                />
              </View>
            </View>
            <Text style={styles.fieldHint}>
              Record area, weight, rows, or another suitable measure.
            </Text>

            {canManageLabourCostEntries ? (
              <>
                <Text style={styles.fieldLabel}>How is labor paid?</Text>
                <View style={styles.laborModeRow}>
                  {([
                    { key: "per_day", label: "Per Day" },
                    { key: "per_acre", label: "Per Acre" },
                    { key: "per_pump", label: "Per Pump" },
                  ] as const).map(({ key, label }) => (
                    <Pressable
                      key={key}
                      style={[styles.laborModeChip, laborMode === key && styles.laborModeChipActive]}
                      onPress={() => { setLaborMode(key); Haptics.selectionAsync(); }}
                    >
                      <Text style={[styles.laborModeChipText, laborMode === key && styles.laborModeChipTextActive]}>{label}</Text>
                    </Pressable>
                  ))}
                </View>

                {laborMode === "per_day" && (
                  <>
                    <Text style={styles.fieldLabel}>Daily Rate per Worker (KES)</Text>
                    <TextInput style={styles.input} value={dailyRate} onChangeText={(value) => { setRateTouched(true); setDailyRate(value); }}
                      keyboardType="numeric" placeholder="0" placeholderTextColor={COLORS.textMuted} />
                    <Text style={styles.fieldHint}>{totalWorkerCount} workers × KES {dailyRate}/day × {daysWorked} day(s)</Text>
                  </>
                )}

                {laborMode === "per_acre" && (
                  <>
                    <Text style={styles.fieldLabel}>Acres Worked</Text>
                    <TextInput style={styles.input} value={acresWorked} onChangeText={setAcresWorked}
                      keyboardType="decimal-pad" placeholder="1.4" placeholderTextColor={COLORS.textMuted} />
                    <Text style={styles.fieldHint}>E.g. 1.4 acres (decimals allowed)</Text>
                    <Text style={styles.fieldLabel}>Rate per Acre (KES)</Text>
                    <TextInput style={styles.input} value={ratePerAcre} onChangeText={setRatePerAcre}
                      keyboardType="numeric" placeholder="0" placeholderTextColor={COLORS.textMuted} />
                    <Text style={styles.fieldHint}>{acresWorked} acres × KES {ratePerAcre}/acre</Text>
                  </>
                )}

                {laborMode === "per_pump" && (
                  <>
                    <Text style={styles.fieldLabel}>Total Number of Pumps</Text>
                    <TextInput style={styles.input} value={numPumps} onChangeText={setNumPumps}
                      keyboardType="numeric" placeholder="0" placeholderTextColor={COLORS.textMuted} />
                    <Text style={styles.fieldHint}>Total pumps across the section(s) worked</Text>
                    <Text style={styles.fieldLabel}>Rate per Pump (KES)</Text>
                    <TextInput style={styles.input} value={ratePerPump} onChangeText={setRatePerPump}
                      keyboardType="numeric" placeholder="0" placeholderTextColor={COLORS.textMuted} />
                    <Text style={styles.fieldHint}>{numPumps} pumps × KES {ratePerPump}/pump</Text>
                  </>
                )}

                <View style={styles.laborTotal}>
                  <Text style={styles.laborTotalLabel}>Total Labor Cost</Text>
                  <Text style={styles.laborTotalValue}>{formatKES(laborCost)}</Text>
                </View>
              </>
            ) : (
              <Text style={styles.fieldHint}>
                A farm manager records labour pay and costs. Your crew size, days, and work details can still be saved.
              </Text>
            )}
          </View>
        )}

        {/* Step 5: Other Costs */}
        {step === 5 && (
          <View style={styles.stepContent}>
            <Text style={styles.stepTitle}>Other Costs</Text>
            <Text style={styles.stepSubtitle}>Transport, meals, accommodation, tokens, fees...</Text>

            {otherCosts.map((cost, idx) => (
              <View key={idx} style={styles.otherCostCard}>
                <View style={styles.otherCostHeader}>
                  <Text style={styles.otherCostTitle}>Cost {idx + 1}</Text>
                  <Pressable onPress={() => setOtherCosts((prev) => prev.filter((_, i) => i !== idx))} hitSlop={8}>
                    <Ionicons name="close-circle" size={18} color={COLORS.textMuted} />
                  </Pressable>
                </View>

                <Text style={styles.fieldLabelSm}>Type</Text>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 8 }}>
                  <View style={{ flexDirection: "row", gap: 6 }}>
                    {OTHER_COST_TYPES.map((t) => (
                      <Pressable
                        key={t.key}
                        style={[styles.typeChip, cost.typeKey === t.key && styles.typeChipActive]}
                        onPress={() => setOtherCostType(idx, t.key)}
                      >
                        <Text style={[styles.typeChipText, cost.typeKey === t.key && styles.typeChipTextActive]}>
                          {t.label}
                        </Text>
                      </Pressable>
                    ))}
                  </View>
                </ScrollView>

                <TextInput
                  style={[styles.input, { marginBottom: 8 }]}
                  value={cost.description}
                  onChangeText={(v) =>
                    setOtherCosts((prev) => prev.map((c, i) => (i === idx ? { ...c, description: v } : c)))
                  }
                  placeholder={cost.typeKey === "water" ? "E.g. Water from borehole" : "Details (e.g. Boda from Nakuru to farm)"}
                  placeholderTextColor={COLORS.textMuted}
                />
                {cost.typeKey === "water" ? (
                  <View>
                    <View style={styles.waterRow}>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.fieldLabelSm}>No. of 20L Containers</Text>
                        <TextInput
                          style={styles.input}
                          value={cost.waterContainers ?? ""}
                          onChangeText={(v) =>
                            setOtherCosts((prev) => prev.map((c, i) => (i === idx ? { ...c, waterContainers: v } : c)))
                          }
                          placeholder="0"
                          placeholderTextColor={COLORS.textMuted}
                          keyboardType="numeric"
                        />
                      </View>
                      <Text style={styles.waterX}>×</Text>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.fieldLabelSm}>KES per container</Text>
                        <TextInput
                          style={styles.input}
                          value={cost.waterPricePerContainer ?? "20"}
                          onChangeText={(v) =>
                            setOtherCosts((prev) => prev.map((c, i) => (i === idx ? { ...c, waterPricePerContainer: v } : c)))
                          }
                          placeholder="20"
                          placeholderTextColor={COLORS.textMuted}
                          keyboardType="numeric"
                        />
                      </View>
                    </View>
                    <View style={styles.laborTotal}>
                      <Text style={styles.laborTotalLabel}>Water Cost</Text>
                      <Text style={styles.laborTotalValue}>{formatKES(getOtherCostAmount(cost))}</Text>
                    </View>
                  </View>
                ) : (
                  <View style={styles.amountRow}>
                    <Text style={styles.kesPre}>KES</Text>
                    <TextInput
                      style={[styles.input, { flex: 1 }]}
                      value={cost.amount}
                      onChangeText={(v) =>
                        setOtherCosts((prev) => prev.map((c, i) => (i === idx ? { ...c, amount: v } : c)))
                      }
                      placeholder="0"
                      placeholderTextColor={COLORS.textMuted}
                      keyboardType="numeric"
                    />
                  </View>
                )}
              </View>
            ))}

            <Pressable style={styles.addProductBtn} onPress={addOtherCost}>
              <Ionicons name="add-circle-outline" size={18} color={COLORS.primary} />
              <Text style={styles.addProductBtnText}>Add Cost Row</Text>
            </Pressable>

            {otherTotal > 0 && (
              <View style={styles.laborTotal}>
                <Text style={styles.laborTotalLabel}>Other Costs Total</Text>
                <Text style={styles.laborTotalValue}>{formatKES(otherTotal)}</Text>
              </View>
            )}
          </View>
        )}

        {/* Step 6: Notes + Summary */}
        {step === 6 && (
          <View style={styles.stepContent}>
            <Text style={styles.stepTitle}>Notes & Summary</Text>

            {isIrrigationActivity ? <IrrigationFields value={irrigation} onChange={setIrrigation} /> : null}
            <TextInput
              style={[styles.input, styles.notesInput]}
              value={notes}
              onChangeText={setNotes}
              placeholder="Additional observations, deviations, field conditions..."
              placeholderTextColor={COLORS.textMuted}
              multiline
              numberOfLines={4}
            />

            <View style={styles.summaryCard}>
              <Text style={styles.summaryTitle}>Activity Summary</Text>
              <View style={styles.summaryRow}>
                <Text style={styles.summaryLabel}>Activity</Text>
                <Text style={styles.summaryValue} numberOfLines={2}>{activityName || "—"}</Text>
              </View>
              <View style={styles.summaryRow}>
                <Text style={styles.summaryLabel}>Activity Date</Text>
                <Text style={styles.summaryValue}>{formatDateFriendly(date)}</Text>
              </View>
              <View style={styles.summaryRow}>
                <Text style={styles.summaryLabel}>Block</Text>
                <Text style={styles.summaryValue}>{getSeasonBlockName(activeSeason, selectedBlockId)}</Text>
              </View>
              <View style={styles.summaryRow}>
                <Text style={styles.summaryLabel}>Weather</Text>
                <Text style={styles.summaryValue}>{weather}</Text>
              </View>
              <View style={styles.summaryRow}>
                <Text style={styles.summaryLabel}>Products</Text>
                <Text style={styles.summaryValue}>{products.filter((p) => p.name).length} items · {formatKES(productCost)}</Text>
              </View>
              <View style={styles.summaryRow}>
                <Text style={styles.summaryLabel}>Labor</Text>
                <Text style={styles.summaryValue}>
                  {totalWorkerCount} workers · {daysWorked} days
                  {canManageLabourCostEntries ? ` · ${formatKES(laborCost)}` : " · cost recorded by manager"}
                </Text>
              </View>
              {selectedWorkerNames ? (
                <View style={styles.summaryRow}>
                  <Text style={styles.summaryLabel}>Crew</Text>
                  <Text style={styles.summaryValue}>{selectedWorkerNames}</Text>
                </View>
              ) : null}
              {isIrrigationActivity && hasIrrigationDetails(irrigation) ? (
                <View style={styles.summaryRow}>
                  <Text style={styles.summaryLabel}>Watering</Text>
                  <Text style={styles.summaryValue}>{irrigationLine(irrigation)}</Text>
                </View>
              ) : null}
              {measuredQuantity && measuredUnit ? (
                <View style={styles.summaryRow}>
                  <Text style={styles.summaryLabel}>Work completed</Text>
                  <Text style={styles.summaryValue}>{measuredQuantity} {measuredUnit}</Text>
                </View>
              ) : null}
              {otherCosts.filter((c) => parseFloat(c.amount) > 0).map((c, i) => (
                <View key={i} style={styles.summaryRow}>
                  <Text style={styles.summaryLabel}>{OTHER_COST_TYPES.find((t) => t.key === c.typeKey)?.label ?? c.typeKey}</Text>
                  <Text style={styles.summaryValue}>{formatKES(parseFloat(c.amount))}</Text>
                </View>
              ))}
              <View style={[styles.summaryRow, styles.summaryTotal]}>
                <Text style={styles.summaryTotalLabel}>Total Cost</Text>
                <Text style={styles.summaryTotalValue}>{formatKES(totalCost)}</Text>
              </View>
            </View>
          </View>
        )}
      </ScrollView>

      <View style={[styles.footer, { paddingBottom: insets.bottom + 12 }]}>
        {step > 1 && (
          <Pressable style={styles.backBtn} onPress={() => setStep((s) => s - 1)}>
            <Ionicons name="chevron-back" size={20} color={COLORS.primary} />
            <Text style={styles.backBtnText}>Back</Text>
          </Pressable>
        )}
        {step < 6 ? (
          <Pressable
            style={[styles.nextBtn, !canProceed && styles.nextBtnDisabled]}
            onPress={() => canProceed && setStep((s) => s + 1)}
          >
            <Text style={styles.nextBtnText}>Continue</Text>
            <Ionicons name="chevron-forward" size={20} color={COLORS.white} />
          </Pressable>
        ) : (
          <Pressable style={[styles.submitBtn, submitting && { opacity: 0.7 }]} onPress={handleSubmit} disabled={submitting}>
            <Ionicons name="checkmark-circle" size={20} color={COLORS.white} />
            <Text style={styles.submitBtnText}>{submitting ? "Saving..." : partialSavePending ? "Retry remaining saves" : "Submit Activity"}</Text>
          </Pressable>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.cardBg },
  quickHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    backgroundColor: COLORS.cardBg,
  },
  quickHeaderCopy: { flex: 1 },
  quickHeaderHint: { fontFamily: "Manrope_400Regular", fontSize: 12, color: COLORS.textSecondary },
  quickDetailsButton: {
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 12,
    backgroundColor: COLORS.primarySurface,
  },
  quickDetailsText: { fontFamily: "Manrope_600SemiBold", fontSize: 13, color: COLORS.primary },
  quickContent: { padding: 14, gap: 12, paddingBottom: 18 },
  quickSection: {
    gap: 12,
    padding: 14,
    borderRadius: 16,
    backgroundColor: COLORS.background,
    borderWidth: 1,
    borderColor: COLORS.borderLight,
  },
  quickSectionTitle: { fontFamily: "Manrope_700Bold", fontSize: 18, color: COLORS.text },
  quickFieldLabel: { fontFamily: "Manrope_600SemiBold", fontSize: 13, color: COLORS.textSecondary },
  quickChipRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  quickBigChip: { flexBasis: "30%", minHeight: 76, gap: 3 },
  quickChipHint: { fontFamily: "Manrope_400Regular", fontSize: 10, color: COLORS.textMuted, textAlign: "center" },
  quickChipHintActive: { color: COLORS.white },
  quickTextLink: { flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 8 },
  quickTextLinkText: { fontFamily: "Manrope_600SemiBold", fontSize: 13, color: COLORS.primary },
  quickCropLine: { fontFamily: "Manrope_600SemiBold", fontSize: 13, color: COLORS.textSecondary },
  quickHarvestBox: { gap: 8, padding: 12, borderRadius: 12, backgroundColor: COLORS.primarySurface },
  quickCostBox: { gap: 8, padding: 12, borderRadius: 12, backgroundColor: COLORS.primarySurface },
  quickCostTotal: { fontFamily: "Manrope_700Bold", fontSize: 16, color: COLORS.text },
  quickChoice: {
    minHeight: 42,
    justifyContent: "center",
    paddingHorizontal: 13,
    paddingVertical: 9,
    borderRadius: 12,
    backgroundColor: COLORS.borderLight,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  quickChoiceActive: { backgroundColor: COLORS.primary, borderColor: COLORS.primary },
  quickChoiceText: { fontFamily: "Manrope_600SemiBold", fontSize: 13, color: COLORS.text },
  quickChoiceTextActive: { color: COLORS.white },
  quickOptionList: { gap: 8 },
  quickActivityChoice: {
    minHeight: 54,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 12,
    backgroundColor: COLORS.cardBg,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  quickActivityChoiceActive: { borderColor: COLORS.primary, backgroundColor: COLORS.primarySurface },
  quickActivityName: { fontFamily: "Manrope_600SemiBold", fontSize: 14, color: COLORS.text },
  quickActivityMeta: { fontFamily: "Manrope_400Regular", fontSize: 12, color: COLORS.textSecondary },
  quickCategoryGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  quickCategory: {
    flexGrow: 1,
    flexBasis: "46%",
    minHeight: 50,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 10,
    paddingVertical: 9,
    borderRadius: 12,
    backgroundColor: COLORS.cardBg,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  quickCategoryActive: { backgroundColor: COLORS.primary, borderColor: COLORS.primary },
  quickCategoryText: { fontFamily: "Manrope_600SemiBold", fontSize: 13, color: COLORS.text, textAlign: "center" },
  quickCategoryTextActive: { color: COLORS.white },
  quickHint: { fontFamily: "Manrope_400Regular", fontSize: 12, lineHeight: 17, color: COLORS.textMuted },
  quickDateDisplayRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  quickDateText: { fontFamily: "Manrope_700Bold", fontSize: 16, color: COLORS.text, marginTop: 2 },
  quickChangeButton: { paddingHorizontal: 12, paddingVertical: 10, borderRadius: 12, backgroundColor: COLORS.primarySurface },
  quickDatePicker: { gap: 10 },
  quickInputRow: { flexDirection: "row", gap: 10 },
  quickInputColumn: { flex: 1, gap: 6 },
  quickNumberInput: {
    minHeight: 48,
    backgroundColor: COLORS.cardBg,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontFamily: "Manrope_600SemiBold",
    fontSize: 17,
    color: COLORS.text,
  },
  quickMoreDetails: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    padding: 14,
    borderRadius: 14,
    backgroundColor: COLORS.primarySurface,
  },
  quickMoreTitle: { fontFamily: "Manrope_600SemiBold", fontSize: 14, color: COLORS.text },
  quickOptionalField: { gap: 8 },
  quickOptionalHeading: { gap: 4 },
  quickInlineAction: {
    minHeight: 46,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.cardBg,
  },
  quickInlineActionText: { fontFamily: "Manrope_600SemiBold", fontSize: 14, color: COLORS.primary },
  quickFooter: {
    paddingHorizontal: 14,
    paddingTop: 10,
    backgroundColor: COLORS.cardBg,
    borderTopWidth: 1,
    borderTopColor: COLORS.borderLight,
  },
  quickSaveButton: {
    minHeight: 52,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    borderRadius: 14,
    backgroundColor: COLORS.primary,
  },
  quickSaveText: { fontFamily: "Manrope_700Bold", fontSize: 16, color: COLORS.white },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingBottom: 12,
    paddingTop: 8,
  },
  closeBtn: {
    width: 36, height: 36, borderRadius: 18,
    backgroundColor: COLORS.borderLight,
    alignItems: "center", justifyContent: "center",
  },
  headerTitle: { flexShrink: 1, fontFamily: "Manrope_700Bold", fontSize: 32, color: COLORS.text },
  stepIndicator: { backgroundColor: COLORS.primarySurface, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 12 },
  stepText: {
    fontFamily: "Manrope_600SemiBold",
    fontSize: 13,
    color: COLORS.primary,
  },
  progressBar: { height: 3, backgroundColor: COLORS.borderLight, marginHorizontal: 16, borderRadius: 2, overflow: "hidden", marginBottom: 4 },
  progressFill: { height: "100%", backgroundColor: COLORS.primary, borderRadius: 2 },
  scroll: { flex: 1 },
  scrollContent: { padding: 16, gap: 16 },
  stepContent: { gap: 14 },
  stepTitle: { fontFamily: "Manrope_700Bold", fontSize: 22, color: COLORS.text, letterSpacing: -0.3 },
  stepSubtitle: {
    fontFamily: "Manrope_400Regular",
    fontSize: 14,
    color: COLORS.textSecondary,
    marginTop: -8,
  },
  fieldLabel: {
    fontFamily: "Manrope_600SemiBold",
    fontSize: 14,
    color: COLORS.text,
  },
  fieldLabelSm: {
    fontFamily: "Manrope_500Medium",
    fontSize: 12,
    color: COLORS.textSecondary,
    marginBottom: 4,
  },
  fieldHint: {
    fontFamily: "Manrope_400Regular",
    fontSize: 12,
    color: COLORS.textMuted,
    marginTop: -8,
  },
  input: {
    backgroundColor: COLORS.background,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontFamily: "Manrope_400Regular",
    fontSize: 15,
    color: COLORS.text,
  },
  notesInput: { minHeight: 100, textAlignVertical: "top", paddingTop: 12 },
  typeSelector: { flexDirection: "row", gap: 8 },
  typeOption: {
    flex: 1, paddingVertical: 10, borderRadius: 10,
    backgroundColor: COLORS.borderLight,
    alignItems: "center",
    borderWidth: 1.5, borderColor: COLORS.border,
  },
  typeOptionActive: { backgroundColor: COLORS.primary, borderColor: COLORS.primary },
  typeOptionText: {
    fontFamily: "Manrope_600SemiBold",
    fontSize: 13,
    color: COLORS.textSecondary,
  },
  typeOptionTextActive: { color: COLORS.white },
  activityList: { gap: 6 },
  activityOption: {
    flexDirection: "row", alignItems: "center", justifyContent: "space-between",
    padding: 12, borderRadius: 10,
    backgroundColor: COLORS.background,
    borderWidth: 1.5, borderColor: COLORS.border,
  },
  activityOptionSelected: { borderColor: COLORS.primary, backgroundColor: COLORS.primarySurface },
  activityOptionLeft: { flex: 1, gap: 2 },
  activityOptionName: {
    fontFamily: "Manrope_600SemiBold",
    fontSize: 14,
    color: COLORS.text,
  },
  activityOptionDate: {
    fontFamily: "Manrope_400Regular",
    fontSize: 12,
    color: COLORS.textMuted,
  },
  operationCategoryRow: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginBottom: 12 },
  sectionSelector: { flexDirection: "row", gap: 8 },
  blockSelector: { flexWrap: "wrap", marginBottom: 8 },
  sectionOption: {
    flex: 1, paddingVertical: 12, borderRadius: 10, alignItems: "center",
    backgroundColor: COLORS.borderLight, borderWidth: 1.5, borderColor: COLORS.border,
  },
  sectionOptionActive: { backgroundColor: COLORS.primary, borderColor: COLORS.primary },
  sectionOptionText: {
    fontFamily: "Manrope_600SemiBold",
    fontSize: 14,
    color: COLORS.textSecondary,
  },
  sectionOptionTextActive: { color: COLORS.white },
  dateDisplayBox: {
    flexDirection: "row", alignItems: "center", gap: 10,
    backgroundColor: COLORS.primarySurface, borderRadius: 12,
    paddingHorizontal: 16, paddingVertical: 14,
    borderWidth: 1.5, borderColor: COLORS.primary,
    marginBottom: 12,
  },
  dateDisplayText: {
    fontFamily: "Manrope_600SemiBold",
    fontSize: 16,
    color: COLORS.primary,
    flex: 1,
  },
  quickDateRow: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginBottom: 12 },
  quickDateChip: {
    paddingHorizontal: 14, paddingVertical: 9, borderRadius: 20,
    backgroundColor: COLORS.borderLight,
    borderWidth: 1.5, borderColor: COLORS.border,
  },
  quickDateChipActive: {
    backgroundColor: COLORS.ink,
    borderColor: COLORS.ink,
  },
  quickDateChipText: {
    fontFamily: "Manrope_500Medium",
    fontSize: 14,
    color: COLORS.textSecondary,
  },
  quickDateChipTextActive: { color: COLORS.white },
  laborModeRow: { flexDirection: "row", gap: 8, marginBottom: 16 },
  laborModeChip: {
    flex: 1, alignItems: "center", paddingVertical: 10, borderRadius: 10,
    backgroundColor: COLORS.borderLight, borderWidth: 1.5, borderColor: COLORS.border,
  },
  laborModeChipActive: {
    backgroundColor: COLORS.ink,
    borderColor: COLORS.ink,
  },
  laborModeChipText: {
    fontFamily: "Manrope_600SemiBold",
    fontSize: 14,
    color: COLORS.textSecondary,
  },
  laborModeChipTextActive: { color: COLORS.white },
  waterRow: { flexDirection: "row", alignItems: "flex-end", gap: 8, marginBottom: 8 },
  waterX: { fontFamily: "Manrope_700Bold", fontSize: 20, color: COLORS.textMuted, paddingBottom: 12 },
  weatherSelector: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  weatherOption: {
    flexDirection: "row", alignItems: "center", gap: 6,
    minHeight: 44,
    paddingHorizontal: 12, paddingVertical: 10, borderRadius: 10,
    backgroundColor: COLORS.borderLight,
    borderWidth: 1.5, borderColor: COLORS.border,
  },
  weatherOptionActive: { backgroundColor: COLORS.primaryLight, borderColor: COLORS.primaryLight },
  weatherOptionText: {
    fontFamily: "Manrope_500Medium",
    fontSize: 13,
    color: COLORS.textSecondary,
  },
  weatherOptionTextActive: { color: COLORS.white },
  productCard: {
    backgroundColor: COLORS.background, borderRadius: 12,
    borderWidth: 1.5, borderColor: COLORS.border, padding: 12, gap: 10,
  },
  productCardHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  productCardName: {
    fontFamily: "Manrope_600SemiBold",
    fontSize: 14,
    color: COLORS.text,
    flex: 1,
  },
  deviationRow: { flexDirection: "row", gap: 8 },
  deviationBtn: {
    flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 4,
    paddingVertical: 8, borderRadius: 8,
    backgroundColor: COLORS.borderLight, borderWidth: 1, borderColor: COLORS.border,
  },
  deviationBtnActive: { backgroundColor: COLORS.primaryLight, borderColor: COLORS.primaryLight },
  deviationBtnDeviation: { backgroundColor: COLORS.amber, borderColor: COLORS.amber },
  deviationBtnText: {
    fontFamily: "Manrope_500Medium",
    fontSize: 12,
    color: COLORS.textSecondary,
  },
  deviationBtnTextActive: { color: COLORS.white },
  productInputRow: { flexDirection: "row", gap: 8 },
  productTotal: {
    fontFamily: "Manrope_600SemiBold",
    fontSize: 13,
    color: COLORS.primary,
  },
  addProductBtn: {
    flexDirection: "row", alignItems: "center", justifyContent: "center",
    gap: 6, paddingVertical: 12, borderRadius: 10,
    borderWidth: 1.5, borderColor: COLORS.primaryLight,
    borderStyle: "dashed",
  },
  addProductBtnText: {
    fontFamily: "Manrope_600SemiBold",
    fontSize: 14,
    color: COLORS.primary,
  },
  laborTotal: {
    flexDirection: "row", justifyContent: "space-between", alignItems: "center",
    backgroundColor: COLORS.primarySurface, borderRadius: 10, padding: 14,
  },
  laborTotalLabel: {
    fontFamily: "Manrope_600SemiBold",
    fontSize: 15,
    color: COLORS.primary,
  },
  laborTotalValue: {
    fontFamily: "Manrope_700Bold",
    fontSize: 18,
    color: COLORS.primary,
    letterSpacing: -0.5,
    fontVariant: ["tabular-nums"],
  },
  amountRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  kesPre: {
    fontFamily: "Manrope_700Bold",
    fontSize: 15,
    color: COLORS.primary,
  },
  otherCostCard: {
    backgroundColor: COLORS.background, borderRadius: 10,
    borderWidth: 1.5, borderColor: COLORS.border, padding: 12, gap: 8,
  },
  otherCostHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  otherCostTitle: {
    fontFamily: "Manrope_600SemiBold",
    fontSize: 14,
    color: COLORS.text,
  },
  typeChip: {
    minHeight: 42, justifyContent: "center",
    paddingHorizontal: 12, paddingVertical: 7, borderRadius: 20,
    backgroundColor: COLORS.borderLight, borderWidth: 1.5, borderColor: COLORS.border,
  },
  typeChipActive: {
    backgroundColor: COLORS.ink,
    borderColor: COLORS.ink,
  },
  typeChipText: {
    fontFamily: "Manrope_500Medium",
    fontSize: 13,
    color: COLORS.textSecondary,
  },
  typeChipTextActive: { color: COLORS.white },
  summaryCard: {
    backgroundColor: COLORS.borderLight, borderRadius: 14, padding: 16, gap: 10,
  },
  summaryTitle: {
    fontFamily: "Manrope_700Bold",
    fontSize: 16,
    color: COLORS.text,
    marginBottom: 4,
  },
  summaryRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", gap: 8 },
  summaryLabel: {
    fontFamily: "Manrope_400Regular",
    fontSize: 14,
    color: COLORS.textSecondary,
    flex: 1,
  },
  summaryValue: {
    fontFamily: "Manrope_600SemiBold",
    fontSize: 14,
    color: COLORS.text,
    textAlign: "right",
    flex: 2,
  },
  summaryTotal: { borderTopWidth: 1, borderTopColor: COLORS.border, paddingTop: 10, marginTop: 4 },
  summaryTotalLabel: {
    fontFamily: "Manrope_700Bold",
    fontSize: 16,
    color: COLORS.primary,
    flex: 1,
  },
  summaryTotalValue: {
    fontFamily: "Manrope_700Bold",
    fontSize: 18,
    color: COLORS.primary,
    textAlign: "right",
    letterSpacing: -0.5,
    fontVariant: ["tabular-nums"],
  },
  footer: {
    flexDirection: "row", gap: 10, paddingHorizontal: 16, paddingTop: 12,
    borderTopWidth: 1, borderTopColor: COLORS.borderLight,
    backgroundColor: COLORS.cardBg,
  },
  backBtn: {
    flexDirection: "row", alignItems: "center", gap: 4,
    paddingVertical: 14, paddingHorizontal: 16, borderRadius: 12,
    backgroundColor: COLORS.borderLight,
  },
  backBtnText: {
    fontFamily: "Manrope_600SemiBold",
    fontSize: 15,
    color: COLORS.primary,
  },
  nextBtn: {
    flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center",
    gap: 6, backgroundColor: COLORS.primary, borderRadius: 12, paddingVertical: 14,
  },
  nextBtnDisabled: { backgroundColor: COLORS.border },
  nextBtnText: {
    fontFamily: "Manrope_600SemiBold",
    fontSize: 16,
    color: COLORS.white,
  },
  submitBtn: {
    flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center",
    gap: 8, backgroundColor: COLORS.primary, borderRadius: 12, paddingVertical: 14,
  },
  submitBtnText: {
    fontFamily: "Manrope_600SemiBold",
    fontSize: 16,
    color: COLORS.white,
  }});
