export interface SupabasePublicConfig {
  url: string;
  publishableKey: string;
}

export interface DemoAccountCredentials {
  email: string;
  password: string;
}

export function getSupabasePublicConfig(): SupabasePublicConfig {
  const url = (process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").trim().replace(/\/+$/, "");
  const publishableKey = (
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ??
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??
    ""
  ).trim();
  return { url, publishableKey };
}

export function isSupabaseConfigured(): boolean {
  const { url, publishableKey } = getSupabasePublicConfig();
  return Boolean(url && publishableKey);
}

export function isPasswordRecoveryEnabled(): boolean {
  if (!isSupabaseConfigured()) return false;
  return (
    (process.env.NEXT_PUBLIC_SUPABASE_PASSWORD_RECOVERY_ENABLED ?? "true")
      .trim()
      .toLowerCase() !== "false"
  );
}

export function getPublicDemoCredentials(): DemoAccountCredentials | null {
  const email = (process.env.NEXT_PUBLIC_DEMO_EMAIL ?? "").trim();
  const password = (process.env.NEXT_PUBLIC_DEMO_PASSWORD ?? "").trim();
  if (!email || !password) {
    return null;
  }
  return { email, password };
}
