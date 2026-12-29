import AsyncStorage from "@react-native-async-storage/async-storage";
import { supabase } from "@/lib/supabase";
import { isNetworkError } from "@/lib/network-errors";

export type PosStaff = { id: string; name: string };

const listKey = (farmId: string) => `pos_staff_list_${farmId}`;
// Lets someone who has signed in on this POS before do so again without internet.
// PINs only say who served; the POS login is what protects the farm's data.
const pinKey = (farmId: string, pin: string) => {
  let hash = 2166136261;
  for (const char of `${farmId}:${pin}`) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  return `pos_pin_${farmId}_${(hash >>> 0).toString(36)}`;
};

async function cached<T>(key: string, fallback: T): Promise<T> {
  try {
    const raw = await AsyncStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

/** Active staff; the last saved list when there is no internet. */
export async function loadStaff(farmId: string): Promise<PosStaff[]> {
  const { data, error } = await supabase.rpc("list_pos_staff", { p_farm_id: farmId });
  if (error) return cached<PosStaff[]>(listKey(farmId), []);
  await AsyncStorage.setItem(listKey(farmId), JSON.stringify(data ?? []));
  return (data ?? []) as PosStaff[];
}

export async function staffLogin(farmId: string, pin: string): Promise<PosStaff | null> {
  const { data, error } = await supabase.rpc("pos_staff_login", { p_farm_id: farmId, p_pin: pin });
  if (!error) {
    const staff = (data?.[0] ?? null) as PosStaff | null;
    if (staff) await AsyncStorage.setItem(pinKey(farmId, pin), JSON.stringify(staff));
    else await AsyncStorage.removeItem(pinKey(farmId, pin));
    return staff;
  }
  if (!isNetworkError(error)) throw error;
  const staff = await cached<PosStaff | null>(pinKey(farmId, pin), null);
  const active = await cached<PosStaff[]>(listKey(farmId), []);
  return staff && active.some((item) => item.id === staff.id) ? staff : null;
}

export async function saveStaff(farmId: string, name: string, pin: string) {
  const { error } = await supabase.rpc("save_pos_staff", { p_farm_id: farmId, p_name: name, p_pin: pin });
  if (error) throw error;
}

export async function removeStaff(id: string) {
  const { error } = await supabase.rpc("remove_pos_staff", { p_staff_id: id });
  if (error) throw error;
}
