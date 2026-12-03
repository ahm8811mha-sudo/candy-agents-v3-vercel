import Link from "next/link";
import type { ReactNode } from "react";
import "./brand-shift.css";
import "./public-document.css";

const CONTACT = "orvantacompany@gmail.com";

/** The v2 mark: a ring cut at 45 degrees, its two halves shifted apart. */
function ShiftMark({ size, night = false, animate = false }: { size: number; night?: boolean; animate?: boolean }) {
  const className = ["shift-mark", night ? "shift-mark--night" : "", animate ? "shift-mark--animate" : ""].filter(Boolean).join(" ");
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 120 120" aria-hidden="true" focusable="false">
      <g transform="translate(-3.5 3.5)">
        <path className="shift-mark__b" d="M27.47 92.53 A46 46 0 0 0 92.53 27.47 L75.56 44.44 A22 22 0 0 1 44.44 75.56 Z" />
        <g transform="translate(7 -7)">
          <path className="shift-mark__a" d="M92.53 27.47 A46 46 0 0 0 27.47 92.53 L44.44 75.56 A22 22 0 0 1 75.56 44.44 Z" />
        </g>
      </g>
    </svg>
  );
}

/** Presentational frame shared by the public documents. Adds no text of its own. */
function PublicFrame({ children }: { children: ReactNode }) {
  return (
    <article className="public-doc shift-scope">
      <header className="public-doc__bar">
        <div className="public-doc__bar-inner">
          <div className="public-doc__brand">
            <ShiftMark size={36} animate />
            <span className="public-doc__brand-ar">أورفانتا</span>
          </div>
          <span className="public-doc__brand-en" lang="en" dir="ltr">ORVANTA</span>
        </div>
      </header>
      <div className="public-doc__main">
        <div className="public-doc__sheet">{children}</div>
        <div className="public-doc__aside" aria-hidden="true">
          <ShiftMark size={220} animate />
        </div>
      </div>
      <footer className="public-doc__foot">
        <div className="public-doc__foot-inner">
          <ShiftMark size={28} night />
          <span className="public-doc__foot-name" lang="en" dir="ltr">ORVANTA</span>
        </div>
      </footer>
    </article>
  );
}

export function PublicLinks() {
  return (
    <nav className="public-doc__links" aria-label="صفحات عامة">
      <Link href="/">أورفانتا</Link>
      <Link href="/privacy">الخصوصية</Link>
      <Link href="/terms">الشروط</Link>
      <Link href="/login">دخول المكتب</Link>
      <a href={`mailto:${CONTACT}`}>{CONTACT}</a>
    </nav>
  );
}

export function PublicHome() {
  return (
    <PublicFrame>
        <p className="public-doc__mark">Orvanta</p>
        <h1>أورفانتا</h1>
        <p>نظام تشغيل أعمال داخلي تديره أورفانتا. المكتب الخاص لصاحب الشركة، وليس خدمة عامة.</p>
        <p>
          للتواصل: <a href={`mailto:${CONTACT}`}>{CONTACT}</a>
        </p>
        <PublicLinks />

        <section className="public-doc__en" lang="en" dir="ltr">
          <h2>Orvanta</h2>
          <p>Orvanta is an internal business operating system operated by Orvanta. The private office belongs to the company owner. It is not a public service.</p>
          <p>
            Contact: <a href={`mailto:${CONTACT}`}>{CONTACT}</a>
          </p>
        </section>
    </PublicFrame>
  );
}

export function PrivacyPolicy() {
  return (
    <PublicFrame>
        <p className="public-doc__mark">Orvanta</p>
        <h1>الخصوصية</h1>
        <p>أورفانتا نظام تشغيل أعمال داخلي تديره أورفانتا. يُستخدم لحساب صاحب الشركة فقط.</p>
        <h2>ما يتصل بحساب Google</h2>
        <p>يربط صاحب الشركة حسابه بنفسه. الصلاحيات المستخدمة ثلاث فقط، ونيابة عنه:</p>
        <ul>
          <li><span dir="ltr">gmail.compose</span> لإنشاء مسودات البريد في صندوقه. لا تخرج رسالة إلا إذا اعتمد صاحب الشركة إرسالها داخل أورفانتا.</li>
          <li><span dir="ltr">spreadsheets</span> لكتابة جداول البيانات في حسابه.</li>
          <li><span dir="ltr">drive.file</span> لكتابة الملفات التي ينشئها النظام في حسابه.</li>
        </ul>
        <h2>ما لا نفعله</h2>
        <p>لا نبيع بيانات الشركة، ولا نشاركها مع طرف آخر. لا نستخدم هذه الصلاحيات للإعلان أو لبناء ملف عن أشخاص خارج عمل الشركة.</p>
        <p>
          للاستفسار: <a href={`mailto:${CONTACT}`}>{CONTACT}</a>
        </p>
        <PublicLinks />

        <section className="public-doc__en" lang="en" dir="ltr">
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
            Contact: <a href={`mailto:${CONTACT}`}>{CONTACT}</a>
          </p>
        </section>
    </PublicFrame>
  );
}

export function TermsOfUse() {
  return (
    <PublicFrame>
        <p className="public-doc__mark">Orvanta</p>
        <h1>الشروط</h1>
        <p>أورفانتا نظام تشغيل أعمال داخلي تديره أورفانتا. استخدام المكتب الخاص مقصور على صاحب الشركة، والدخول إليه يبقى مقيداً.</p>
        <p>
          بيانات حساب Google تُستخدم فقط كما هو موضح في سياسة الخصوصية، بالصلاحيات <span dir="ltr">gmail.compose</span> و<span dir="ltr">spreadsheets</span> و<span dir="ltr">drive.file</span>: مسودات البريد، وجداول البيانات، والملفات، نيابة عن صاحب الشركة.
        </p>
        <p>لا تُباع بيانات الشركة ولا تُشارك مع طرف آخر.</p>
        <p>
          للاستفسار: <a href={`mailto:${CONTACT}`}>{CONTACT}</a>
        </p>
        <PublicLinks />

        <section className="public-doc__en" lang="en" dir="ltr">
          <h2>Terms</h2>
          <p>Orvanta is an internal business operating system operated by Orvanta. The private office is for the company owner, and access to it stays restricted.</p>
          <p>Google account data is used only as the privacy policy describes, through the gmail.compose, spreadsheets, and drive.file scopes: email drafts, spreadsheets, and files, on the company owner’s behalf.</p>
          <p>Company data is not sold and not shared with anyone else.</p>
          <p>
            Contact: <a href={`mailto:${CONTACT}`}>{CONTACT}</a>
          </p>
        </section>
    </PublicFrame>
  );
}
