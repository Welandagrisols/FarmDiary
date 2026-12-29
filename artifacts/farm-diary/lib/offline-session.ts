import { isNetworkError } from "./network-errors";

type SessionResult = { data: { session: any }; error: any };

/**
 * After about an hour without internet the login token expires, and Supabase then reports
 * "no session" although the person is still signed in on this POS. Keep using the saved login
 * until the internet returns. A login the server rejects is not kept.
 */
export async function sessionWithOfflineFallback(
  getSession: () => Promise<SessionResult>,
  readStored: () => Promise<string | null>,
  waitMs = 4000,
): Promise<SessionResult> {
  const stored = async () => {
    try {
      const session = JSON.parse((await readStored()) || "null");
      return session?.user ? { data: { session }, error: null } : null;
    } catch {
      return null;
    }
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const slow = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), waitMs); });
  const request = getSession();
  const result = await Promise.race([request, slow]);
  clearTimeout(timer);
  if (result === null) return (await stored()) ?? request;
  if (result.error && isNetworkError(result.error)) return (await stored()) ?? result;
  return result;
}
