import React from "react";
import { Alert, View, Text, StyleSheet, Pressable, ScrollView, Platform, ActivityIndicator, TextInput } from "react-native";
import { useState } from "react";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { router } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { useFarm } from "@/context/FarmContext";
import COLORS, { CARD_SHADOW } from "@/constants/colors";

export default function FarmPickerScreen() {
  const insets = useSafeAreaInsets();
  const { farms, activeFarm, switchFarm, isLoading } = useFarm();
  const [openingFarmId, setOpeningFarmId] = useState<string | null>(null);
  const topPadding = Platform.OS === "web" ? 67 : insets.top;
  const bottomPadding = Platform.OS === "web" ? 34 : insets.bottom;
  const [search, setSearch] = useState("");

  const handleOpen = async (farmId: string) => {
    if (openingFarmId) return;
    setOpeningFarmId(farmId);
    try {
      await switchFarm(farmId);
      router.replace("/(tabs)");
    } catch (error) {
      Alert.alert(
        "Could not open farm",
        error instanceof Error ? error.message : "Check your connection and try again.",
      );
    } finally {
      setOpeningFarmId(null);
    }
  };

  const current = farms.find((farm) => farm.id === activeFarm?.id);
  const query = search.trim().toLowerCase();
  const others = farms.filter((farm) => farm.id !== current?.id
    && `${farm.name} ${farm.location ?? ""}`.toLowerCase().includes(query));

  const renderFarm = (farm: (typeof farms)[number], isCurrent: boolean) => (
    <Pressable
      key={farm.id}
      style={[styles.card, isCurrent ? styles.cardActive : styles.cell, openingFarmId && openingFarmId !== farm.id && { opacity: 0.65 }]}
      onPress={() => handleOpen(farm.id)}
      disabled={!!openingFarmId}
      accessibilityRole="button"
      accessibilityLabel={`Open ${farm.name}`}
    >
      <View style={[styles.avatar, isCurrent && styles.avatarActive]}>
        <Text style={[styles.initial, isCurrent && styles.initialActive]}>{farm.name.trim().charAt(0).toUpperCase()}</Text>
      </View>
      <View style={isCurrent ? styles.cardText : styles.cellText}>
        <Text style={styles.farmName} numberOfLines={2}>{farm.name}</Text>
        <Text style={styles.farmMeta} numberOfLines={2}>
          {[farm.location, farm.total_acres ? `${farm.total_acres} acres` : ""].filter(Boolean).join(" · ")}
        </Text>
      </View>
      {openingFarmId === farm.id
        ? <ActivityIndicator size="small" color={COLORS.primary} />
        : isCurrent ? <Text style={styles.open}>Open</Text> : null}
    </Pressable>
  );

  return (
    <View style={[styles.container, { paddingTop: topPadding }]}>
      <View style={styles.header}>
        <Text style={styles.title}>Your farms</Text>
        <Text style={styles.subtitle}>Pick the farm you want to work on</Text>
      </View>

      {isLoading ? (
        <View style={styles.loadingWrap}>
          <ActivityIndicator size="large" color={COLORS.primary} />
          <Text style={styles.loadingText}>Loading farms...</Text>
        </View>
      ) : (
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: bottomPadding + 80, gap: 12 }} showsVerticalScrollIndicator={false}>
        {current ? (
          <>
            <Text style={styles.section}>Current farm</Text>
            {renderFarm(current, true)}
          </>
        ) : null}
        {farms.length > 6 ? (
          <TextInput style={styles.search} value={search} onChangeText={setSearch} placeholder="Search farms"
            placeholderTextColor={COLORS.textMuted} accessibilityLabel="Search farms" />
        ) : null}
        {current && others.length ? <Text style={styles.section}>Other farms</Text> : null}
        <View style={styles.grid}>{others.map((farm) => renderFarm(farm, false))}</View>
        {query && !others.length ? <Text style={styles.farmMeta}>No other farm matches your search.</Text> : null}

        <Pressable style={styles.newBtn} onPress={() => router.push("/farm-setup")}>
          <Ionicons name="add-circle-outline" size={20} color={COLORS.primary} />
          <Text style={styles.newBtnText}>Add another farm</Text>
        </Pressable>
      </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.background },
  header: { paddingHorizontal: 16, paddingBottom: 14, gap: 4 },
  title: { fontFamily: "Manrope_700Bold", fontSize: 32, color: COLORS.text },
  subtitle: {
    fontFamily: "Manrope_400Regular",
    fontSize: 14,
    color: COLORS.textSecondary,
  },
  loadingWrap: { flex: 1, alignItems: "center", justifyContent: "center", gap: 12 },
  loadingText: {
    fontFamily: "Manrope_400Regular",
    fontSize: 15,
    color: COLORS.textSecondary,
  },
  section: { fontFamily: "Manrope_600SemiBold", fontSize: 14, color: COLORS.textSecondary },
  search: { borderWidth: 1, borderColor: COLORS.border, borderRadius: 12, padding: 12, fontSize: 16, color: COLORS.text, backgroundColor: COLORS.cardBg },
  grid: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", rowGap: 12 },
  card: { backgroundColor: COLORS.cardBg, borderRadius: 16, padding: 12, gap: 10, borderWidth: 1, borderColor: COLORS.border },
  cardActive: { flexDirection: "row", alignItems: "center", borderColor: COLORS.primary, backgroundColor: COLORS.primarySurface },
  cell: { width: "48%" },
  avatar: { width: 42, height: 42, borderRadius: 21, alignItems: "center", justifyContent: "center", backgroundColor: COLORS.primarySurface },
  avatarActive: { backgroundColor: COLORS.primary },
  initial: { fontFamily: "Manrope_700Bold", fontSize: 18, color: COLORS.primary },
  initialActive: { color: COLORS.white },
  cardText: { flex: 1, gap: 2 },
  cellText: { gap: 2 },
  farmName: { fontFamily: "Manrope_700Bold", fontSize: 16, color: COLORS.text },
  farmMeta: { fontFamily: "Manrope_400Regular", fontSize: 13, color: COLORS.textSecondary },
  open: { fontFamily: "Manrope_700Bold", fontSize: 15, color: COLORS.primary },
  newBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, paddingVertical: 14, borderRadius: 14, borderWidth: 1, borderColor: COLORS.primary, backgroundColor: COLORS.cardBg },
  newBtnText: {
    fontFamily: "Manrope_600SemiBold",
    fontSize: 15,
    color: COLORS.primary,
  }});