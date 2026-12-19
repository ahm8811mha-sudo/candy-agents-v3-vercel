"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { ArrowLeft, KeyRound, Loader2, ShieldCheck } from "lucide-react";
import { safeInternalDestination } from "@/lib/security/navigation";
import ThemeToggle from "@/components/ThemeToggle";

export default function LoginPage() {
  const [code, setCode] = useState("");
  const [destination, setDestination] = useState("/");
  const [missingSetup, setMissingSetup] = useState(false);
  const [ready, setReady] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const searchParams = new URLSearchParams(window.location.search);
    setDestination(safeInternalDestination(searchParams.get("next")));
    setMissingSetup(searchParams.get("setup") === "missing");
    setReady(true);
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!code.trim() || loading) return;
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/owner-access", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ code }),
      });
      const json = await response.json().catch(() => ({}));
      if (!response.ok || !json.ok) {
        throw new Error(json.error || "تعذر فتح النسخة الخاصة.");
      }
      // Cross the HttpOnly cookie boundary with a fresh navigation, including WebKit.
      window.location.replace(destination);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "تعذر فتح النسخة الخاصة.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="relative flex min-h-screen w-full items-center justify-center overflow-hidden bg-[#dde5ef] p-6 text-slate-900 transition-colors dark:bg-[#070a10] dark:text-slate-100">
      {/* Ambient Studio Backdrop */}
      <div className="fixed inset-0 -z-10">
        <img
          src="/images/spatial/studio-bg-light.jpg"
          alt=""
          aria-hidden="true"
          className="h-full w-full scale-105 object-cover object-center dark:hidden"
        />
        <img
          src="/images/spatial/studio-bg-dark.jpg"
          alt=""
          aria-hidden="true"
          className="hidden h-full w-full scale-105 object-cover object-center dark:block"
        />
        <div className="absolute inset-0 bg-white/30 backdrop-blur-[3px] dark:bg-black/45" />
      </div>

      {/* Top Bar */}
      <div className="fixed inset-x-0 top-0 z-20 mx-auto flex max-w-[1280px] items-center justify-between px-6 py-5">
        <Link
          href="/"
          className="glass-light inline-flex items-center gap-2.5 rounded-full px-4 py-2 text-xs font-bold text-slate-900 dark:text-white"
        >
          <span>← الموقع العام</span>
        </Link>
        <ThemeToggle />
      </div>

      {/* Floating Spatial Glass Auth Card */}
      <section className="glass-light relative z-10 w-full max-w-[460px] rounded-[34px] p-8 sm:p-10">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-slate-950 text-white shadow-lg dark:bg-white dark:text-slate-950">
              <ShieldCheck size={20} />
            </div>
            <div>
              <div className="text-base font-extrabold text-slate-950 dark:text-white">أورفانتا</div>
              <div className="font-num text-[10px] font-semibold tracking-[0.18em] text-slate-500 dark:text-slate-400">
                OWNER ACCESS
              </div>
            </div>
          </div>
          <span className="rounded-full border border-emerald-500/25 bg-emerald-500/10 px-3 py-1 text-[11px] font-bold text-emerald-700 dark:text-emerald-300">
            نسخة خاصة
          </span>
        </div>

        <h1 className="mt-7 text-2xl font-extrabold text-slate-950 dark:text-white">
          فتح Orvanta على هذا الجهاز
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
          مرحباً بعودتك. أدخل رمز المالك للوصول إلى ملفات الشركة وقراراتها والمكتب الحي.
        </p>

        {missingSetup ? (
          <div
            className="mt-6 rounded-2xl border border-rose-500/30 bg-rose-500/10 p-4 text-xs font-semibold text-rose-700 dark:text-rose-300"
            role="alert"
          >
            حماية النسخة الخاصة غير مهيأة على الخادم. يجب ضبط مفتاح وصول المالك قبل فتح النظام.
          </div>
        ) : (
          <form onSubmit={submit} className="entry-form mt-6 space-y-4">
            <div>
              <label
                className="mb-2 block text-xs font-bold text-slate-700 dark:text-slate-300"
                htmlFor="owner-code"
              >
                رمز وصول المالك
              </label>
              <div className="flex items-center gap-2.5 rounded-2xl border border-slate-300/80 bg-white/80 px-4 py-3 focus-within:border-blue-500 dark:border-white/15 dark:bg-white/[0.06] dark:focus-within:border-cyan-400">
                <KeyRound size={18} className="shrink-0 text-slate-400" aria-hidden="true" />
                <input
                  className="w-full bg-transparent text-sm text-slate-950 outline-none placeholder:text-slate-400 dark:text-white"
                  id="owner-code"
                  name="owner-code"
                  type="password"
                  autoComplete="one-time-code"
                  required
                  maxLength={128}
                  disabled={!ready || loading}
                  value={code}
                  onChange={(event) => setCode(event.target.value)}
                  placeholder="رمز الوصول الخاص"
                  dir="ltr"
                  aria-describedby="entry-session-note"
                />
              </div>
            </div>

            {error ? (
              <div
                className="rounded-2xl border border-rose-500/30 bg-rose-500/10 p-3.5 text-xs font-semibold text-rose-700 dark:text-rose-300"
                role="alert"
              >
                {error}
              </div>
            ) : null}

            <button
              className="glow-cta-light flex w-full items-center justify-center gap-2 rounded-full py-3.5 text-sm font-bold text-white transition hover:brightness-105 disabled:opacity-50 cursor-pointer"
              type="submit"
              disabled={!ready || loading}
            >
              {loading ? <Loader2 className="animate-spin" size={18} /> : null}
              <span>{loading ? "جارٍ التحقق…" : "فتح النسخة الخاصة"}</span>
              <ArrowLeft size={18} aria-hidden="true" />
            </button>

            <p id="entry-session-note" className="text-center text-xs text-slate-500 dark:text-slate-400">
              يبقى هذا الجهاز معتمداً لمدة سنة. يمكنك قفله في أي وقت من داخل مساحة العمل.
            </p>
          </form>
        )}

        <footer className="mt-8 flex items-center justify-between border-t border-slate-200/80 pt-5 text-xs font-semibold text-slate-500 dark:border-white/10 dark:text-slate-400">
          <span>مكتب إدارة الأعمال</span>
          <span>أورفانتا</span>
        </footer>
      </section>
    </main>
  );
}
