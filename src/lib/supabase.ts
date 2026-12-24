import { createClient, type SupabaseClient } from "@supabase/supabase-js";

export const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
export const SUPABASE_ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";

function looksLikePlaceholder(value: string): boolean {
  return !value || value.startsWith("PASTE_") || value.includes("YOUR_") || value.includes("your-");
}

export const isSupabaseConfigured = !looksLikePlaceholder(SUPABASE_URL) && !looksLikePlaceholder(SUPABASE_ANON_KEY);
export const isSupabaseUrlValid = /^https?:\/\/.+/i.test(SUPABASE_URL);

let browserClient: SupabaseClient | null = null;

/** Browser-side Supabase client (singleton). Safe to call lazily from effects and handlers. */
export function getSupabase(): SupabaseClient {
  if (!browserClient) {
    browserClient = createClient(
      isSupabaseUrlValid ? SUPABASE_URL : "https://placeholder.supabase.co",
      looksLikePlaceholder(SUPABASE_ANON_KEY) ? "placeholder-anon-key" : SUPABASE_ANON_KEY,
      {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: true,
        },
      }
    );
  }
  return browserClient;
}
