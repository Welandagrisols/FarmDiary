import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CLOSED_SEASON_MESSAGE } from "@/lib/season-rules";
import {
  ActivityIndicator,
  Alert,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { router, useFocusEffect, type Href } from "expo-router";
import * as Clipboard from "expo-clipboard";
import { SyncBadge } from "@/components/SyncBadge";
import { QuickSale } from "@/components/QuickSale";
import type { PosStaff } from "@/lib/pos-staff";
import { useSync } from "@/context/SyncContext";
import COLORS, { CARD_SHADOW } from "@/constants/colors";
import { useFarm } from "@/context/FarmContext";
import { formatKES, getSeasonBlockName, getSeasonBlocks } from "@/lib/storage";
import { supabase } from "@/lib/supabase";
import { listCommitments } from "@/lib/commitment-storage";
import {
  commitmentSuggestionForSale,
  suggestedPriceInputValue,
  type BuyerCommitment,
} from "@/lib/buyer-commitments";
import { blockCropTemplate } from "@/lib/season-crops";
import { printSaleReceipt } from "@/lib/print-receipt";
import { getSalesCapabilities, statusAfterCashierCheck } from "@/lib/sales-access";
import { isNetworkError } from "@/lib/network-errors";
import { parseDecimalInput } from "@/lib/numeric-input";
import { createRequestSequence } from "@/lib/request-sequence";
import { COUNTED_SALE_STATUSES, PENDING_SALE_STATUSES } from "@/lib/season-finance";
import {
  calculateStockReconciliation,
  requiresBlockSelection,
  resolveSaleProductName,
  uniqueProductNames,
} from "@/lib/stock-reconciliation";
import {
  approveSaleDiscount,
  approveSaleVoid,
  approveStockIssue,
  checkSale,
  confirmStockCount,
  confirmStockIssue,
  createSale,
  FarmRole,
  getFarmRole,
  getSales,
  getStockCounts,
  getStockIssues,
  getStockLosses,
  markStockIssueIssued,
  recordStockCount,
  recordStockLoss,
  voidSale,
  requestStockIssue,
  SaleRecord,
  StockCountRecord,
  StockIssueRecord,
  StockLossRecord,
} from "@/lib/sales-storage";

type PaymentMethod = "mpesa" | "cash" | "bank";

type ReviewAction = "check" | "discount" | "voidRequest" | "voidApproval";
interface ReviewRequest {
  action: ReviewAction;
  sale: SaleRecord;
}

const PAYMENT_METHODS: { value: PaymentMethod; label: string }[] = [
  { value: "mpesa", label: "M-Pesa / Till" },
  { value: "cash", label: "Cash" },
  { value: "bank", label: "Bank" },
];
const WALK_IN_BUYER = "Walk-in buyer";

const localDateKey = (date: Date) => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
};
const todayKey = () => localDateKey(new Date());
const formatKg = (value: number) => `${value.toLocaleString(undefined, { maximumFractionDigits: 1 })} kg`;

function roleLabel(role: FarmRole) {
  return role === "none" ? "No access" : role === "admin" ? "Admin" : role[0].toUpperCase() + role.slice(1);
}

function statusLabel(status: SaleRecord["status"]) {
  switch (status) {
    case "pending_check": return "Awaiting POS confirmation";
    case "discount_pending": return "Discount approval needed";
    case "recorded": return "Recorded";
    case "void_requested": return "Void awaiting owner";
    case "voided": return "Voided";
  }
}

