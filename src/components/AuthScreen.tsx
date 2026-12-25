"use client";

import { useState, type FormEvent } from "react";
import {
  Camera,
  CircleAlert,
  Eye,
  EyeOff,
  Info,
  Lock,
  Mail,
  MapPin,
  Phone,
  Sparkles,
  User,
  Wallet,
} from "lucide-react";
import { getSupabase, isSupabaseConfigured } from "@/lib/supabase";
import { isProfilePhoneAvailable } from "@/lib/db";
import { btnPrimary, inputCls, labelCls, Spinner } from "./ui";
import {
  cn,
  isProfilePhoneUniqueViolation,
  normalizePhone,
  PROFILE_PHONE_CONFLICT_MESSAGE,
  translateAuthError,
} from "@/lib/utils";

const ROLE_SUGGESTIONS = ["Chủ job / Studio", "Thợ chính", "Thợ phụ", "Makeup", "Trợ lý", "Quay phim"];

const FEATURES = [
  { icon: Sparkles, title: "Trợ lý AI Gemini", desc: "Tạo job, xếp AE, kiểm tra trùng lịch bằng tiếng Việt tự nhiên" },
  { icon: Camera, title: "Quản lý job quay chụp", desc: "Lịch, giá, cọc, chi phí và công AE trong một màn hình" },
  { icon: MapPin, title: "Dẫn đường 1 chạm", desc: "Mở Google Maps theo địa chỉ hoặc link bản đồ đã lưu" },
  { icon: Wallet, title: "Đối soát công nợ 2 chiều", desc: "Biết ngay bạn nợ AE bao nhiêu và AE nợ bạn bao nhiêu" },
];

