// Remembers the last daily labour rate used on THIS phone, per farm, so the next entry is
// pre-filled. It is a local convenience only: nothing here is written to the database, and a
// team-wide default rate is a separate decision.
import AsyncStorage from "@react-native-async-storage/async-storage";

const keyFor = (farmId: string) => `farmdiary:last-daily-rate:${farmId}`;

export async function loadLastDailyRate(farmId: string): Promise<number | null> {
  try {
    const raw = await AsyncStorage.getItem(keyFor(farmId));
    const value = Number(raw);
    return Number.isFinite(value) && value > 0 ? value : null;
  } catch {
    return null;
  }
}

export async function saveLastDailyRate(farmId: string, rate: number): Promise<void> {
  try {
    if (Number.isFinite(rate) && rate > 0) await AsyncStorage.setItem(keyFor(farmId), String(rate));
  } catch {
    // Not being able to remember the rate must never stop an activity from being saved.
  }
}