export default function SalesScreen() {
  const insets = useSafeAreaInsets();
  const { activeFarm, activeSeason, harvestRecords } = useFarm();
  const { pendingCount } = useSync();
  const [role, setRole] = useState<FarmRole>("none");
  const [currentUserId, setCurrentUserId] = useState("");
  const [sales, setSales] = useState<SaleRecord[]>([]);
  const [commitments, setCommitments] = useState<BuyerCommitment[]>([]);
  const [commitmentsLoading, setCommitmentsLoading] = useState(false);
  const [commitmentsLookupFailed, setCommitmentsLookupFailed] = useState(false);
  const commitmentLoadRequest = useRef(createRequestSequence());
  const [losses, setLosses] = useState<StockLossRecord[]>([]);
  const [counts, setCounts] = useState<StockCountRecord[]>([]);
  const [issues, setIssues] = useState<StockIssueRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [tab, setTab] = useState<"entry" | "ledger" | "stock">("entry");
  const [review, setReview] = useState<ReviewRequest | null>(null);
  const [reason, setReason] = useState("");
  const [showDiscountDetails, setShowDiscountDetails] = useState(false);
  const [showAllSales, setShowAllSales] = useState(false);
  const [showDetailedSale, setShowDetailedSale] = useState(false);
  const [posStaff, setPosStaff] = useState<PosStaff | null>(null);

  const [buyerName, setBuyerName] = useState("");
  const [buyerContact, setBuyerContact] = useState("");
  const [quantityKg, setQuantityKg] = useState("");
  const [unitPrice, setUnitPrice] = useState("");
  const [unitPriceSource, setUnitPriceSource] = useState<"empty" | "manual" | "commitment">("empty");
  const [discount, setDiscount] = useState("");
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("mpesa");
  const [paymentReference, setPaymentReference] = useState("");
  const [saleBlockId, setSaleBlockId] = useState<string | null>(null);
  const [stockProductName, setStockProductName] = useState("");

  const [lossQuantity, setLossQuantity] = useState("");
  const [lossReason, setLossReason] = useState("");
  const [countQuantity, setCountQuantity] = useState("");
  const [issueQuantity, setIssueQuantity] = useState("");
  const [issuePurpose, setIssuePurpose] = useState("");

  const topPadding = Platform.OS === "web" ? 58 : insets.top + 8;
  const today = todayKey();
  const seasonId = activeSeason?.id;
  const saleContextKey = `${activeFarm?.id ?? ""}:${seasonId ?? ""}`;
  const previousSaleContextKey = useRef(saleContextKey);
  const seasonBlocks = useMemo(() => getSeasonBlocks(activeSeason), [activeSeason]);
  const farmProductFallback = activeFarm?.crop_type || "Farm produce";
  const cropOfBlock = useCallback((blockId: string) => {
    const block = seasonBlocks.find((item) => item.id === blockId);
    return activeSeason && block ? blockCropTemplate(activeSeason, block).cropType : null;
  }, [activeSeason, seasonBlocks]);
  const blockProductNames = useMemo(
    () => Object.fromEntries(seasonBlocks.map((block) => [block.id, cropOfBlock(block.id) || farmProductFallback])),
    [cropOfBlock, farmProductFallback, seasonBlocks],
  );
  const seasonProductNames = useMemo(
    () => uniqueProductNames(Object.values(blockProductNames)),
    [blockProductNames],
  );
  const stockProductOptions = useMemo(
    () => uniqueProductNames([...seasonProductNames, farmProductFallback], farmProductFallback),
    [farmProductFallback, seasonProductNames],
  );
  const selectedStockProduct = stockProductOptions.includes(stockProductName)
    ? stockProductName
    : stockProductOptions[0] || farmProductFallback;
  const resolvedSaleBlockId = saleBlockId && seasonBlocks.some((block) => block.id === saleBlockId)
    ? saleBlockId
    : seasonBlocks.length === 1 ? seasonBlocks[0].id : null;
  const productName = resolveSaleProductName(
    resolvedSaleBlockId,
    blockProductNames,
    seasonProductNames,
    farmProductFallback,
  );
  const mustSelectSaleBlock = requiresBlockSelection(seasonProductNames);
  const {
    canViewStock,
    canConfirmSales,
    canApproveDiscounts,
    canApproveVoids,
    canViewSalesManagement,
  } = getSalesCapabilities(role);

  useEffect(() => {
    setTab(role === "storekeeper" ? "stock" : "entry");
  }, [role]);

  useEffect(() => {
    if (previousSaleContextKey.current === saleContextKey) return;
    previousSaleContextKey.current = saleContextKey;
    setSaleBlockId(null);
    if (unitPriceSource === "commitment") {
      setUnitPrice("");
      setUnitPriceSource("empty");
    }
  }, [saleContextKey, unitPriceSource]);

  useEffect(() => { setPosStaff(null); }, [activeFarm?.id]);

  useEffect(() => () => {
    commitmentLoadRequest.current.next();
  }, []);

  const load = useCallback(async () => {
    const requestId = commitmentLoadRequest.current.next();
    if (!activeFarm?.id || !seasonId) {
      setCommitments([]);
      setCommitmentsLoading(false);
      setCommitmentsLookupFailed(false);
      setSales([]);
      setLosses([]);
      setCounts([]);
      setIssues([]);
      setRole("none");
      setCurrentUserId("");
      setLoading(false);
      return;
    }
    setCommitments([]);
    setCommitmentsLoading(true);
    setCommitmentsLookupFailed(false);
    void listCommitments(activeFarm.id)
      .then((rows) => {
        if (commitmentLoadRequest.current.isCurrent(requestId)) setCommitments(rows);
      })
      .catch((error) => {
        console.warn("[sales] Buyer commitment suggestions unavailable:", error);
        if (commitmentLoadRequest.current.isCurrent(requestId)) {
          setCommitments([]);
          setCommitmentsLookupFailed(true);
        }
      })
      .finally(() => {
        if (commitmentLoadRequest.current.isCurrent(requestId)) setCommitmentsLoading(false);
      });
    try {
      const [{ data: { session } }, farmRole] = await Promise.all([
        supabase.auth.getSession(),
        getFarmRole(activeFarm.id),
      ]);
      if (!commitmentLoadRequest.current.isCurrent(requestId)) return;
      setCurrentUserId(session?.user.id || "");
      setRole(farmRole);
      const salesData = await getSales(activeFarm.id, seasonId);
      if (!commitmentLoadRequest.current.isCurrent(requestId)) return;
      setSales(salesData);
      if (["admin", "owner", "manager", "storekeeper"].includes(farmRole)) {
        const [lossData, countData, issueData] = await Promise.all([
          getStockLosses(activeFarm.id, seasonId),
          getStockCounts(activeFarm.id, seasonId),
          getStockIssues(activeFarm.id, seasonId),
        ]);
        if (!commitmentLoadRequest.current.isCurrent(requestId)) return;
        setLosses(lossData);
        setCounts(countData);
        setIssues(issueData);
      } else {
        setLosses([]);
        setCounts([]);
        setIssues([]);
      }
    } catch (error: any) {
      if (commitmentLoadRequest.current.isCurrent(requestId) && !isNetworkError(error)) {
        Alert.alert("Could not load sales control", error?.message || "Check your connection and try again.");
      }
    } finally {
      if (commitmentLoadRequest.current.isCurrent(requestId)) setLoading(false);
    }
  }, [activeFarm?.id, seasonId]);

  useFocusEffect(useCallback(() => {
    setLoading(true);
    void load();
    const refreshTimer = setInterval(() => { void load(); }, 15_000);
    return () => {
      clearInterval(refreshTimer);
      commitmentLoadRequest.current.next();
    };
  }, [load, pendingCount]));

  const subtotal = (parseDecimalInput(quantityKg) ?? 0) * (parseDecimalInput(unitPrice) ?? 0);
  const discountValue = discount.trim() ? parseDecimalInput(discount) ?? 0 : 0;
  const total = subtotal - discountValue;

  const todaySales = useMemo(
    () => sales.filter((sale) => localDateKey(new Date(sale.created_at)) === todayKey()),
    [sales],
  );
  const todayClosedSales = useMemo(
    () => todaySales.filter((sale) => COUNTED_SALE_STATUSES.includes(sale.status)),
    [todaySales],
  );
  const myPendingSales = useMemo(
    () => sales.filter((sale) =>
      sale.seller_id === currentUserId && PENDING_SALE_STATUSES.includes(sale.status)
    ),
    [currentUserId, sales],
  );
  const recentBuyers = useMemo(() => {
    const seen = new Set<string>();
    return [...sales]
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
      .flatMap((sale) => {
        const name = sale.buyer_name.trim();
        const normalized = name.toLocaleLowerCase();
        if (!name || normalized === WALK_IN_BUYER.toLocaleLowerCase() || seen.has(normalized)) return [];
        seen.add(normalized);
        return [name];
      })
      .slice(0, 4);
  }, [sales]);
  const isWalkInBuyer = buyerName.trim().toLocaleLowerCase() === WALK_IN_BUYER.toLocaleLowerCase();
  // Buyers already used in earlier sales: a few letters suggest them, and a name not on the list
  // is a new buyer, so an optional phone or ID can be added.
  const knownBuyers = Array.from(new Set(
    sales.map((sale) => sale.buyer_name.trim()).filter((name) => name && name.toLocaleLowerCase() !== WALK_IN_BUYER.toLocaleLowerCase()),
  ));
  const typedBuyer = buyerName.trim().toLocaleLowerCase();
  const buyerMatches = typedBuyer && !isWalkInBuyer
    ? knownBuyers.filter((name) => name.toLocaleLowerCase().startsWith(typedBuyer) && name.toLocaleLowerCase() !== typedBuyer).slice(0, 5)
    : [];
  const isNewBuyer = Boolean(typedBuyer) && !isWalkInBuyer && !knownBuyers.some((name) => name.toLocaleLowerCase() === typedBuyer);
  const commitmentSuggestion = useMemo(() => {
    if (!buyerName.trim() || isWalkInBuyer || !seasonId || commitmentsLoading || commitmentsLookupFailed
      || (mustSelectSaleBlock && !resolvedSaleBlockId)) {
      return null;
    }
    return commitmentSuggestionForSale(
      commitments,
      sales,
      {
        buyer_name: buyerName,
        product_name: productName,
        block_id: resolvedSaleBlockId,
      },
      today,
      seasonId,
      cropOfBlock,
    );
  }, [
    buyerName,
    commitments,
    commitmentsLoading,
    commitmentsLookupFailed,
    cropOfBlock,
    isWalkInBuyer,
    mustSelectSaleBlock,
    productName,
    resolvedSaleBlockId,
    sales,
    seasonId,
    today,
  ]);
  const handleBuyerNameChange = (value: string) => {
    if (unitPriceSource === "commitment") {
      setUnitPrice("");
      setUnitPriceSource("empty");
    }
    setBuyerName(value);
    const earlier = sales.find((sale) => sale.buyer_name.trim().toLocaleLowerCase() === value.trim().toLocaleLowerCase() && sale.buyer_contact);
    setBuyerContact(earlier?.buyer_contact ?? "");
  };
  const handleSaleBlockChange = (blockId: string | null) => {
    if (unitPriceSource === "commitment") {
      setUnitPrice("");
      setUnitPriceSource("empty");
    }
    setSaleBlockId(blockId);
  };
  const handleUnitPriceChange = (value: string) => {
    setUnitPrice(value);
    setUnitPriceSource(value.trim() ? "manual" : "empty");
  };
  const handleUseAgreedPrice = () => {
    const commitment = commitmentSuggestion?.kind === "single"
      ? commitmentSuggestion.matches[0]
      : null;
    if (!commitment) return;
    const value = suggestedPriceInputValue(unitPrice, commitment.agreed_price_kes);
    if (value === null) return;
    setUnitPrice(value);
    setUnitPriceSource("commitment");
  };
  const orderedSales = useMemo(
    () => [...sales].sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()),
    [sales],
  );
  const visibleSales = showAllSales ? orderedSales : orderedSales.slice(0, 3);
  const stockReconciliation = useMemo(() => calculateStockReconciliation({
    productName: selectedStockProduct,
    fallbackProductName: farmProductFallback,
    blockProductNames,
    harvest: harvestRecords.filter((record) =>
      record.farm_id === activeFarm?.id && record.season_id === seasonId
    ),
    sales,
    losses,
    issues,
    counts,
    today,
  }), [
    activeFarm?.id,
    blockProductNames,
    counts,
    farmProductFallback,
    harvestRecords,
    issues,
    losses,
    sales,
    seasonId,
    selectedStockProduct,
    today,
  ]);
  const {
    harvestedKg: seasonHarvestKg,
    todayHarvestedKg: todayHarvestKg,
    soldKg,
    pendingPosKg,
    lostKg,
    todayLostKg,
    issuedKg,
    expectedStockKg,
    latestConfirmedCount,
    stockVarianceKg: stockVariance,
  } = stockReconciliation;
  const todayRevenue = todayClosedSales
    .reduce((sum, sale) => sum + (Number(sale.total_kes) || 0), 0);

  const handleCreateSale = async () => {
    if (!activeFarm?.id || !seasonId) return;
    if (mustSelectSaleBlock && !resolvedSaleBlockId) {
      Alert.alert("Choose a crop block", "Select the planting block for this sale so it is recorded against the correct crop.");
      return;
    }
    const qty = parseDecimalInput(quantityKg);
    const price = parseDecimalInput(unitPrice);
    const parsedDiscount = discount.trim() ? parseDecimalInput(discount) : 0;
    const discountAmount = parsedDiscount ?? 0;
    if (!buyerName.trim()) { Alert.alert("Buyer required", "Enter the buyer’s name."); return; }
    if (qty === null || qty <= 0 || price === null || price < 0) {
      Alert.alert("Check sale amount", "Enter a positive quantity and a valid price per kg.");
      return;
    }
    if (parsedDiscount === null || discountAmount < 0 || discountAmount > qty * price) {
      Alert.alert("Check discount", "Discount must be between zero and the sale subtotal.");
      return;
    }
    if (activeSeason?.status === "closed") {
      Alert.alert("Crop cycle closed", CLOSED_SEASON_MESSAGE);
      return;
    }
    setSaving(true);
    try {
      const result = await createSale({
        farmId: activeFarm.id,
        seasonId,
        blockId: resolvedSaleBlockId,
        productName,
        buyerName,
        buyerContact: isNewBuyer || buyerContact ? buyerContact : "",
        quantityKg: qty,
        unitPriceKes: price,
        discountKes: discountAmount,
        paymentMethod,
        paymentReference,
        staff: posStaff,
      });
      const { sale, queued } = result;
      setSales((previous) => [sale, ...previous.filter((item) => item.id !== sale.id)]);
      setBuyerName("");
      setBuyerContact("");
      setQuantityKg("");
      setUnitPrice("");
      setUnitPriceSource("empty");
      setDiscount("");
      setShowDiscountDetails(false);
      setPaymentReference("");
      Alert.alert(
        queued ? "Sale saved on this phone" : "Sale saved",
        queued ? `${sale.receipt_number} will sync when the internet returns.` : sale.receipt_number,
      );
    } catch (error: any) {
      Alert.alert("Could not record sale", error?.message || "Try again.");
    } finally {
      setSaving(false);
    }
  };

  const handlePastePaymentReference = async () => {
    try {
      const clipboardText = (await Clipboard.getStringAsync()).trim();
      if (!clipboardText) {
        Alert.alert("Clipboard is empty", "Copy the M-Pesa or bank reference, then tap Paste.");
        return;
      }
      setPaymentReference(clipboardText);
    } catch (error: any) {
      Alert.alert("Could not read clipboard", error?.message || "Paste the reference into the field instead.");
    }
  };

  const handlePrintReceipt = async (sale: SaleRecord) => {
    if (!COUNTED_SALE_STATUSES.includes(sale.status)) {
      Alert.alert("Sale not confirmed", "A receipt is available after a different cashier confirms payment.");
      return;
    }
    try {
      await printSaleReceipt(sale, activeFarm?.name || "Farm Diary");
    } catch (error: any) {
      Alert.alert(
        "Receipt not printed",
        error?.message || "Check the Android print service or printer connection on this device, then try again.",
      );
    }
  };

  const submitReview = async () => {
    if (!review || !reason.trim()) {
      Alert.alert("Reason required", "Add a note so the review is auditable.");
      return;
    }
    setSaving(true);
    try {
      const request = review;
      const checkNote = reason;
      let checkedSaleStatus: "recorded" | "discount_pending" | null = null;
      if (request.action === "check") {
        await checkSale(request.sale.id, checkNote);
        checkedSaleStatus = statusAfterCashierCheck(request.sale);
        setSales((previous) => previous.map((sale) => sale.id === request.sale.id
          ? {
              ...sale,
              status: checkedSaleStatus!,
              check_note: checkNote,
              checked_by: currentUserId,
              checked_at: new Date().toISOString(),
            }
          : sale));
      }
      if (request.action === "discount") await approveSaleDiscount(request.sale.id, checkNote);
      if (request.action === "voidRequest") await voidSale(request.sale.id, checkNote);
      if (request.action === "voidApproval") await approveSaleVoid(request.sale.id, checkNote);
      setReview(null);
      setReason("");
      await load();
      if (request.action === "check") {
        if (checkedSaleStatus === "recorded") {
          await handlePrintReceipt({ ...request.sale, status: "recorded", check_note: checkNote });
        } else {
          Alert.alert(
            "Sale confirmed",
            "Payment is confirmed, but the discount still needs manager approval. The receipt can be printed after approval.",
          );
        }
      }
    } catch (error: any) {
      Alert.alert("Review was not saved", error?.message || "Try again.");
    } finally {
      setSaving(false);
    }
  };

  const runStockAction = async (action: () => Promise<void>, successMessage: string): Promise<boolean> => {
    setSaving(true);
    try {
      await action();
      await load();
      Alert.alert("Saved", successMessage);
      return true;
    } catch (error: any) {
      Alert.alert("Could not save stock record", error?.message || "Try again.");
      return false;
    } finally {
      setSaving(false);
    }
  };

  const handleRecordLoss = async () => {
    if (!activeFarm?.id || !seasonId) return;
    const qty = parseDecimalInput(lossQuantity);
    if (qty === null || qty <= 0 || !lossReason.trim()) {
      Alert.alert("Complete loss details", "Enter a positive quantity and explain the loss.");
      return;
    }
    const saved = await runStockAction(() => recordStockLoss({
      farmId: activeFarm.id!, seasonId, productName: selectedStockProduct, quantityKg: qty, reason: lossReason,
    }), "Loss added to the stock ledger.");
    if (saved) {
      setLossQuantity("");
      setLossReason("");
    }
  };

  const handleRecordCount = async () => {
    if (!activeFarm?.id || !seasonId) return;
    const qty = parseDecimalInput(countQuantity);
    if (qty === null || qty < 0) {
      Alert.alert("Check stock count", "Enter the physical quantity in kg.");
      return;
    }
    const saved = await runStockAction(() => recordStockCount({
      farmId: activeFarm.id!, seasonId, productName: selectedStockProduct, quantityKg: qty,
    }), "Count saved. A different team member must confirm it.");
    if (saved) setCountQuantity("");
  };

  const handleRequestIssue = async () => {
    if (!activeFarm?.id || !seasonId) return;
    const qty = parseDecimalInput(issueQuantity);
    if (qty === null || qty <= 0 || !issuePurpose.trim()) {
      Alert.alert("Complete issue details", "Enter a positive quantity and the reason for issuing stock.");
      return;
    }
    const saved = await runStockAction(() => requestStockIssue({
      farmId: activeFarm.id!, seasonId, productName: selectedStockProduct, quantityKg: qty, purpose: issuePurpose,
    }), "Issue request sent for manager approval.");
    if (saved) {
      setIssueQuantity("");
      setIssuePurpose("");
    }
  };

  if (loading) {
    return (
      <View style={[styles.centered, { paddingTop: topPadding }]}>
        <ActivityIndicator color={COLORS.primary} />
        <Text style={styles.helperText}>Loading sales ledger…</Text>
      </View>
    );
  }

  if (!activeFarm || !activeSeason) {
    return (
      <View style={[styles.centered, { paddingTop: topPadding }]}>
        <Text style={styles.title}>Sales control</Text>
        <Text style={styles.helperText}>Select a farm and active season before recording sales.</Text>
      </View>
    );
  }

  if (role === "none") {
    return (
      <View style={[styles.centered, { paddingTop: topPadding }]}>
        <Text style={styles.title}>Sales control</Text>
        <Text style={styles.helperText}>This account does not have a role on the selected farm.</Text>
      </View>
    );
  }

  return (
    <>
      <ScrollView
        style={styles.container}
        contentContainerStyle={{ paddingTop: topPadding, paddingBottom: insets.bottom + 34 }}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.header}>
          <Pressable onPress={() => router.back()} style={styles.backButton} accessibilityLabel="Go back">
            <Ionicons name="chevron-back" size={22} color={COLORS.text} />
          </Pressable>
          <View style={{ flex: 1 }}>
            <Text style={styles.title}>Sales control</Text>
            <Text style={styles.subtitle}>{activeFarm.name} · {activeSeason.season_name}</Text>
          </View>
          <View style={styles.roleBadge}><Text style={styles.roleBadgeText}>{roleLabel(role)}</Text></View>
        </View>

        {canViewSalesManagement || canViewStock ? (
          <View style={styles.tabs}>
            {role !== "storekeeper" ? (
              <Pressable
                style={[styles.tab, tab === "entry" && styles.tabActive]}
                onPress={() => setTab("entry")}
                accessibilityRole="tab"
                accessibilityState={{ selected: tab === "entry" }}
              >
                <Text style={[styles.tabText, tab === "entry" && styles.tabTextActive]}>Record sale</Text>
              </Pressable>
            ) : null}
            {canViewSalesManagement ? (
              <Pressable
                style={[styles.tab, tab === "ledger" && styles.tabActive]}
                onPress={() => setTab("ledger")}
                accessibilityRole="tab"
                accessibilityState={{ selected: tab === "ledger" }}
              >
                <Text style={[styles.tabText, tab === "ledger" && styles.tabTextActive]}>Sales ledger</Text>
              </Pressable>
            ) : null}
            {canViewStock ? (
              <Pressable
                style={[styles.tab, tab === "stock" && styles.tabActive]}
                onPress={() => setTab("stock")}
                accessibilityRole="tab"
                accessibilityState={{ selected: tab === "stock" }}
              >
                <Text style={[styles.tabText, tab === "stock" && styles.tabTextActive]}>Stock control</Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}

        {tab === "entry" && role !== "storekeeper" ? (
          <>
            <QuickSale
              farmId={activeFarm.id!}
              seasonId={activeSeason.id}
              seasonClosed={activeSeason.status === "closed"}
              blocks={seasonBlocks.map((block) => ({ id: block.id, crop: cropOfBlock(block.id) || farmProductFallback }))}
              sales={sales}
              role={role}
              userId={currentUserId}
              onChanged={load}
              onPrint={handlePrintReceipt}
              staff={posStaff}
              onStaffChange={setPosStaff}
            />
            {canApproveDiscounts ? (
              <Pressable style={styles.salesListToggle} onPress={() => setShowDetailedSale((shown) => !shown)} accessibilityRole="button">
                <Text style={styles.salesListToggleText}>
                  {showDetailedSale ? "Hide detailed sale" : "Detailed sale (discount, buyer commitment)"}
                </Text>
              </Pressable>
            ) : null}
          </>
        ) : null}

        {tab === "entry" && showDetailedSale && role !== "storekeeper" ? (
          <Pressable
            style={styles.commitmentsLink}
            onPress={() => router.push("/buyer-commitments" as Href)}
            accessibilityRole="button"
          >
            <Ionicons name="people-outline" size={17} color={COLORS.primary} />
            <Text style={styles.commitmentsLinkText}>View buyer commitments</Text>
            <Ionicons name="chevron-forward" size={16} color={COLORS.primary} />
          </Pressable>
        ) : null}

        {tab === "entry" && showDetailedSale && myPendingSales.length > 0 ? (
          <View style={styles.posPendingCard}>
            <Text style={styles.posPendingTitle}>Waiting for cashier confirmation</Text>
            {myPendingSales.slice(0, 3).map((sale) => (
              <View key={sale.id} style={styles.posPendingRow}>
                <Text style={styles.posPendingMeta}>
                  {sale.receipt_number} · {sale.buyer_name} · {formatKES(sale.total_kes)}
                </Text>
                <Text style={styles.smallNote}>
                  {sale.localSyncState === "queued"
                    ? "Saved on this phone · waiting to sync"
                    : "Synced · waiting for POS confirmation"}
                </Text>
              </View>
            ))}
          </View>
        ) : null}

        {tab === "entry" && showDetailedSale && role !== "storekeeper" ? (
          <>
            <View style={styles.card}>
              <Text style={styles.cardTitle}>Record sale</Text>
              <Text style={styles.helperTextLeft}>
                Use this only for a discount or an agreed buyer price.
              </Text>
              <SyncBadge />
              {seasonBlocks.length > 1 ? (
                <>
                  <Text style={styles.fieldLabel}>
                    Planting block{mustSelectSaleBlock ? "" : " (optional)"}
                  </Text>
                  <View style={styles.chipRow}>
                    {!mustSelectSaleBlock ? (
                      <Pressable
                        style={[styles.chip, saleBlockId === null && styles.chipActive]}
                        onPress={() => handleSaleBlockChange(null)}
                      >
                        <Text style={[styles.chipText, saleBlockId === null && styles.chipTextActive]}>All blocks</Text>
                      </Pressable>
                    ) : null}
                    {seasonBlocks.map((block) => (
                      <Pressable
                        key={block.id}
                        style={[styles.chip, saleBlockId === block.id && styles.chipActive]}
                        onPress={() => handleSaleBlockChange(block.id)}
                      >
                        <Text style={[styles.chipText, saleBlockId === block.id && styles.chipTextActive]}>
                          {mustSelectSaleBlock ? `${block.name} · ${cropOfBlock(block.id)}` : block.name}
                        </Text>
                      </Pressable>
                    ))}
                  </View>
                  {mustSelectSaleBlock && !resolvedSaleBlockId ? (
                    <Text style={styles.smallNote}>
                      This crop cycle has more than one crop. Choose its block before entering the sale.
                    </Text>
                  ) : null}
                </>
              ) : null}
              <Text style={styles.fieldLabel}>Buyer</Text>
              <View style={styles.buyerShortcuts}>
                <View style={styles.chipRow}>
                  <Pressable
                    style={[styles.chip, isWalkInBuyer && styles.chipActive]}
                    onPress={() => handleBuyerNameChange(WALK_IN_BUYER)}
                    accessibilityRole="button"
                    accessibilityState={{ selected: isWalkInBuyer }}
                    testID="sale-walk-in-buyer"
                  >
                    <Text style={[styles.chipText, isWalkInBuyer && styles.chipTextActive]}>Walk-in buyer</Text>
                  </Pressable>
                  {recentBuyers.map((buyer) => {
                    const selected = buyerName.trim().toLocaleLowerCase() === buyer.toLocaleLowerCase();
                    return (
                      <Pressable
                        key={buyer}
                        style={[styles.chip, selected && styles.chipActive]}
                        onPress={() => handleBuyerNameChange(buyer)}
                        accessibilityRole="button"
                        accessibilityState={{ selected }}
                      >
                        <Text style={[styles.chipText, selected && styles.chipTextActive]}>{buyer}</Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>
              {isWalkInBuyer ? (
                <View style={styles.walkInSelected}>
                  <Text style={styles.walkInSelectedText}>Walk-in buyer selected</Text>
                  <Pressable
                    onPress={() => handleBuyerNameChange("")}
                    accessibilityRole="button"
                    testID="sale-change-buyer"
                  >
                    <Text style={styles.changeBuyerText}>Enter a name</Text>
                  </Pressable>
                </View>
              ) : (
                <>
                  <TextInput
                    style={styles.input}
                    value={buyerName}
                    onChangeText={handleBuyerNameChange}
                    placeholder="Buyer name or business"
                    placeholderTextColor={COLORS.textMuted}
                    accessibilityLabel="Buyer name"
                    testID="sale-buyer-name"
                  />
                  {buyerMatches.length ? (
                    <View style={styles.chipRow}>
                      {buyerMatches.map((name) => (
                        <Pressable key={name} style={styles.chip} onPress={() => handleBuyerNameChange(name)} accessibilityRole="button">
                          <Text style={styles.chipText}>{name}</Text>
                        </Pressable>
                      ))}
                    </View>
                  ) : null}
                  {isNewBuyer ? (
                    <TextInput
                      style={styles.input}
                      value={buyerContact}
                      onChangeText={setBuyerContact}
                      placeholder="Phone or ID (optional)"
                      placeholderTextColor={COLORS.textMuted}
                      accessibilityLabel="Buyer phone or ID, optional"
                      testID="sale-buyer-contact"
                    />
                  ) : null}
                </>
              )}
              <View style={styles.row}>
                <View style={styles.flexField}>
                  <Text style={styles.fieldLabel}>Quantity (kg)</Text>
                  <TextInput style={styles.input} value={quantityKg} onChangeText={setQuantityKg} keyboardType="decimal-pad" placeholder="0" placeholderTextColor={COLORS.textMuted} />
                </View>
                <View style={styles.flexField}>
                  <Text style={styles.fieldLabel}>Price per kg (KES)</Text>
                  <TextInput style={styles.input} value={unitPrice} onChangeText={handleUnitPriceChange} keyboardType="decimal-pad" placeholder="0" placeholderTextColor={COLORS.textMuted} />
                </View>
              </View>
              {buyerName.trim() && !isWalkInBuyer ? (
                commitmentsLoading ? (
                  <View style={styles.commitmentNotice}>
                    <ActivityIndicator size="small" color={COLORS.primary} />
                    <Text style={styles.commitmentNoticeText}>Checking for an active buyer commitment…</Text>
                  </View>
                ) : commitmentsLookupFailed ? (
                  <View style={styles.commitmentNotice}>
                    <Ionicons name="information-circle-outline" size={17} color={COLORS.textSecondary} />
                    <Text style={styles.commitmentNoticeText}>Commitment details are unavailable. You can still record the sale normally.</Text>
                  </View>
                ) : commitmentSuggestion?.kind === "ambiguous" ? (
                  <View style={[styles.commitmentNotice, styles.commitmentNoticeWarning]}>
                    <Ionicons name="alert-circle-outline" size={17} color={COLORS.amberDark} />
                    <Text style={[styles.commitmentNoticeText, styles.commitmentNoticeWarningText]}>
                      {commitmentSuggestion.matches.length} active commitments match this buyer and crop. No price or volume suggestion is shown.
                    </Text>
                  </View>
                ) : commitmentSuggestion?.kind === "none" ? (
                  <View style={styles.commitmentNotice}>
                    <Ionicons name="information-circle-outline" size={17} color={COLORS.textSecondary} />
                    <Text style={styles.commitmentNoticeText}>No active commitment matches this buyer and crop.</Text>
                  </View>
                ) : commitmentSuggestion?.kind === "single" && commitmentSuggestion.progress ? (
                  <View style={styles.commitmentSuggestion}>
                    <View style={styles.commitmentSuggestionHeader}>
                      <Ionicons name="pricetag-outline" size={17} color={COLORS.primary} />
                      <Text style={styles.commitmentSuggestionTitle}>Active buyer commitment</Text>
                    </View>
                    <View style={styles.commitmentSuggestionVolume}>
                      <Text style={styles.commitmentSuggestionLabel}>Remaining this week</Text>
                      <Text style={styles.commitmentSuggestionValue}>
                        {formatKg(commitmentSuggestion.progress.remainingKg)}
                      </Text>
                    </View>
                    {commitmentSuggestion.matches[0].agreed_price_kes != null ? (
                      <View style={styles.commitmentSuggestionPrice}>
                        <Text style={styles.commitmentSuggestionText}>
                          Agreed price: {formatKES(commitmentSuggestion.matches[0].agreed_price_kes)}/kg
                        </Text>
                        {unitPrice.trim() === "" ? (
                          <Pressable
                            style={styles.useAgreedPriceButton}
                            onPress={handleUseAgreedPrice}
                            accessibilityRole="button"
                            testID="sale-use-commitment-price"
                          >
                            <Text style={styles.useAgreedPriceText}>Use agreed price</Text>
                          </Pressable>
                        ) : (
                          <Text style={styles.commitmentSuggestionNote}>Your entered price is unchanged.</Text>
                        )}
                      </View>
                    ) : (
                      <Text style={styles.commitmentSuggestionNote}>No agreed price is saved. Enter the sale price normally.</Text>
                    )}
                    <Text style={styles.commitmentSuggestionNote}>
                      This is a guide only; the weekly target does not limit this sale.
                    </Text>
                  </View>
                ) : null
              ) : null}
              {showDiscountDetails ? (
                <>
                  <View style={styles.row}>
                    <View style={styles.flexField}>
                      <Text style={styles.fieldLabel}>Discount (KES)</Text>
                      <TextInput style={styles.input} value={discount} onChangeText={setDiscount} keyboardType="decimal-pad" placeholder="0" placeholderTextColor={COLORS.textMuted} />
                    </View>
                    <View style={[styles.flexField, styles.totalPreview]}>
                      <Text style={styles.totalPreviewLabel}>Total</Text>
                      <Text style={styles.totalPreviewValue}>{formatKES(Math.max(0, total))}</Text>
                    </View>
                  </View>
                  <Text style={styles.smallNote}>Discounts need manager approval.</Text>
                  <Pressable
                    style={styles.discountRemove}
                    onPress={() => {
                      setDiscount("");
                      setShowDiscountDetails(false);
                    }}
                  >
                    <Text style={styles.discountRemoveText}>Remove discount</Text>
                  </Pressable>
                </>
              ) : (
                <View style={styles.row}>
                  <Pressable style={[styles.flexField, styles.discountToggle]} onPress={() => setShowDiscountDetails(true)}>
                    <Ionicons name="add-circle-outline" size={18} color={COLORS.primary} />
                    <Text style={styles.discountToggleText}>Add discount</Text>
                  </Pressable>
                  <View style={[styles.flexField, styles.totalPreview]}>
                    <Text style={styles.totalPreviewLabel}>Total</Text>
                    <Text style={styles.totalPreviewValue}>{formatKES(Math.max(0, total))}</Text>
                  </View>
                </View>
              )}
              <Text style={styles.fieldLabel}>Payment details for POS confirmation</Text>
              <View style={styles.chipRow}>
                {PAYMENT_METHODS.map((method) => (
                  <Pressable
                    key={method.value}
                    style={[styles.chip, paymentMethod === method.value && styles.chipActive]}
                    onPress={() => setPaymentMethod(method.value)}
                  >
                    <Text style={[styles.chipText, paymentMethod === method.value && styles.chipTextActive]}>{method.label}</Text>
                  </Pressable>
                ))}
              </View>
              {paymentMethod !== "cash" ? (
                <>
                  <Text style={styles.fieldLabel}>Payment reference</Text>
                  <View style={styles.referenceRow}>
                    <TextInput
                      style={[styles.input, styles.referenceInput]}
                      value={paymentReference}
                      onChangeText={setPaymentReference}
                      autoCapitalize="characters"
                      placeholder="M-Pesa / bank transaction code"
                      placeholderTextColor={COLORS.textMuted}
                      accessibilityLabel="Payment reference"
                      testID="sale-payment-reference"
                    />
                    <Pressable
                      style={styles.pasteButton}
                      onPress={handlePastePaymentReference}
                      accessibilityRole="button"
                      accessibilityLabel="Paste payment reference from clipboard"
                      testID="sale-paste-reference"
                    >
                      <Ionicons name="clipboard-outline" size={18} color={COLORS.primary} />
                      <Text style={styles.pasteButtonText}>Paste</Text>
                    </Pressable>
                  </View>
                </>
              ) : null}
              <Pressable style={[styles.primaryButton, saving && styles.buttonDisabled]} onPress={handleCreateSale} disabled={saving} testID="sale-create">
                {saving ? <ActivityIndicator color={COLORS.white} /> : <Text style={styles.primaryButtonText}>Save sale</Text>}
              </Pressable>
              <Text style={styles.smallNote}>Send payment to the farm till/paybill or farm account, not a worker’s personal number.</Text>
            </View>

          </>
        ) : null}

        {tab === "ledger" && canViewSalesManagement ? (
          <>
            <View style={styles.todayCard}>
              <View style={styles.todayIcon}><Ionicons name="receipt-outline" size={19} color={COLORS.primary} /></View>
              <View style={{ flex: 1 }}>
                <Text style={styles.todayLabel}>Today’s sales closed at POS</Text>
                <Text style={styles.todayValue}>{formatKES(todayRevenue)}</Text>
              </View>
              <Text style={styles.todayCount}>{todayClosedSales.length} sale{todayClosedSales.length === 1 ? "" : "s"}</Text>
            </View>

            <View style={styles.sectionHeader}>
              <Text style={styles.cardTitle}>Sales ledger</Text>
              <Text style={styles.helperText}>{sales.length} entr{sales.length === 1 ? "y" : "ies"}</Text>
            </View>
            {sales.length ? visibleSales.map((sale) => {
              const isOwnSale = sale.seller_id === currentUserId;
              const hasDiscountApproval = Boolean(sale.discount_approved_at);
              const checkedAt = sale.checked_at;
              return (
                <View key={sale.id} style={styles.saleCard}>
                  <View style={styles.saleTopRow}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.saleBuyer}>{sale.buyer_name}</Text>
                      <Text style={styles.saleMeta}>{sale.receipt_number} · {new Date(sale.created_at).toLocaleString()}</Text>
                  <Text style={styles.saleMeta}>{getSeasonBlockName(activeSeason, sale.block_id)}</Text>
                    </View>
                    <View style={[styles.statusPill, sale.status === "recorded" ? styles.statusGood : sale.status === "voided" ? styles.statusMuted : styles.statusPending]}>
                      <Text style={styles.statusText}>{statusLabel(sale.status)}</Text>
                    </View>
                  </View>
                  <View style={styles.saleDetails}>
                    <Text style={styles.saleDetailText}>{sale.quantity_kg} {sale.unit || "kg"} × {formatKES(sale.unit_price_kes)}</Text>
                    <Text style={styles.saleTotal}>{formatKES(sale.total_kes)}</Text>
                  </View>
                  <Text style={styles.saleMeta}>
                    Served by: {sale.staff_name || sale.seller_email || sale.seller_id.slice(0, 8)}
                    {sale.payment_reference ? ` · Ref: ${sale.payment_reference}` : ` · ${sale.payment_method.toUpperCase()}`}
                  </Text>
                  {checkedAt ? <Text style={styles.saleMeta}>Checked by {sale.checked_by_email || "another team member"} · {new Date(checkedAt).toLocaleString()}</Text> : null}
                  {sale.check_note ? <Text style={styles.saleMeta}>Checker note: {sale.check_note}</Text> : null}
                  {sale.discount_kes > 0 ? <Text style={styles.saleMeta}>Discount: {formatKES(sale.discount_kes)}{sale.discount_approved_by_email ? ` · approved by ${sale.discount_approved_by_email}` : " · awaiting approval"}</Text> : null}
                  {sale.discount_approval_reason ? <Text style={styles.saleMeta}>Discount note: {sale.discount_approval_reason}</Text> : null}
                  {sale.void_requested_by_email ? <Text style={styles.saleMeta}>Void requested by {sale.void_requested_by_email}</Text> : null}
                  {sale.voided_by_email ? <Text style={styles.saleMeta}>Void approved by {sale.voided_by_email}</Text> : null}
                  {sale.void_request_reason ? <Text style={styles.saleReason}>Void request: {sale.void_request_reason}</Text> : null}
                  {sale.void_reason ? <Text style={styles.saleReason}>Void approved: {sale.void_reason}</Text> : null}
                  <View style={styles.actionRow}>
                    {canConfirmSales && !checkedAt && PENDING_SALE_STATUSES.includes(sale.status) && sale.seller_id !== currentUserId ? (
                      <Pressable
                        style={styles.outlineAction}
                        onPress={() => { setReason(""); setReview({ action: "check", sale }); }}
                        accessibilityRole="button"
                        testID={`confirm-sale-${sale.id}`}
                      >
                        <Text style={styles.outlineActionText}>Confirm & print</Text>
                      </Pressable>
                    ) : null}
                    {canApproveDiscounts && sale.discount_kes > 0 && !hasDiscountApproval && sale.status !== "voided" ? (
                      <Pressable style={styles.outlineAction} onPress={() => { setReason(""); setReview({ action: "discount", sale }); }}>
                        <Text style={styles.outlineActionText}>Approve discount</Text>
                      </Pressable>
                    ) : null}
                    {(isOwnSale || canApproveDiscounts) && sale.status === "recorded" ? (
                      <Pressable style={styles.dangerAction} onPress={() => { setReason(""); setReview({ action: "voidRequest", sale }); }}>
                        <Text style={styles.dangerActionText}>Delete sale</Text>
                      </Pressable>
                    ) : null}
                    {canApproveVoids && sale.status === "void_requested" ? (
                      <Pressable style={styles.dangerAction} onPress={() => { setReason(""); setReview({ action: "voidApproval", sale }); }}>
                        <Text style={styles.dangerActionText}>Approve void</Text>
                      </Pressable>
                    ) : null}
                    {COUNTED_SALE_STATUSES.includes(sale.status) ? (
                      <Pressable
                        style={styles.outlineAction}
                        onPress={() => handlePrintReceipt(sale)}
                        accessibilityRole="button"
                        accessibilityLabel={`Print receipt ${sale.receipt_number}`}
                        testID={`print-sale-receipt-${sale.id}`}
                      >
                        <Text style={styles.outlineActionText}>Print receipt</Text>
                      </Pressable>
                    ) : null}
                  </View>
                </View>
              );
            }) : (
              <View style={styles.emptyCard}>
                <Ionicons name="receipt-outline" size={22} color={COLORS.textMuted} />
                <Text style={styles.helperText}>Sales entered for this season will appear here.</Text>
              </View>
            )}
            {sales.length > 3 ? (
              <Pressable
                style={styles.salesListToggle}
                onPress={() => setShowAllSales((visible) => !visible)}
                accessibilityRole="button"
                accessibilityState={{ expanded: showAllSales }}
              >
                <Text style={styles.salesListToggleText}>
                  {showAllSales ? "Show recent sales" : `View all sales (${sales.length})`}
                </Text>
              </Pressable>
            ) : null}
          </>
        ) : null}

        {tab === "stock" && canViewStock ? (
          <>
            <View style={styles.reconcileCard}>
              <View style={styles.reconcileHeader}>
                <Text style={styles.cardTitle}>Season-to-date stock reconciliation</Text>
                <Ionicons name="scale-outline" size={20} color={COLORS.primary} />
              </View>
              {stockProductOptions.length > 1 ? (
                <View>
                  <Text style={styles.fieldLabel}>Crop / product</Text>
                  <View style={styles.chipRow}>
                    {stockProductOptions.map((name) => (
                      <Pressable
                        key={name}
                        style={[styles.chip, selectedStockProduct === name && styles.chipActive]}
                        onPress={() => setStockProductName(name)}
                        accessibilityRole="button"
                        accessibilityState={{ selected: selectedStockProduct === name }}
                      >
                        <Text style={[styles.chipText, selectedStockProduct === name && styles.chipTextActive]}>
                          {name}
                        </Text>
                      </Pressable>
                    ))}
                  </View>
                </View>
              ) : null}
              <Text style={styles.helperTextLeft}>
                {selectedStockProduct}: harvested − sales − recorded loss − confirmed issues − counted stock should equal 0 kg.
              </Text>
              <MetricRow label="Harvested" value={`${seasonHarvestKg.toFixed(1)} kg`} />
              <MetricRow label="Sales confirmed at POS" value={`${soldKg.toFixed(1)} kg`} />
              <MetricRow label="Awaiting POS confirmation" value={`${pendingPosKg.toFixed(1)} kg`} />
              <MetricRow label="Recorded losses" value={`${lostKg.toFixed(1)} kg`} />
              <MetricRow label="Confirmed issues out of store" value={`${issuedKg.toFixed(1)} kg`} />
              <MetricRow label="Expected stock" value={`${expectedStockKg.toFixed(1)} kg`} strong />
              <MetricRow
                label="Latest confirmed physical count"
                value={latestConfirmedCount ? `${Number(latestConfirmedCount.quantity_kg).toFixed(1)} kg · ${latestConfirmedCount.count_date}` : "Not counted"}
              />
              <View style={[styles.varianceRow, stockVariance !== null && Math.abs(stockVariance) > 0.01 ? styles.varianceAlert : null]}>
                <Text style={styles.varianceLabel}>Unreconciled difference</Text>
                <Text style={styles.varianceValue}>{stockVariance === null ? "Count required" : `${stockVariance.toFixed(1)} kg`}</Text>
              </View>
              <View style={styles.dailySummary}>
                <Text style={styles.dailySummaryTitle}>Today’s movement</Text>
                <Text style={styles.smallNote}>
                  Harvested {todayHarvestKg.toFixed(1)} kg · sold {stockReconciliation.todaySoldKg.toFixed(1)} kg · awaiting POS {stockReconciliation.todayPendingPosKg.toFixed(1)} kg · loss {todayLostKg.toFixed(1)} kg · {stockReconciliation.todaySalesCount} closed sale{stockReconciliation.todaySalesCount === 1 ? "" : "s"} · {formatKES(stockReconciliation.todaySalesKes)}
                </Text>
              </View>
            </View>

            <View style={styles.card}>
              <Text style={styles.cardTitle}>Daily stock control</Text>
              <Text style={styles.fieldLabel}>Record physical count (kg)</Text>
              <View style={styles.row}>
                <TextInput style={[styles.input, styles.flexField]} value={countQuantity} onChangeText={setCountQuantity} keyboardType="decimal-pad" placeholder="Quantity in store" placeholderTextColor={COLORS.textMuted} />
                <Pressable style={styles.smallButton} onPress={handleRecordCount} disabled={saving}>
                  <Text style={styles.smallButtonText}>Submit count</Text>
                </Pressable>
              </View>
              <Text style={styles.smallNote}>Another team member must confirm each stock count.</Text>
              {counts.filter((count) => count.status === "pending_confirmation").map((count) => (
                <View key={count.id} style={styles.pendingRow}>
                  <Text style={styles.pendingText}>{count.quantity_kg} kg counted · awaiting confirmation</Text>
                  {count.counted_by !== currentUserId ? (
                    <Pressable style={styles.smallButton} onPress={() => runStockAction(() => confirmStockCount(count.id), "Stock count confirmed by a second person.")}>
                      <Text style={styles.smallButtonText}>Confirm</Text>
                    </Pressable>
                  ) : null}
                </View>
              ))}

              <View style={styles.divider} />
              <Text style={styles.fieldLabel}>Record a loss</Text>
              <View style={styles.row}>
                <TextInput style={[styles.input, styles.flexField]} value={lossQuantity} onChangeText={setLossQuantity} keyboardType="decimal-pad" placeholder="Quantity (kg)" placeholderTextColor={COLORS.textMuted} />
              </View>
              <TextInput style={styles.input} value={lossReason} onChangeText={setLossReason} placeholder="Reason for loss" placeholderTextColor={COLORS.textMuted} />
              <Pressable style={styles.secondaryButton} onPress={handleRecordLoss} disabled={saving}>
                <Text style={styles.secondaryButtonText}>Save loss record</Text>
              </Pressable>
            </View>

            <View style={styles.card}>
              <Text style={styles.cardTitle}>Stock issue control</Text>
              <Text style={styles.helperTextLeft}>A manager approves. A different person issues the stock, and another person confirms receipt.</Text>
              <View style={styles.row}>
                <TextInput style={[styles.input, styles.flexField]} value={issueQuantity} onChangeText={setIssueQuantity} keyboardType="decimal-pad" placeholder="Quantity (kg)" placeholderTextColor={COLORS.textMuted} />
              </View>
              <TextInput style={styles.input} value={issuePurpose} onChangeText={setIssuePurpose} placeholder="Purpose / recipient" placeholderTextColor={COLORS.textMuted} />
              <Pressable style={styles.secondaryButton} onPress={handleRequestIssue} disabled={saving}>
                <Text style={styles.secondaryButtonText}>Request stock issue</Text>
              </Pressable>
              {issues.map((issue) => (
                <View key={issue.id} style={styles.issueCard}>
                  <Text style={styles.issueTitle}>{issue.quantity_kg} kg · {issue.purpose}</Text>
                  <Text style={styles.saleMeta}>{issue.status.replace(/_/g, " ")}</Text>
                  <View style={styles.actionRow}>
                    {["admin", "owner", "manager"].includes(role) && issue.status === "pending_approval" ? (
                      <Pressable style={styles.outlineAction} onPress={() => runStockAction(() => approveStockIssue(issue.id), "Stock issue approved.")}>
                        <Text style={styles.outlineActionText}>Approve</Text>
                      </Pressable>
                    ) : null}
                    {["admin", "owner", "manager", "storekeeper"].includes(role) && issue.status === "approved" && issue.approved_by !== currentUserId ? (
                      <Pressable style={styles.outlineAction} onPress={() => runStockAction(() => markStockIssueIssued(issue.id), "Stock issue marked as issued.")}>
                        <Text style={styles.outlineActionText}>Mark issued</Text>
                      </Pressable>
                    ) : null}
                    {issue.status === "issued" && issue.issued_by !== currentUserId ? (
                      <Pressable style={styles.outlineAction} onPress={() => runStockAction(() => confirmStockIssue(issue.id), "Receipt confirmed by a second person.")}>
                        <Text style={styles.outlineActionText}>Confirm receipt</Text>
                      </Pressable>
                    ) : null}
                  </View>
                </View>
              ))}
            </View>
          </>
        ) : null}

      </ScrollView>

      <Modal transparent visible={Boolean(review)} animationType="fade" onRequestClose={() => setReview(null)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.cardTitle}>
              {review?.action === "check" ? "Confirm sale at Sunmi POS"
                : review?.action === "discount" ? "Approve discount"
                : review?.action === "voidRequest" ? "Request sale void"
                : "Approve sale void"}
            </Text>
            <Text style={styles.helperTextLeft}>
              {review?.sale.receipt_number} · {review?.sale.buyer_name} · {formatKES(review?.sale.total_kes || 0)}
            </Text>
            {review?.action === "check" ? (
              <Text style={styles.helperTextLeft}>
                Verify payment at the POS. After confirmation, the Android print window opens so you can choose the Sunmi printer.
              </Text>
            ) : null}
            <TextInput
              style={[styles.input, styles.reasonInput]}
              value={reason}
              onChangeText={setReason}
              placeholder={review?.action === "check" ? "Payment check note or reference" : "Required review reason or note"}
              placeholderTextColor={COLORS.textMuted}
              multiline
              textAlignVertical="top"
            />
            <View style={styles.actionRow}>
              <Pressable style={styles.cancelButton} onPress={() => { setReview(null); setReason(""); }}>
                <Text style={styles.cancelButtonText}>Cancel</Text>
              </Pressable>
              <Pressable style={[styles.primaryButton, styles.modalSubmit, saving && styles.buttonDisabled]} onPress={submitReview} disabled={saving}>
                {saving
                  ? <ActivityIndicator color={COLORS.white} />
                  : <Text style={styles.primaryButtonText}>{review?.action === "check" ? "Confirm & open receipt" : "Save review"}</Text>}
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </>
  );
}

function MetricRow({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <View style={styles.metricRow}>
      <Text style={[styles.metricLabel, strong && styles.metricStrong]}>{label}</Text>
      <Text style={[styles.metricValue, strong && styles.metricStrong]}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.background },
  centered: { flex: 1, alignItems: "center", justifyContent: "center", padding: 24, gap: 10, backgroundColor: COLORS.background },
  header: { flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 16, paddingBottom: 14 },
  backButton: { width: 36, height: 36, alignItems: "center", justifyContent: "center" },
  title: { flexShrink: 1, fontFamily: "Manrope_700Bold", fontSize: 32, color: COLORS.text },
  subtitle: {
    fontFamily: "Manrope_400Regular",
    fontSize: 12,
    color: COLORS.textSecondary,
    marginTop: 3,
  },
  roleBadge: { backgroundColor: COLORS.primarySurface, borderRadius: 18, paddingVertical: 6, paddingHorizontal: 10 },
  roleBadgeText: {
    fontFamily: "Manrope_700Bold",
    fontSize: 12,
    color: COLORS.primary,
  },
  tabs: { flexDirection: "row", gap: 3, marginHorizontal: 16, marginBottom: 12, backgroundColor: COLORS.cardBg, borderRadius: 11, padding: 4 },
  commitmentsLink: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: 44, marginHorizontal: 16, marginBottom: 12, paddingHorizontal: 12, borderRadius: 12, backgroundColor: COLORS.primarySurface },
  commitmentsLinkText: { flex: 1, fontFamily: "Manrope_700Bold", fontSize: 13, color: COLORS.primary },
  posPendingCard: { marginHorizontal: 16, marginBottom: 12, padding: 12, borderRadius: 14, backgroundColor: COLORS.amberLight, gap: 7 },
  posPendingTitle: { fontFamily: "Manrope_700Bold", fontSize: 13, color: COLORS.amberDark },
  posPendingRow: { borderTopWidth: 1, borderTopColor: COLORS.borderLight, paddingTop: 6, gap: 2 },
  posPendingMeta: { fontFamily: "Manrope_600SemiBold", fontSize: 12, color: COLORS.text },
  commitmentNotice: { flexDirection: "row", alignItems: "flex-start", gap: 8, padding: 10, borderRadius: 12, backgroundColor: COLORS.background, borderWidth: 1, borderColor: COLORS.borderLight },
  commitmentNoticeWarning: { backgroundColor: COLORS.amberLight, borderColor: COLORS.amberLight },
  commitmentNoticeText: { flex: 1, fontFamily: "Manrope_500Medium", fontSize: 12, lineHeight: 17, color: COLORS.textSecondary },
  commitmentNoticeWarningText: { color: COLORS.amberDark },
  commitmentSuggestion: { padding: 12, borderRadius: 14, backgroundColor: COLORS.primarySurface, borderWidth: 1, borderColor: COLORS.borderLight, gap: 8 },
  commitmentSuggestionHeader: { flexDirection: "row", alignItems: "center", gap: 7 },
  commitmentSuggestionTitle: { fontFamily: "Manrope_700Bold", fontSize: 13, color: COLORS.text },
  commitmentSuggestionVolume: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 },
  commitmentSuggestionLabel: { fontFamily: "Manrope_500Medium", fontSize: 12, color: COLORS.textSecondary },
  commitmentSuggestionValue: { fontFamily: "Manrope_700Bold", fontSize: 13, color: COLORS.text },
  commitmentSuggestionPrice: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8 },
  commitmentSuggestionText: { fontFamily: "Manrope_600SemiBold", fontSize: 12, color: COLORS.text },
  commitmentSuggestionNote: { fontFamily: "Manrope_400Regular", fontSize: 13, lineHeight: 18, color: COLORS.textSecondary },
  useAgreedPriceButton: { minHeight: 36, justifyContent: "center", paddingHorizontal: 10, borderRadius: 9, backgroundColor: COLORS.primary },
  useAgreedPriceText: { fontFamily: "Manrope_700Bold", fontSize: 13, color: COLORS.white },
  tab: { flex: 1, minHeight: 44, alignItems: "center", justifyContent: "center", borderRadius: 8, paddingHorizontal: 4 },
  tabActive: {
    backgroundColor: COLORS.ink,
  },
  tabText: {
    fontFamily: "Manrope_600SemiBold",
    fontSize: 13,
    color: COLORS.textSecondary,
  },
  tabTextActive: { color: COLORS.white },
  todayCard: { marginHorizontal: 16, marginBottom: 12, borderRadius: 14, backgroundColor: COLORS.primarySurface, padding: 14, flexDirection: "row", alignItems: "center", gap: 10 },
  todayIcon: { width: 36, height: 36, borderRadius: 18, backgroundColor: COLORS.cardBg, alignItems: "center", justifyContent: "center" },
  todayLabel: {
    fontFamily: "Manrope_500Medium",
    fontSize: 12,
    color: COLORS.textSecondary,
  },
  todayValue: {
    fontFamily: "Manrope_700Bold",
    fontSize: 19,
    color: COLORS.primary,
    marginTop: 2,
    letterSpacing: -0.5,
    fontVariant: ["tabular-nums"],
  },
  todayCount: {
    fontFamily: "Manrope_600SemiBold",
    fontSize: 12,
    color: COLORS.primary,
  },
  card: {
    marginHorizontal: 16,
    marginBottom: 14,
    backgroundColor: COLORS.cardBg,
    borderRadius: 20,
    padding: 14,
    gap: 10,
    ...CARD_SHADOW,
  },
  cardTitle: {
    fontFamily: "Manrope_700Bold",
    fontSize: 17,
    color: COLORS.text,
  },
  helperText: {
    fontFamily: "Manrope_400Regular",
    fontSize: 13,
    color: COLORS.textSecondary,
    lineHeight: 18,
    textAlign: "center",
  },
  helperTextLeft: {
    fontFamily: "Manrope_400Regular",
    fontSize: 12,
    color: COLORS.textSecondary,
    lineHeight: 17,
  },
  fieldLabel: {
    fontFamily: "Manrope_600SemiBold",
    fontSize: 12,
    color: COLORS.text,
    marginTop: 2,
  },
  input: {
    minHeight: 44,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 10,
    paddingHorizontal: 11,
    fontFamily: "Manrope_400Regular",
    fontSize: 14,
    color: COLORS.text,
    backgroundColor: COLORS.background,
  },
  row: { flexDirection: "row", gap: 8, alignItems: "center" },
  flexField: { flex: 1 },
  totalPreview: { minHeight: 44, backgroundColor: COLORS.primarySurface, borderRadius: 10, paddingHorizontal: 11, justifyContent: "center" },
  totalPreviewLabel: {
    fontFamily: "Manrope_500Medium",
    fontSize: 12,
    color: COLORS.textSecondary,
  },
  totalPreviewValue: {
    fontFamily: "Manrope_700Bold",
    fontSize: 15,
    color: COLORS.primary,
    marginTop: 2,
  },
  chipRow: { flexDirection: "row", flexWrap: "wrap", gap: 7 },
  chip: { minHeight: 42, justifyContent: "center", borderWidth: 1, borderColor: COLORS.border, borderRadius: 18, paddingVertical: 7, paddingHorizontal: 10 },
  chipActive: { borderColor: COLORS.primary, backgroundColor: COLORS.primarySurface },
  chipText: {
    fontFamily: "Manrope_500Medium",
    fontSize: 12,
    color: COLORS.textSecondary,
  },
  chipTextActive: { color: COLORS.primary },
  buyerShortcuts: { gap: 5 },
  walkInSelected: {
    minHeight: 44,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    borderRadius: 10,
    paddingHorizontal: 12,
    backgroundColor: COLORS.primarySurface,
  },
  walkInSelectedText: { fontFamily: "Manrope_600SemiBold", fontSize: 13, color: COLORS.primary },
  changeBuyerText: { fontFamily: "Manrope_700Bold", fontSize: 13, color: COLORS.primary },
  referenceRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  referenceInput: { flex: 1 },
  pasteButton: {
    minHeight: 44,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
    paddingHorizontal: 12,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: COLORS.primary,
    backgroundColor: COLORS.primarySurface,
  },
  pasteButtonText: { fontFamily: "Manrope_700Bold", fontSize: 13, color: COLORS.primary },
  discountToggle: {
    minHeight: 44,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    borderWidth: 1,
    borderColor: COLORS.primary,
    borderRadius: 10,
    backgroundColor: COLORS.primarySurface,
  },
  discountToggleText: { fontFamily: "Manrope_600SemiBold", fontSize: 13, color: COLORS.primary },
  discountRemove: { alignSelf: "flex-start", paddingVertical: 3, paddingHorizontal: 2 },
  discountRemoveText: { fontFamily: "Manrope_600SemiBold", fontSize: 12, color: COLORS.textSecondary },
  salesListToggle: {
    alignSelf: "center",
    minHeight: 42,
    justifyContent: "center",
    paddingHorizontal: 16,
    marginBottom: 8,
  },
  salesListToggleText: { fontFamily: "Manrope_700Bold", fontSize: 13, color: COLORS.primary },
  primaryButton: { minHeight: 44, borderRadius: 10, alignItems: "center", justifyContent: "center", backgroundColor: COLORS.primary, paddingHorizontal: 16 },
  primaryButtonText: {
    fontFamily: "Manrope_700Bold",
    fontSize: 14,
    color: COLORS.white,
  },
  buttonDisabled: { opacity: 0.65 },
  smallNote: {
    fontFamily: "Manrope_400Regular",
    fontSize: 12,
    color: COLORS.textMuted,
    lineHeight: 16,
  },
  dailySummary: { borderTopWidth: 1, borderTopColor: COLORS.borderLight, paddingTop: 8, gap: 3 },
  dailySummaryTitle: {
    fontFamily: "Manrope_700Bold",
    fontSize: 12,
    color: COLORS.text,
  },
  sectionHeader: { marginHorizontal: 18, marginTop: 4, marginBottom: 8, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  saleCard: {
    marginHorizontal: 16,
    marginBottom: 9,
    padding: 13,
    backgroundColor: COLORS.cardBg,
    borderRadius: 20,
    gap: 8,
    ...CARD_SHADOW,
  },
  saleTopRow: { flexDirection: "row", alignItems: "flex-start", gap: 8 },
  saleBuyer: {
    fontFamily: "Manrope_700Bold",
    fontSize: 15,
    color: COLORS.text,
  },
  saleMeta: {
    fontFamily: "Manrope_400Regular",
    fontSize: 12,
    color: COLORS.textSecondary,
    marginTop: 3,
    lineHeight: 16,
  },
  statusPill: { borderRadius: 14, paddingVertical: 5, paddingHorizontal: 8, maxWidth: 140 },
  statusGood: { backgroundColor: COLORS.primarySurface },
  statusMuted: { backgroundColor: COLORS.background },
  statusPending: { backgroundColor: COLORS.amberLight },
  statusText: {
    fontFamily: "Manrope_700Bold",
    fontSize: 12,
    color: COLORS.textSecondary,
    textAlign: "center",
  },
  saleDetails: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  saleDetailText: {
    fontFamily: "Manrope_500Medium",
    fontSize: 12,
    color: COLORS.textSecondary,
  },
  saleTotal: {
    fontFamily: "Manrope_700Bold",
    fontSize: 15,
    color: COLORS.text,
  },
  saleReason: {
    fontFamily: "Manrope_500Medium",
    fontSize: 12,
    color: COLORS.red,
  },
  actionRow: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 2 },
  outlineAction: { borderWidth: 1, borderColor: COLORS.primary, borderRadius: 9, paddingHorizontal: 10, paddingVertical: 7 },
  outlineActionText: {
    fontFamily: "Manrope_600SemiBold",
    fontSize: 12,
    color: COLORS.primary,
  },
  dangerAction: { borderWidth: 1, borderColor: COLORS.red, borderRadius: 9, paddingHorizontal: 10, paddingVertical: 7 },
  dangerActionText: {
    fontFamily: "Manrope_600SemiBold",
    fontSize: 12,
    color: COLORS.red,
  },
  emptyCard: {
    marginHorizontal: 16,
    marginBottom: 14,
    padding: 20,
    alignItems: "center",
    gap: 8,
    backgroundColor: COLORS.cardBg,
    borderRadius: 20,
    ...CARD_SHADOW,
  },
  reconcileCard: {
    marginHorizontal: 16,
    marginBottom: 14,
    padding: 14,
    gap: 9,
    backgroundColor: COLORS.cardBg,
    borderRadius: 20,
    ...CARD_SHADOW,
  },
  reconcileHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  metricRow: { flexDirection: "row", justifyContent: "space-between", gap: 10, borderTopWidth: 1, borderTopColor: COLORS.borderLight, paddingTop: 8 },
  metricLabel: {
    fontFamily: "Manrope_400Regular",
    fontSize: 12,
    color: COLORS.textSecondary,
    flex: 1,
  },
  metricValue: {
    fontFamily: "Manrope_600SemiBold",
    fontSize: 12,
    color: COLORS.text,
    textAlign: "right",
  },
  metricStrong: { fontFamily: "Manrope_700Bold", color: COLORS.text },
  varianceRow: { flexDirection: "row", justifyContent: "space-between", padding: 10, borderRadius: 9, backgroundColor: COLORS.primarySurface },
  varianceAlert: { backgroundColor: COLORS.redLight },
  varianceLabel: {
    fontFamily: "Manrope_600SemiBold",
    fontSize: 12,
    color: COLORS.text,
  },
  varianceValue: {
    fontFamily: "Manrope_700Bold",
    fontSize: 12,
    color: COLORS.primary,
  },
  divider: { height: 1, backgroundColor: COLORS.borderLight, marginVertical: 4 },
  smallButton: { borderRadius: 9, backgroundColor: COLORS.primary, minHeight: 38, paddingHorizontal: 12, alignItems: "center", justifyContent: "center" },
  smallButtonText: {
    fontFamily: "Manrope_700Bold",
    fontSize: 12,
    color: COLORS.white,
  },
  secondaryButton: { minHeight: 42, borderRadius: 10, alignItems: "center", justifyContent: "center", backgroundColor: COLORS.primarySurface, paddingHorizontal: 12 },
  secondaryButtonText: {
    fontFamily: "Manrope_700Bold",
    fontSize: 13,
    color: COLORS.primary,
  },
  pendingRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, borderTopWidth: 1, borderTopColor: COLORS.borderLight, paddingTop: 8 },
  pendingText: {
    flex: 1,
    fontFamily: "Manrope_400Regular",
    fontSize: 12,
    color: COLORS.textSecondary,
  },
  issueCard: { padding: 10, borderRadius: 10, backgroundColor: COLORS.background, gap: 3 },
  issueTitle: {
    fontFamily: "Manrope_600SemiBold",
    fontSize: 12,
    color: COLORS.text,
  },
  modalBackdrop: { flex: 1, backgroundColor: "rgba(20,30,25,0.45)", alignItems: "center", justifyContent: "center", padding: 20 },
  modalCard: {
    width: "100%",
    maxWidth: 420,
    backgroundColor: COLORS.cardBg,
    borderRadius: 20,
    padding: 16,
    gap: 12,
    ...CARD_SHADOW,
  },
  reasonInput: { minHeight: 90, paddingTop: 10 },
  cancelButton: { flex: 1, minHeight: 42, alignItems: "center", justifyContent: "center", borderRadius: 10, backgroundColor: COLORS.background },
  cancelButtonText: {
    fontFamily: "Manrope_600SemiBold",
    fontSize: 13,
    color: COLORS.textSecondary,
  },
  modalSubmit: { flex: 1 }});
