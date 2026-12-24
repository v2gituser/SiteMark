/**
 * Optional cloud auth (Phase 1). SiteMark MUST stay fully usable signed-out:
 * every function here returns null / no-ops when Supabase is not configured,
 * and nothing in the capture flow may await these calls.
 *
 * The Supabase SDK is dynamically imported so it never lands in the main
 * bundle for users who don't enable sync.
 */

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL || '';
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY || '';

let clientPromise = null;

export function isCloudConfigured() {
  return Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);
}

export async function getSupabase() {
  if (!isCloudConfigured()) return null;
  clientPromise ??= import('@supabase/supabase-js').then(({ createClient }) =>
    createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: {
        persistSession: true, // session survives offline restarts
        autoRefreshToken: true, // refreshes only when online; never blocks capture
        detectSessionInUrl: true, // magic link / OAuth redirect
      },
    })
  );
  return clientPromise;
}

/** Email one-time code: best default for field technicians (no password). */
export async function signInWithEmailOtp(email) {
  const sb = await getSupabase();
  if (!sb) throw new Error('Cloud sync is not configured');
  const { error } = await sb.auth.signInWithOtp({
    email,
    options: { shouldCreateUser: true, emailRedirectTo: window.location.origin },
  });
  if (error) throw error;
}

export async function verifyEmailOtp(email, token) {
  const sb = await getSupabase();
  const { data, error } = await sb.auth.verifyOtp({ email, token, type: 'email' });
  if (error) throw error;
  return data.session;
}

/** provider: 'google' | 'azure' (Microsoft Entra / work accounts) */
export async function signInWithOAuth(provider) {
  const sb = await getSupabase();
  if (!sb) throw new Error('Cloud sync is not configured');
  const { error } = await sb.auth.signInWithOAuth({
    provider,
    options: {
      redirectTo: window.location.origin,
      scopes: provider === 'azure' ? 'email' : undefined,
    },
  });
  if (error) throw error;
}

/** Enterprise SAML SSO by company email domain (Phase 3, Supabase paid plan). */
export async function signInWithCompanySSO(domain) {
  const sb = await getSupabase();
  const { data, error } = await sb.auth.signInWithSSO({ domain });
  if (error) throw error;
  window.location.assign(data.url);
}

export async function getSession() {
  const sb = await getSupabase();
  if (!sb) return null;
  const { data } = await sb.auth.getSession();
  return data.session;
}

export async function onAuthChange(callback) {
  const sb = await getSupabase();
  if (!sb) return () => {};
  const { data } = sb.auth.onAuthStateChange((_event, session) => callback(session));
  return () => data.subscription.unsubscribe();
}

/**
 * TODO(phase-1): on sign-out, ask the user whether to keep local data on this
 * device (default: keep). Never wipe unsynced outbox rows silently.
 */
export async function signOut() {
  const sb = await getSupabase();
  if (!sb) return;
  await sb.auth.signOut();
}
