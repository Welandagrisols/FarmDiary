import React, { useState } from "react";
import { Alert, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import COLORS, { CARD_SHADOW } from "@/constants/colors";
import { PosStaff, removeStaff, saveStaff, staffLogin } from "@/lib/pos-staff";

const fail = (title: string, error: any) => Alert.alert(title, error?.message || "Check the internet and try again.");

export function StaffLock({ farmId, onUnlock }: { farmId: string; onUnlock: (staff: PosStaff) => void }) {
  const [pin, setPin] = useState("");
  const [busy, setBusy] = useState(false);

  const enter = async (value: string) => {
    setPin(value);
    if (value.length !== 4) return;
    setBusy(true);
    try {
      const staff = await staffLogin(farmId, value);
      if (staff) return onUnlock(staff);
      Alert.alert("PIN not recognised", "Try again. Without internet, only staff who have used this POS before can sign in.");
    } catch (error) {
      fail("Could not check the PIN", error);
    }
    setPin("");
    setBusy(false);
  };

  return (
    <View style={styles.card}>
      <Text style={styles.title}>Enter your PIN to sell</Text>
      <TextInput style={[styles.input, styles.pin]} value={pin} onChangeText={(value) => void enter(value.replace(/\D/g, ""))}
        keyboardType="number-pad" secureTextEntry maxLength={4} editable={!busy} autoFocus accessibilityLabel="Staff PIN" />
    </View>
  );
}

export function StaffManager({ farmId, team, onChanged }: { farmId: string; team: PosStaff[]; onChanged: () => void }) {
  const [name, setName] = useState("");
  const [pin, setPin] = useState("");

  const add = async () => {
    try {
      await saveStaff(farmId, name, pin);
      setName(""); setPin(""); onChanged();
    } catch (error) {
      fail("Staff not saved", error);
    }
  };
  const remove = (staff: PosStaff) => Alert.alert("Remove staff?", `${staff.name} will no longer be able to sign in.`, [
    { text: "Cancel", style: "cancel" },
    { text: "Remove", style: "destructive", onPress: () => void removeStaff(staff.id).then(onChanged).catch((error) => fail("Not removed", error)) },
  ]);

  return (
    <View style={styles.card}>
      <Text style={styles.title}>Staff PINs</Text>
      {team.map((staff) => (
        <View key={staff.id} style={styles.item}>
          <Text style={styles.text}>{staff.name}</Text>
          <Pressable onPress={() => remove(staff)} accessibilityRole="button"><Text style={styles.danger}>Remove</Text></Pressable>
        </View>
      ))}
      <TextInput style={styles.input} value={name} onChangeText={setName} placeholder="Staff name"
        placeholderTextColor={COLORS.textMuted} accessibilityLabel="Staff name" />
      <TextInput style={styles.input} value={pin} onChangeText={setPin} placeholder="4-digit PIN" keyboardType="number-pad"
        maxLength={4} placeholderTextColor={COLORS.textMuted} accessibilityLabel="New PIN" />
      <Pressable style={styles.button} onPress={() => void add()} accessibilityRole="button">
        <Text style={styles.buttonText}>Save staff</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { marginHorizontal: 16, marginBottom: 12, padding: 14, borderRadius: 14, backgroundColor: COLORS.white, gap: 10, ...CARD_SHADOW },
  title: { fontSize: 16, fontWeight: "700", color: COLORS.text },
  input: { borderWidth: 1, borderColor: COLORS.border, borderRadius: 10, padding: 12, fontSize: 16, color: COLORS.text },
  pin: { fontSize: 28, textAlign: "center", letterSpacing: 12 },
  item: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  text: { fontSize: 14, color: COLORS.text },
  danger: { fontSize: 14, color: "#b42318", padding: 8 },
  button: { minHeight: 48, alignItems: "center", justifyContent: "center", borderRadius: 12, backgroundColor: COLORS.primary },
  buttonText: { color: COLORS.white, fontSize: 15, fontWeight: "700" },
});
