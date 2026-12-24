import { createClient, type SupabaseClient } from "@supabase/supabase-js";

let cached: SupabaseClient | null = null;

function looksLikePlaceholder(value: string): boolean {
  return !value || value.startsWith("PASTE_") || value.includes("YOUR_") || value.includes("your-");
}

export function isSupabaseAdminConfigured(): boolean {
  return (
    !looksLikePlaceholder(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "") &&
    !looksLikePlaceholder(process.env.SUPABASE_SERVICE_ROLE_KEY ?? "")
  );
}

/**
 * Supabase Admin client (service_role) — CHỈ dùng trong API route phía server.
 * Tuyệt đối không import file này vào client component.
 */
export function getSupabaseAdmin(): SupabaseClient {
  const url = (process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").trim();
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY ?? "").trim();
  if (looksLikePlaceholder(url) || looksLikePlaceholder(serviceKey)) {
    throw new Error(
      "Chưa cấu hình SUPABASE_SERVICE_ROLE_KEY hoặc NEXT_PUBLIC_SUPABASE_URL trên server. Hãy thêm SUPABASE_SERVICE_ROLE_KEY vào biến môi trường rồi khởi động lại."
    );
  }
  if (!cached) {
    cached = createClient(url, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
  }
  return cached;
}
