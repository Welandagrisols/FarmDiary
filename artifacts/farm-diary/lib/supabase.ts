import { createClient } from "@supabase/supabase-js";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { sessionWithOfflineFallback } from "@/lib/offline-session";

const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL;
const supabaseAnonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;

if (!supabaseUrl || !supabaseAnonKey) {
  throw new Error("Supabase URL and Anon Key must be set in environment variables.");
}

export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  auth: {
    storage: AsyncStorage,
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: false,
  },
});

// Lets the POS keep selling through a long internet outage (see offline-session).
const getSession = supabase.auth.getSession.bind(supabase.auth);
const storageKey = (supabase.auth as unknown as { storageKey: string }).storageKey;
supabase.auth.getSession = () =>
  sessionWithOfflineFallback(getSession, () => AsyncStorage.getItem(storageKey)) as ReturnType<typeof getSession>;
