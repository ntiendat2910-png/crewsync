import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { SUPABASE_ANON_KEY, SUPABASE_URL, isSupabaseConfigured } from "@/lib/supabase";
import { errorMessage } from "@/lib/utils";

export interface AuthContext {
  supabase: SupabaseClient;
  userId: string;
  userEmail: string | null;
  userMetadata: Record<string, unknown> | undefined;
  token: string;
}

export interface AuthFailure {
  ok: false;
  status: number;
  code: string;
  message: string;
}

/** Lấy JWT từ header `Authorization: Bearer <token>` (chấp nhận sai khác hoa/thường, khoảng trắng thừa). */
export function extractBearerToken(header: string | null | undefined): string {
  if (!header) return "";
  let value = header.trim();
  const match = /^bearer\s+(.+)$/i.exec(value);
  if (match) value = match[1];
  value = value.trim().replace(/^["']|["']$/g, "").trim();
  // JWT không chứa khoảng trắng; cắt bỏ khoảng trắng/xuống dòng lỡ dính khi copy header.
  return value.replace(/\s+/g, "");
}

/**
 * Supabase client phía server gắn JWT của người gọi.
 * `global.headers.Authorization` buộc PostgREST/RPC nhận đúng token để `auth.uid()` và RLS chạy theo user đó.
 */
export function createUserScopedClient(token: string): SupabaseClient {
  return createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

export function jsonError(status: number, code: string, message: string, extra?: Record<string, unknown>): Response {
  return Response.json({ error: message, code, ...extra }, { status });
}

export async function authenticateRequest(request: Request): Promise<{ ok: true; auth: AuthContext } | AuthFailure> {
  if (!isSupabaseConfigured) {
    console.error("[CrewSync API] SUPABASE_NOT_CONFIGURED · thiếu NEXT_PUBLIC_SUPABASE_URL hoặc NEXT_PUBLIC_SUPABASE_ANON_KEY");
    return {
      ok: false,
      status: 500,
      code: "SUPABASE_NOT_CONFIGURED",
      message: "Chưa cấu hình Supabase. Hãy điền NEXT_PUBLIC_SUPABASE_ANON_KEY vào file .env.local rồi khởi động lại ứng dụng.",
    };
  }

  const rawHeader = request.headers.get("authorization");
  const token = extractBearerToken(rawHeader);
  if (!token) {
    console.error(
      `[CrewSync API] MISSING_TOKEN · header Authorization ${rawHeader ? "không đúng định dạng Bearer <token>" : "bị thiếu"}`
    );
    return {
      ok: false,
      status: 401,
      code: "MISSING_TOKEN",
      message: "Thiếu access token xác thực. Vui lòng đăng nhập lại.",
    };
  }

  const supabase = createUserScopedClient(token);
  try {
    const { data, error } = await supabase.auth.getUser(token);
    if (error || !data?.user) {
      const detail = error
        ? `${error.message}${error.status ? ` (status=${error.status})` : ""}${error.code ? ` [${error.code}]` : ""}`
        : "getUser không trả về user";
      console.error(`[CrewSync API] INVALID_TOKEN · ${detail}`);
      return {
        ok: false,
        status: 401,
        code: "INVALID_TOKEN",
        message: "Phiên đăng nhập không hợp lệ hoặc đã hết hạn. Vui lòng đăng nhập lại.",
      };
    }
    const user = data.user;
    return {
      ok: true,
      auth: {
        supabase,
        userId: user.id,
        userEmail: user.email ?? null,
        userMetadata: user.user_metadata as Record<string, unknown> | undefined,
        token,
      },
    };
  } catch (e) {
    console.error(`[CrewSync API] AUTH_ERROR · ${errorMessage(e)}`);
    return {
      ok: false,
      status: 500,
      code: "AUTH_ERROR",
      message: `Không xác thực được người dùng: ${errorMessage(e)}`,
    };
  }
}
