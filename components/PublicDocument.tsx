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
        <div className="glass-light flex items-center justify-between rounded-full px-5 py-3">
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
        <div className="glass-light rounded-[32px] p-8 sm:p-12 space-y-5 [&_h1]:text-3xl [&_h1]:font-extrabold [&_h1]:text-slate-950 dark:[&_h1]:text-white [&_h2]:pt-4 [&_h2]:text-lg [&_h2]:font-bold [&_h2]:text-slate-900 dark:[&_h2]:text-slate-100 [&_p]:text-sm [&_p]:leading-relaxed [&_p]:text-slate-700 dark:[&_p]:text-slate-300 [&_ul]:list-disc [&_ul]:ps-6 [&_ul]:space-y-2 [&_li]:text-sm [&_li]:text-slate-700 dark:[&_li]:text-slate-300">
          {children}
        </div>
      </main>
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
      <p className="font-num text-xs font-bold tracking-widest text-blue-600 dark:text-cyan-400">Orvanta</p>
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
      <p>لا نبيع بيانات الشركة، ولا نشاركها مع طرف آخر. لا نستخدم هذه الصلاحيات للإعلان أو لبناء ملف عن أشخاص خارج عمل الشركة.</p>
      <p>
        للاستفسار: <a href={"mailto:" + CONTACT} dir="ltr" className="font-num underline">{CONTACT}</a>
      </p>
      <PublicLinks />

      <section className="mt-8 border-t border-slate-200/80 pt-6 dark:border-white/10" lang="en" dir="ltr">
        <h2>Privacy</h2>
        <p>Orvanta is an internal business operating system operated by Orvanta. It runs for the company owner.</p>
        <p>The owner connects a Google account. Orvanta requests only these scopes, and only to act on that owner’s behalf:</p>
        <ul>
          <li><span>gmail.compose</span> to draft email in the owner’s mailbox. A message is sent only after the owner approves that send inside Orvanta.</li>
          <li><span>spreadsheets</span> to write spreadsheets in the owner’s account.</li>
          <li><span>drive.file</span> to write files the system creates in the owner’s account.</li>
        </ul>
        <p>Company data is not sold and not shared with anyone else. These scopes are not used for advertising or for profiling people outside the company’s work.</p>
        <p>
          Contact: <a href={"mailto:" + CONTACT} className="underline">{CONTACT}</a>
        </p>
      </section>
    </PublicFrame>
  );
}

export function TermsOfUse() {
  return (
    <PublicFrame>
      <p className="font-num text-xs font-bold tracking-widest text-blue-600 dark:text-cyan-400">Orvanta</p>
      <h1>الشروط</h1>
      <p>أورفانتا نظام تشغيل أعمال داخلي تديره أورفانتا. استخدام المكتب الخاص مقصور على صاحب الشركة، والدخول إليه يبقى مقيداً.</p>
      <p>
        بيانات حساب Google تُستخدم فقط كما هو موضح في سياسة الخصوصية، بالصلاحيات <span dir="ltr" className="font-num font-semibold">gmail.compose</span> و<span dir="ltr" className="font-num font-semibold">spreadsheets</span> و<span dir="ltr" className="font-num font-semibold">drive.file</span>: مسودات البريد، وجداول البيانات، والملفات، نيابة عن صاحب الشركة.
      </p>
      <p>لا تُباع بيانات الشركة ولا تُشارك مع طرف آخر.</p>
      <p>
        للاستفسار: <a href={"mailto:" + CONTACT} dir="ltr" className="font-num underline">{CONTACT}</a>
      </p>
      <PublicLinks />

      <section className="mt-8 border-t border-slate-200/80 pt-6 dark:border-white/10" lang="en" dir="ltr">
        <h2>Terms</h2>
        <p>Orvanta is an internal business operating system operated by Orvanta. The private office is for the company owner, and access to it stays restricted.</p>
        <p>Google account data is used only as the privacy policy describes, through the gmail.compose, spreadsheets, and drive.file scopes: email drafts, spreadsheets, and files, on the company owner’s behalf.</p>
        <p>Company data is not sold and not shared with anyone else.</p>
        <p>
          Contact: <a href={"mailto:" + CONTACT} className="underline">{CONTACT}</a>
        </p>
      </section>
    </PublicFrame>
  );
}