export default function AuthScreen() {
  const [mode, setMode] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [fullName, setFullName] = useState("");
  const [phone, setPhone] = useState("");
  const [mainRole, setMainRole] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const switchMode = (next: "login" | "register") => {
    setMode(next);
    setError(null);
    setNotice(null);
  };

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (busy) return;
    setError(null);
    setNotice(null);

    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !/^\S+@\S+\.\S+$/.test(cleanEmail)) {
      setError("Vui lòng nhập email hợp lệ.");
      return;
    }
    if (password.length < 6) {
      setError("Mật khẩu phải có ít nhất 6 ký tự.");
      return;
    }
    if (mode === "register" && !fullName.trim()) {
      setError("Vui lòng nhập họ tên của bạn.");
      return;
    }
    if (mode === "register" && phone.trim() && !normalizePhone(phone)) {
      setError("Số điện thoại không hợp lệ. Hãy nhập số điện thoại gồm chữ số.");
      return;
    }

    setBusy(true);
    try {
      const supabase = getSupabase();
      if (mode === "login") {
        const { error: signInError } = await supabase.auth.signInWithPassword({ email: cleanEmail, password });
        if (signInError) throw new Error(translateAuthError(signInError.message));
      } else {
        if (normalizePhone(phone) && !(await isProfilePhoneAvailable(supabase, phone))) {
          throw new Error(PROFILE_PHONE_CONFLICT_MESSAGE);
        }
        const name = fullName.trim();
        const { data, error: signUpError } = await supabase.auth.signUp({
          email: cleanEmail,
          password,
          options: {
            data: {
              full_name: name,
              phone: phone.trim(),
              phone_normalized: normalizePhone(phone),
              main_role: mainRole.trim() || "Chủ job",
            },
          },
        });
        if (signUpError) {
          if (isProfilePhoneUniqueViolation(signUpError)) throw new Error(PROFILE_PHONE_CONFLICT_MESSAGE);
          if (normalizePhone(phone) && !(await isProfilePhoneAvailable(supabase, phone))) {
            throw new Error(PROFILE_PHONE_CONFLICT_MESSAGE);
          }
          throw new Error(translateAuthError(signUpError.message));
        }

        if (data.user && data.session) {
          const profileFields = {
            full_name: name,
            phone: phone.trim() || null,
            phone_normalized: normalizePhone(phone),
            main_role: mainRole.trim() || "Chủ job",
          };
          const { data: existingProfile, error: updateProfileError } = await supabase
            .from("profiles")
            .update(profileFields)
            .eq("id", data.user.id)
            .select("id")
            .maybeSingle();
          if (updateProfileError) {
            if (isProfilePhoneUniqueViolation(updateProfileError)) throw new Error(PROFILE_PHONE_CONFLICT_MESSAGE);
            throw new Error(`Đã tạo tài khoản nhưng chưa lưu được hồ sơ: ${updateProfileError.message}`);
          }
          if (!existingProfile) {
            const { error: insertProfileError } = await supabase.from("profiles").insert({
              id: data.user.id,
              ...profileFields,
            });
            if (insertProfileError) {
              if (isProfilePhoneUniqueViolation(insertProfileError)) throw new Error(PROFILE_PHONE_CONFLICT_MESSAGE);
              throw new Error(`Đã tạo tài khoản nhưng chưa lưu được hồ sơ: ${insertProfileError.message}`);
            }
          }
        }

        if (!data.session) {
          setNotice("Đăng ký thành công! Vui lòng kiểm tra email để xác nhận tài khoản, sau đó quay lại đăng nhập.");
          setMode("login");
          setPassword("");
        }
        // If a session was returned, the auth listener switches to the app automatically.
      }
    } catch (e) {
      if (isProfilePhoneUniqueViolation(e)) {
        setError(PROFILE_PHONE_CONFLICT_MESSAGE);
      } else {
        setError(e instanceof Error ? translateAuthError(e.message) : "Có lỗi xảy ra, vui lòng thử lại.");
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-dvh flex-col lg:flex-row">
      {/* Brand panel (desktop) */}
      <aside className="relative hidden w-[46%] max-w-2xl shrink-0 overflow-hidden bg-stone-950 p-10 text-white lg:flex lg:flex-col xl:p-14">
        <div className="pointer-events-none absolute -right-32 -top-32 h-96 w-96 rounded-full bg-orange-600/40 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-40 -left-24 h-96 w-96 rounded-full bg-rose-600/25 blur-3xl" />
        <div className="relative flex items-center gap-3">
          <span className="grid h-12 w-12 place-items-center rounded-2xl bg-gradient-to-br from-orange-400 to-orange-700 shadow-lg shadow-orange-900/40">
            <Camera size={24} strokeWidth={2.4} />
          </span>
          <div>
            <p className="text-2xl font-extrabold tracking-tight">CrewSync</p>
            <p className="text-sm text-stone-400">Điều phối job quay chụp &amp; ekip AE</p>
          </div>
        </div>

        <div className="relative mt-auto">
          <h1 className="text-4xl font-extrabold leading-tight tracking-tight xl:text-5xl">
            Quản lý job quay chụp
            <span className="block bg-gradient-to-r from-orange-300 to-amber-200 bg-clip-text text-transparent">
              gọn trong một ứng dụng.
            </span>
          </h1>
          <p className="mt-4 max-w-md text-base leading-relaxed text-stone-300">
            Lên lịch, phân công AE, chấm công, dẫn đường và đối soát công nợ — tất cả cùng với trợ lý AI hiểu tiếng Việt.
          </p>

          <ul className="mt-8 space-y-4">
            {FEATURES.map((f) => (
              <li key={f.title} className="flex items-start gap-3.5">
                <span className="mt-0.5 grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-white/10 text-orange-300 ring-1 ring-inset ring-white/10">
                  <f.icon size={20} />
                </span>
                <div>
                  <p className="text-sm font-bold text-white">{f.title}</p>
                  <p className="mt-0.5 text-sm leading-relaxed text-stone-400">{f.desc}</p>
                </div>
              </li>
            ))}
          </ul>
        </div>

        <p className="relative mt-10 text-xs text-stone-500">CrewSync · Dùng được trên điện thoại và máy tính, cài như app thật.</p>
      </aside>

      {/* Form panel */}
      <main className="flex flex-1 items-center justify-center px-4 py-8 sm:px-8">
        <div className="w-full max-w-md">
          <div className="mb-6 flex items-center gap-3 lg:hidden">
            <span className="grid h-11 w-11 place-items-center rounded-2xl bg-gradient-to-br from-orange-400 to-orange-700 text-white shadow-lg shadow-orange-600/25">
              <Camera size={22} strokeWidth={2.4} />
            </span>
            <div>
              <p className="text-xl font-extrabold tracking-tight text-stone-900">CrewSync</p>
              <p className="text-sm text-stone-500">Quản lý job quay chụp &amp; ekip AE</p>
            </div>
          </div>

          {!isSupabaseConfigured ? (
            <div className="mb-4 flex items-start gap-2.5 rounded-2xl bg-amber-50 p-3.5 text-sm leading-relaxed text-amber-900 ring-1 ring-inset ring-amber-200">
              <CircleAlert size={18} className="mt-0.5 shrink-0 text-amber-600" />
              <div>
                <p className="font-semibold">Chưa cấu hình khóa Supabase</p>
                <p className="mt-0.5">
                  Hãy điền <code className="rounded bg-amber-100 px-1 font-mono text-xs">NEXT_PUBLIC_SUPABASE_ANON_KEY</code> và{" "}
                  <code className="rounded bg-amber-100 px-1 font-mono text-xs">GEMINI_API_KEY</code> trong{" "}
                  <code className="rounded bg-amber-100 px-1 font-mono text-xs">.env.local</code> rồi khởi động lại ứng dụng.
                </p>
              </div>
            </div>
          ) : null}

          <div className="rounded-3xl bg-white p-5 shadow-xl shadow-stone-900/5 ring-1 ring-stone-200/80 sm:p-7">
            <h2 className="text-2xl font-extrabold tracking-tight text-stone-900">
              {mode === "login" ? "Đăng nhập" : "Tạo tài khoản mới"}
            </h2>
            <p className="mt-1 text-sm text-stone-500">
              {mode === "login"
                ? "Chào mừng trở lại! Đăng nhập để tiếp tục điều phối job."
                : "Đăng ký miễn phí bằng email để bắt đầu quản lý job của bạn."}
            </p>

            <div className="mt-5 grid grid-cols-2 gap-1 rounded-2xl bg-stone-100 p-1">
              <button
                type="button"
                onClick={() => switchMode("login")}
                className={cn(
                  "h-10 rounded-xl text-sm font-semibold transition",
                  mode === "login" ? "bg-white text-orange-700 shadow-sm ring-1 ring-stone-200" : "text-stone-600 hover:text-stone-900"
                )}
              >
                Đăng nhập
              </button>
              <button
                type="button"
                onClick={() => switchMode("register")}
                className={cn(
                  "h-10 rounded-xl text-sm font-semibold transition",
                  mode === "register" ? "bg-white text-orange-700 shadow-sm ring-1 ring-stone-200" : "text-stone-600 hover:text-stone-900"
                )}
              >
                Đăng ký
              </button>
            </div>

            {notice ? (
              <div className="mt-4 flex items-start gap-2.5 rounded-2xl bg-emerald-50 p-3.5 text-sm leading-relaxed text-emerald-800 ring-1 ring-inset ring-emerald-200">
                <Info size={18} className="mt-0.5 shrink-0 text-emerald-600" />
                <span>{notice}</span>
              </div>
            ) : null}

            {error ? (
              <div
                role="alert"
                className="mt-4 flex items-start gap-2.5 rounded-2xl bg-rose-50 p-3.5 text-sm leading-relaxed text-rose-800 ring-1 ring-inset ring-rose-200"
              >
                <CircleAlert size={18} className="mt-0.5 shrink-0 text-rose-600" />
                <span>{error}</span>
              </div>
            ) : null}

            <form onSubmit={handleSubmit} className="mt-5 space-y-4" noValidate>
              {mode === "register" ? (
                <div>
                  <label className={labelCls} htmlFor="auth-name">
                    Họ và tên <span className="text-rose-600">*</span>
                  </label>
                  <div className="relative">
                    <User size={18} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-stone-400" />
                    <input
                      id="auth-name"
                      name="name"
                      type="text"
                      autoComplete="name"
                      className={cn(inputCls, "pl-10")}
                      placeholder="Nguyễn Văn A"
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                    />
                  </div>
                </div>
              ) : null}

              <div>
                <label className={labelCls} htmlFor="auth-email">
                  Email <span className="text-rose-600">*</span>
                </label>
                <div className="relative">
                  <Mail size={18} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-stone-400" />
                  <input
                    id="auth-email"
                    name="email"
                    type="email"
                    autoComplete="email"
                    inputMode="email"
                    className={cn(inputCls, "pl-10")}
                    placeholder="ban@studio.vn"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                  />
                </div>
              </div>

              <div>
                <label className={labelCls} htmlFor="auth-password">
                  Mật khẩu <span className="text-rose-600">*</span>
                </label>
                <div className="relative">
                  <Lock size={18} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-stone-400" />
                  <input
                    id="auth-password"
                    name="password"
                    type={showPassword ? "text" : "password"}
                    autoComplete={mode === "login" ? "current-password" : "new-password"}
                    className={cn(inputCls, "pl-10 pr-11")}
                    placeholder={mode === "login" ? "Nhập mật khẩu" : "Tối thiểu 6 ký tự"}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? "Ẩn mật khẩu" : "Hiện mật khẩu"}
                    className="absolute right-1.5 top-1/2 grid h-9 w-9 -translate-y-1/2 place-items-center rounded-lg text-stone-500 transition hover:bg-stone-100 hover:text-stone-800"
                  >
                    {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                  </button>
                </div>
              </div>

              {mode === "register" ? (
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label className={labelCls} htmlFor="auth-phone">
                      Số điện thoại
                    </label>
                    <div className="relative">
                      <Phone size={18} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-stone-400" />
                      <input
                        id="auth-phone"
                        name="phone"
                        type="tel"
                        autoComplete="tel"
                        inputMode="tel"
                        className={cn(inputCls, "pl-10")}
                        placeholder="09xx xxx xxx"
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                      />
                    </div>
                  </div>
                  <div>
                    <label className={labelCls} htmlFor="auth-role">
                      Vai trò chính
                    </label>
                    <input
                      id="auth-role"
                      name="role"
                      list="auth-role-options"
                      className={inputCls}
                      placeholder="Chủ job / Studio"
                      value={mainRole}
                      onChange={(e) => setMainRole(e.target.value)}
                    />
                    <datalist id="auth-role-options">
                      {ROLE_SUGGESTIONS.map((r) => (
                        <option key={r} value={r} />
                      ))}
                    </datalist>
                  </div>
                </div>
              ) : null}

              <button type="submit" disabled={busy} className={cn(btnPrimary, "h-12 w-full text-base")}>
                {busy ? <Spinner size={18} /> : null}
                {busy ? "Đang xử lý..." : mode === "login" ? "Đăng nhập" : "Đăng ký & bắt đầu"}
              </button>
            </form>

            <p className="mt-5 text-center text-sm text-stone-500">
              {mode === "login" ? (
                <>
                  Chưa có tài khoản?{" "}
                  <button type="button" onClick={() => switchMode("register")} className="font-semibold text-orange-700 hover:underline">
                    Đăng ký ngay
                  </button>
                </>
              ) : (
                <>
                  Đã có tài khoản?{" "}
                  <button type="button" onClick={() => switchMode("login")} className="font-semibold text-orange-700 hover:underline">
                    Đăng nhập
                  </button>
                </>
              )}
            </p>
          </div>

          <p className="mt-5 text-center text-xs leading-relaxed text-stone-400">
            Dữ liệu của bạn được bảo vệ bằng Supabase Auth &amp; Row Level Security.
          </p>
        </div>
      </main>
    </div>
  );
}
