import Link from "next/link";
import type { ReactNode } from "react";
import ThemeToggle from "./ThemeToggle";
import PublicSite from "./public-site/PublicSite";

const CONTACT = "orvantacompany@gmail.com";

function ShiftMark({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 120 120" aria-hidden="true" focusable="false">
      <g transform="translate(-3.5 3.5)">
        <path
          d="M27.47 92.53 A46 46 0 0 0 92.53 27.47 L75.56 44.44 A22 22 0 0 1 44.44 75.56 Z"
          fill="currentColor"
          opacity="0.45"
        />
        <g transform="translate(7 -7)">
          <path
            d="M92.53 27.47 A46 46 0 0 0 27.47 92.53 L44.44 75.56 A22 22 0 0 1 75.56 44.44 Z"
            fill="currentColor"
          />
        </g>
      </g>
    </svg>
  );
}

function PublicFrame({ children }: { children: ReactNode }) {
  return (
    <article className="min-h-screen bg-[#eef3f9] text-slate-900 transition-colors dark:bg-[#070a10] dark:text-slate-100">
      <header className="mx-auto max-w-[1120px] px-6 pt-6">
        <div className="glass-light dark:vision-pill flex items-center justify-between rounded-full px-5 py-3">
          <Link href="/" className="flex items-center gap-3">
            <span className="flex h-9 w-9 items-center justify-center rounded-full bg-slate-950 text-white dark:bg-white dark:text-slate-950">
              <ShiftMark size={20} />
            </span>
            <span className="text-base font-extrabold text-slate-950 dark:text-white">أورفانتا</span>
          </Link>
          <div className="flex items-center gap-3">
            <ThemeToggle />
            <Link
              href="/login"
              className="rounded-full bg-slate-950 px-4 py-2 text-xs font-bold text-white dark:bg-white dark:text-slate-950"
            >
              دخول المكتب
            </Link>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[920px] px-6 py-12">
        <div className="glass-light dark:vision-window rounded-[32px] p-8 sm:p-12 space-y-5 [&_h1]:text-3xl [&_h1]:font-extrabold [&_h1]:text-slate-950 dark:[&_h1]:text-white [&_h2]:pt-4 [&_h2]:text-lg [&_h2]:font-bold [&_h2]:text-slate-900 dark:[&_h2]:text-slate-100 [&_p]:text-sm [&_p]:leading-relaxed [&_p]:text-slate-700 dark:[&_p]:text-slate-300 [&_ul]:list-disc [&_ul]:ps-6 [&_ul]:space-y-2 [&_li]:text-sm [&_li]:text-slate-700 dark:[&_li]:text-slate-300">
          {children}
        </div>
      </main>

      <footer className="mx-auto max-w-[920px] px-6 pb-12">
        <PublicLinks />
      </footer>
    </article>
  );
}

export function PublicLinks() {
  return (
    <nav className="flex flex-wrap items-center justify-between gap-4 border-t border-slate-200/80 pt-6 text-xs font-semibold text-slate-600 dark:border-white/10 dark:text-slate-400" aria-label="صفحات عامة">
      <div className="flex flex-wrap items-center gap-5">
        <Link href="/" className="hover:text-slate-950 dark:hover:text-white">أورفانتا</Link>
        <Link href="/privacy" className="hover:text-slate-950 dark:hover:text-white">الخصوصية</Link>
        <Link href="/terms" className="hover:text-slate-950 dark:hover:text-white">الشروط</Link>
        <Link href="/login" className="hover:text-slate-950 dark:hover:text-white">دخول المكتب</Link>
      </div>
      <a href={"mailto:" + CONTACT} dir="ltr" className="font-num hover:text-slate-950 dark:hover:text-white">
        {CONTACT}
      </a>
    </nav>
  );
}

export function PublicHome() {
  return <PublicSite />;
}

export function PrivacyPolicy() {
  return (
    <PublicFrame>
      <p className="font-num text-xs font-bold tracking-widest text-blue-600 dark:text-cyan-400">ORVANTA</p>
      <h1>الخصوصية</h1>
      <p>أورفانتا نظام تشغيل أعمال داخلي تديره أورفانتا. يُستخدم لحساب صاحب الشركة فقط.</p>
      <h2>ما يتصل بحساب Google</h2>
      <p>يربط صاحب الشركة حسابه بنفسه. الصلاحيات المستخدمة ثلاث فقط، ونيابة عنه:</p>
      <ul>
        <li><span dir="ltr" className="font-num font-semibold">gmail.compose</span> لإنشاء مسودات البريد في صندوقه. لا تخرج رسالة إلا إذا اعتمد صاحب الشركة إرسالها داخل أورفانتا.</li>
        <li><span dir="ltr" className="font-num font-semibold">spreadsheets</span> لكتابة جداول البيانات في حسابه.</li>
        <li><span dir="ltr" className="font-num font-semibold">drive.file</span> لكتابة الملفات التي ينشئها النظام في حسابه.</li>
      </ul>
      <h2>ما لا نفعله</h2>
      <p>لا نبيع البيانات ولا نشاركها مع أي طرف ثالث ولا نستخدمها للإعلانات. يلتزم استخدام بيانات Google بسياسة بيانات مستخدمي خدمات Google API بما في ذلك متطلبات الاستخدام المحدود.</p>
      <h2>الإيقاف أو الحذف</h2>
      <p>يمكن إلغاء الربط في أي وقت من إعدادات أمان حساب Google، أو التواصل معنا على <a href={"mailto:" + CONTACT} dir="ltr" className="font-num underline">{CONTACT}</a>.</p>
    </PublicFrame>
  );
}

export function TermsOfService() {
  return (
    <PublicFrame>
      <p className="font-num text-xs font-bold tracking-widest text-blue-600 dark:text-cyan-400">ORVANTA</p>
      <h1>الشروط</h1>
      <p>أورفانتا نظام تشغيل أعمال داخلي خاص بشركة أورفانتا ومالكها، وليس خدمة عامة مفتوحة للتسجيل.</p>
      <h2>الاستخدام المصرّح به</h2>
      <p>يقتصر الدخول إلى مساحة العمل الداخلية على صاحب الشركة وممثليه المعتمدين عبر رمز الوصول الخاص. تُوثَّق جميع القرارات وطلبات الصرف داخل السجل التشغيلي.</p>
      <h2>التواصل</h2>
      <p>للاستفسارات المتعلقة بالشروط أو الخصوصية: <a href={"mailto:" + CONTACT} dir="ltr" className="font-num underline">{CONTACT}</a>.</p>
    </PublicFrame>
  );
}

export const TermsOfUse = TermsOfService;
