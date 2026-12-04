"use client";

import Link from "next/link";
import { useEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type FormEvent } from "react";
import { EMAIL, PAGES, content, type Lang, type PageId } from "./content";
import "../brand-shift.css";
import "./site.css";
import "./site-extra.css";

// The Shift mark: a ring cut at 45 degrees, its two halves shifted apart.
const PATH_A = "M92.53 27.47 A46 46 0 0 0 27.47 92.53 L44.44 75.56 A22 22 0 0 1 75.56 44.44 Z";
const PATH_B = "M27.47 92.53 A46 46 0 0 0 92.53 27.47 L75.56 44.44 A22 22 0 0 1 44.44 75.56 Z";
const THEMES = { brand: ["#2E6B66", "#22282B"], inverse: ["#C98A3A", "#E9E5DC"], tint: ["#D7E3DF", "#E7E2D8"], night: ["#2E6B66", "#22352F"] } as const;
type Theme = keyof typeof THEMES;

function Mark({ theme = "brand", className = "" }: { theme?: Theme; className?: string }) {
  const [a, b] = THEMES[theme];
  return (
    <svg className={`os-mark ${className}`} viewBox="0 0 120 120" aria-hidden="true" focusable="false">
      <g transform="translate(-3.5 3.5)">
        <path className="os-half-b" d={PATH_B} fill={b} />
        <path className="os-half-a" d={PATH_A} fill={a} />
      </g>
    </svg>
  );
}

const i = (n: number) => ({ "--i": n }) as CSSProperties;

function subscribeHash(onChange: () => void) {
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
}
const readHash = () => window.location.hash;
const serverHash = () => "";

function pageFromHash(hash: string): PageId {
  const name = hash.replace(/^#/, "") as PageId;
  return PAGES.includes(name) ? name : "home";
}

const PRODUCTS = Array.from({ length: 8 }, (_, n) => ({ n, cat: n % 3 === 2 ? 2 : 1 }));
type Tab = "partner" | "product" | "store";

/**
 * The public Orvanta company site: five views on the anonymous "/" document
 * (hash routes #about, #activities, #store, #contact), so no new server route
 * and no change to the owner gate. Presentation and client state only.
 */
export default function PublicSite() {
  const page = pageFromHash(useSyncExternalStore(subscribeHash, readHash, serverHash));
  const [lang, setLang] = useState<Lang>("ar");
  const [menuOpen, setMenuOpen] = useState(false);
  const [cat, setCat] = useState(0);
  const [cart, setCart] = useState(0);
  const [added, setAdded] = useState<number | null>(null);
  const [tab, setTab] = useState<Tab>("partner");
  const [mailNote, setMailNote] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const site = useRef<HTMLDivElement>(null);
  const tabs = useRef<HTMLDivElement>(null);
  const wipe = useRef<HTMLDivElement>(null);
  const firstPage = useRef(true);
  const c = content(lang);
  const ar = lang === "ar";

  // JS is running: enable reveal motion and the logo shift.
  useEffect(() => {
    const node = root.current;
    if (!node) return;
    node.classList.add("os-js");
    const timer = window.setTimeout(() => node.classList.add("os-ready"), 1100);
    return () => window.clearTimeout(timer);
  }, []);

  // Page change: wipe, scroll to top, title, reveal on scroll.
  useEffect(() => {
    const node = root.current;
    if (!node) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    document.title = c.titles[page] + " | ORVANTA";
    if (!firstPage.current) {
      window.scrollTo({ top: 0 });
      const w = wipe.current;
      if (w && !reduce) { w.classList.remove("os-run"); void w.offsetWidth; w.classList.add("os-run"); }
    }
    firstPage.current = false;
    const current = node.querySelector(`[data-page="${page}"]`);
    if (!current) return;
    const io = new IntersectionObserver((entries) => entries.forEach((e) => {
      if (e.isIntersecting) { e.target.classList.add("os-in"); io.unobserve(e.target); }
    }), { threshold: 0.14, rootMargin: "0px 0px -6% 0px" });
    current.querySelectorAll(".os-reveal,[data-mask]").forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [page, lang, c.titles]);

  // Scroll-linked motion: progress bar, header edge, parallax, ring spin, process track.
  useEffect(() => {
    const node = root.current;
    if (!node) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let ticking = false;
    const run = () => {
      const y = window.scrollY;
      const h = document.documentElement.scrollHeight - window.innerHeight;
      const bar = node.querySelector<HTMLElement>(".os-progress");
      if (bar) bar.style.transform = `scaleX(${h > 0 ? y / h : 0})`;
      node.querySelector(".os-site-header")?.classList.toggle("os-scrolled", y > 8);
      const current = node.querySelector(`[data-page="${page}"]`);
      if (current && !reduce) {
        current.querySelectorAll<HTMLElement>("[data-parallax]").forEach((el) => {
          el.style.transform = `translateY(${y * Number(el.dataset.parallax)}px) rotate(${y * 0.03}deg)`;
        });
        current.querySelectorAll<HTMLElement>("[data-spin]").forEach((el) => {
          const svg = el.querySelector<SVGElement>("svg");
          if (svg) svg.style.transform = `rotate(${(window.innerHeight - el.getBoundingClientRect().top) * 0.12 * Number(el.dataset.spin)}deg)`;
        });
      }
      const steps = current?.querySelector<HTMLElement>("[data-steps]");
      if (steps) {
        const r = steps.getBoundingClientRect();
        const p = Math.min(1, Math.max(0, (window.innerHeight * 0.85 - r.top) / (r.height + window.innerHeight * 0.3)));
        steps.querySelector<HTMLElement>(".os-track i")?.style.setProperty("--p", p.toFixed(3));
      }
      ticking = false;
    };
    const onScroll = () => { if (!ticking) { ticking = true; window.requestAnimationFrame(run); } };
    window.addEventListener("scroll", onScroll, { passive: true });
    run();
    return () => window.removeEventListener("scroll", onScroll);
  }, [page]);

  // Contact tabs: slide the indicator under the chosen tab.
  useEffect(() => {
    const place = () => {
      const box = tabs.current;
      const on = box?.querySelector<HTMLElement>("button.os-on");
      const ind = box?.querySelector<HTMLElement>(".os-ind");
      if (!box || !on || !ind) return;
      ind.style.width = `${on.offsetWidth}px`;
      ind.style.insetInlineStart = `${ar ? box.offsetWidth - on.offsetLeft - on.offsetWidth : on.offsetLeft}px`;
    };
    place();
    const late = window.setTimeout(place, 300);
    window.addEventListener("resize", place);
    return () => { window.clearTimeout(late); window.removeEventListener("resize", place); };
  }, [tab, lang, page, ar]);

  function addToCart(n: number) {
    setCart((v) => v + 1);
    setAdded(n);
    window.setTimeout(() => setAdded((v) => (v === n ? null : v)), 1400);
  }

  function sendMail(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const lines = [
      `${c.contact.tabs[tab]}`,
      `${c.contact.name[0]}: ${data.get("name") || ""}`,
      `${c.contact.phone[0]}: ${data.get("phone") || ""}`,
      `${c.contact.extra[tab][0]}: ${data.get("extra") || ""}`,
      "",
      String(data.get("message") || ""),
    ];
    setMailNote(true);
    window.location.href = `mailto:${EMAIL}?subject=${encodeURIComponent(c.contact.subject)}&body=${encodeURIComponent(lines.join("\n"))}`;
  }

  const navLink = (id: PageId) => (
    <a key={id} href={`#${id}`} className={page === id ? "os-active" : undefined} aria-current={page === id ? "page" : undefined} onClick={() => setMenuOpen(false)}>{c.nav[id]}</a>
  );
  const arr = <span className="os-arr" aria-hidden="true">←</span>;
  const productCard = (p: { n: number; cat: number }, k: number) => (
    <div key={p.n} className={`os-product os-reveal${cat !== 0 && cat !== p.cat ? " os-hide" : ""}`} style={i(k % 4)}>
      <div className="os-media"><span><Mark /></span><em className="os-sample">{c.store.sample}</em></div>
      <span className="os-cat">{c.store.cats[p.cat]}</span>
      <h3>{c.store.product(p.n)}</h3>
      <div className="os-row"><b className="os-en">{c.store.price}</b>
        <button type="button" className={`os-add${added === p.n ? " os-ok" : ""}`} onClick={() => addToCart(p.n)}>{added === p.n ? c.store.added : c.store.add}</button>
      </div>
    </div>
  );
  const head = (over: string, title: string, link?: { href: string; label: string }) => (
    <div className="os-shead">
      <div className="os-t"><span className="os-overline os-reveal">{over}</span><h2 className="os-display-l os-reveal" style={i(1)}>{title}</h2></div>
      {link ? <a href={link.href} className="os-btn os-btn-secondary os-reveal">{link.label} {arr}</a> : null}
    </div>
  );
  const cta = (
    <div className="os-tint os-sec"><div className="os-wrap os-cta">
      <div><h2 className="os-display-l os-reveal">{c.cta.title}</h2><p className="os-lead os-reveal" style={i(1)}>{c.cta.lead}</p></div>
      <a href="#contact" className="os-btn os-btn-primary os-reveal" style={i(2)}>{c.cta.button} {arr}</a>
    </div></div>
  );

  return (
    <div className="osite" dir={ar ? "rtl" : "ltr"} lang={lang} ref={site}>
      <div className="os-root" ref={root}>
        <div className="os-loader" aria-hidden="true" onAnimationEnd={(e) => { if (e.animationName.startsWith("os-loader-out")) e.currentTarget.classList.add("os-gone"); }}><Mark theme="inverse" /></div>
        <div className="os-wipe" ref={wipe} aria-hidden="true" />
        <div className="os-progress" aria-hidden="true" />

        <header className="os-site os-site-header">
          <div className="os-wrap os-bar">
            <a href="#home" className="os-logo" aria-label={c.homeLabel}><Mark /><span className="os-word"><b>أورفانتا</b><small>ORVANTA</small></span></a>
            <nav className="os-main" aria-label={ar ? "القائمة الرئيسية" : "Main menu"}>{PAGES.map(navLink)}</nav>
            <div className="os-actions">
              <button type="button" className="os-lang os-desk" onClick={() => setLang(ar ? "en" : "ar")} aria-label={c.langLabel}>{c.langSwitch}</button>
              <a href="#store" className="os-cart" aria-label={`${c.cart}: ${cart}`}>
                <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M5 8h14l-1.2 11.2a2 2 0 0 1-2 1.8H8.2a2 2 0 0 1-2-1.8L5 8Z" fill="none" stroke="currentColor" strokeWidth="1.6" /><path d="M9 8V6.5a3 3 0 0 1 6 0V8" fill="none" stroke="currentColor" strokeWidth="1.6" /></svg>
                <span className={`os-count${cart ? " os-on" : ""}`}>{cart}</span>
              </a>
              <Link href="/login" className="os-btn os-btn-secondary os-office">{c.office}</Link>
              <a href="#contact" className="os-btn os-btn-primary os-partner">{c.partner}</a>
              <button type="button" className="os-burger" aria-label={c.menu} aria-expanded={menuOpen} onClick={() => setMenuOpen(true)}>
                <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h10" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>
              </button>
            </div>
          </div>
        </header>

        <div className={`os-mnav${menuOpen ? " os-open" : ""}`} aria-hidden={!menuOpen} inert={!menuOpen}>
          <button type="button" className="os-close" onClick={() => setMenuOpen(false)}>{c.close} ✕</button>
          {PAGES.map(navLink)}
          <Link href="/login" className="os-mnav-office">{c.office}</Link>
          <button type="button" className="os-lang" onClick={() => setLang(ar ? "en" : "ar")} aria-label={c.langLabel}>{c.langSwitch}</button>
        </div>

        <main>
          {/* HOME */}
          <section className={`os-page${page === "home" ? " os-current" : ""}`} data-page="home">
            <div className="os-wrap os-hero">
              <div className="os-gridbg" />
              <div className="os-copy">
                <span className="os-overline os-reveal">ORVANTA · SAUDI TRADING COMPANY</span>
                <h1 className="os-display-xl" data-mask>
                  <span className="os-mask-line"><span>{c.hero.l1}</span></span>
                  <span className="os-mask-line" style={i(1)}><span><span className="os-underline-draw">{c.hero.l2}</span></span></span>
                </h1>
                <p className="os-lead os-reveal" style={i(3)}>{c.hero.lead}</p>
                <div className="os-ctas os-reveal" style={i(4)}>
                  <a href="#activities" className="os-btn os-btn-primary">{c.hero.explore} {arr}</a>
                  <a href="#store" className="os-btn os-btn-secondary">{c.hero.store}</a>
                </div>
              </div>
              <div className="os-art" aria-hidden="true"><div className="os-orbit" /><span data-parallax="0.08" className="os-mark-host"><Mark /></span><div className="os-cut" /></div>
            </div>
            <div className="os-surface os-sec"><div className="os-wrap">
              {head("WHAT WE DO", c.actsTitle, { href: "#activities", label: c.allActs })}
              <div className="os-cards">
                {c.acts.map((a, k) => (
                  <a key={a.n} href="#activities" className={`os-card os-reveal${a.dark ? " os-dark" : ""}`} style={i(k)}>
                    <div className="os-top"><span className="os-ring"><Mark theme={a.dark ? "inverse" : "tint"} /></span><span className="os-idx">{a.n}</span></div>
                    <h3 className="os-heading-m">{a.t}</h3><p>{a.d}</p><span className="os-more">{c.more} {arr}</span>
                  </a>
                ))}
              </div>
            </div></div>
            <div className="os-sec"><div className="os-wrap">
              {head("HOW WE WORK", c.howTitle)}
              <div className="os-steps" data-steps><div className="os-track"><i /></div>
                {c.steps.map(([n, t, d], k) => (
                  <div key={n} className="os-step os-reveal" style={i(k)}><span className="os-n">{n}</span><h3 className="os-heading-m">{t}</h3><p>{d}</p></div>
                ))}
              </div>
            </div></div>
            <div className="os-night os-sec"><div className="os-wrap os-biz">
              <div><span className="os-overline os-reveal">ORVANTA BUSINESS</span>
                <h2 className="os-display-l os-reveal os-biz-title" style={i(1)}>{c.biz.title}</h2>
                <p className="os-lead os-reveal" style={i(2)}>{c.biz.lead}</p>
                <div className="os-pills os-reveal os-biz-pills" style={i(3)}>{c.biz.pills.map((p) => <span key={p} className="os-pill">{p}</span>)}</div>
                <a href="#contact" className="os-btn os-btn-night os-reveal" style={i(4)}>{c.partner} {arr}</a>
              </div>
              <div className="os-rings" aria-hidden="true"><span data-spin="1"><Mark theme="night" /></span><span data-spin="-1"><Mark theme="inverse" /></span><span data-spin="1.5"><Mark theme="night" /></span></div>
            </div></div>
            <div className="os-sec"><div className="os-wrap">
              {head("ORVANTA STORE", c.storeTeaser, { href: "#store", label: c.allProducts })}
              <div className="os-products">{PRODUCTS.slice(0, 4).map((p, k) => productCard({ ...p, cat: p.cat }, k))}</div>
              <p className="os-store-note">{c.store.note}</p>
            </div></div>
            {cta}
          </section>

          {/* ABOUT */}
          <section className={`os-page${page === "about" ? " os-current" : ""}`} data-page="about">
            <div className="os-wrap os-phead">
              <span className="os-overline os-reveal">ABOUT ORVANTA</span>
              <h1 className="os-display-xl" data-mask><span className="os-mask-line"><span>{c.about.l1}</span></span><span className="os-mask-line" style={i(1)}><span>{c.about.l2a}<span className="os-underline-draw">{c.about.l2b}</span></span></span></h1>
              <p className="os-lead os-reveal" style={i(3)}>{c.about.lead}</p>
            </div>
            <div className="os-surface os-sec"><div className="os-wrap">
              {head("PRINCIPLES", c.about.valuesTitle)}
              <div className="os-values">{c.about.values.map(([n, t, d], k) => <div key={n} className="os-value os-reveal" style={i(k)}><span className="os-n">{n}</span><h3 className="os-heading-m">{t}</h3><p>{d}</p></div>)}</div>
            </div></div>
            <div className="os-sec"><div className="os-wrap">
              {head("GOVERNANCE", c.about.govTitle)}
              <div className="os-gov">{c.about.gov.map(([role, name], k) => <div key={role} className="os-reveal" style={i(k)}><small>{role}</small><h3 className="os-heading-m">{name}</h3></div>)}</div>
            </div></div>
            {cta}
          </section>

          {/* ACTIVITIES */}
          <section className={`os-page${page === "activities" ? " os-current" : ""}`} data-page="activities">
            <div className="os-wrap os-phead">
              <span className="os-overline os-reveal">WHAT WE DO</span>
              <h1 className="os-display-xl" data-mask><span className="os-mask-line"><span>{c.activities.l1}</span></span><span className="os-mask-line" style={i(1)}><span><span className="os-underline-draw">{c.activities.l2}</span></span></span></h1>
            </div>
            <div className="os-wrap os-arows">
              {c.acts.map((a) => (
                <article key={a.n} className="os-arow">
                  <div className="os-reveal"><div className="os-num" aria-hidden="true">{a.n}</div></div>
                  <div>
                    <span className="os-overline os-reveal">ACTIVITY {a.n}</span>
                    <h2 className="os-display-l os-reveal os-arow-title" style={i(1)}>{a.t}</h2>
                    <p className="os-lead os-reveal" style={i(2)}>{a.d}</p>
                    <ul>{a.b.map((x, k) => <li key={x} className="os-reveal" style={i(k + 3)}>{x}</li>)}</ul>
                    <a href="#contact" className="os-btn os-btn-secondary os-reveal os-arow-cta" style={i(a.b.length + 3)}>{c.activities.ask} {arr}</a>
                  </div>
                </article>
              ))}
            </div>
            {cta}
          </section>

          {/* STORE (samples only) */}
          <section className={`os-page${page === "store" ? " os-current" : ""}`} data-page="store">
            <div className="os-wrap os-phead">
              <span className="os-overline os-reveal">ORVANTA STORE</span>
              <h1 className="os-display-xl" data-mask><span className="os-mask-line"><span>{c.store.title}</span></span></h1>
              <p className="os-lead os-reveal" style={i(2)}>{c.store.lead}</p>
            </div>
            <div className="os-wrap os-shop">
              <div className="os-shead">
                <div className="os-chips os-reveal" role="group" aria-label={c.store.cats[0]}>
                  {c.store.cats.map((label, k) => <button key={label} type="button" className={`os-chip${cat === k ? " os-on" : ""}`} aria-pressed={cat === k} onClick={() => setCat(k)}>{label}</button>)}
                </div>
                <span className="os-en os-reveal os-demo-label">{c.store.label}</span>
              </div>
              <div className="os-products">{PRODUCTS.map((p, k) => productCard(p, k))}</div>
              <p className="os-store-note">{c.store.note}</p>
            </div>
          </section>

          {/* CONTACT */}
          <section className={`os-page${page === "contact" ? " os-current" : ""}`} data-page="contact">
            <div className="os-wrap os-phead">
              <span className="os-overline os-reveal">CONTACT</span>
              <h1 className="os-display-xl" data-mask><span className="os-mask-line"><span>{c.contact.title}</span></span></h1>
            </div>
            <div className="os-wrap os-contact os-shop">
              <form className="os-formcard os-reveal" onSubmit={sendMail}>
                <div className="os-tabs" ref={tabs} role="group">
                  <span className="os-ind" />
                  {(["partner", "product", "store"] as Tab[]).map((t) => <button key={t} type="button" className={tab === t ? "os-on" : undefined} aria-pressed={tab === t} onClick={() => setTab(t)}>{c.contact.tabs[t]}</button>)}
                </div>
                <div className="os-two">
                  <div className="os-field"><label htmlFor="os-n">{c.contact.name[0]}</label><input id="os-n" name="name" required placeholder={c.contact.name[1]} autoComplete="name" /></div>
                  <div className="os-field"><label htmlFor="os-p">{c.contact.phone[0]}</label><input id="os-p" name="phone" inputMode="tel" placeholder={c.contact.phone[1]} autoComplete="tel" dir="ltr" /></div>
                </div>
                <div className="os-field"><label htmlFor="os-c">{c.contact.extra[tab][0]}</label><input id="os-c" name="extra" placeholder={c.contact.extra[tab][1]} /></div>
                <div className="os-field"><label htmlFor="os-m">{c.contact.message[0]}</label><textarea id="os-m" name="message" rows={5} placeholder={c.contact.message[1]} /></div>
                <button className="os-btn os-btn-primary os-send" type="submit">{c.contact.send} {arr}</button>
                <div className={`os-sent${mailNote ? " os-on" : ""}`} role="status">{c.contact.sendNote}<span className="os-en" dir="ltr">{EMAIL}</span></div>
              </form>
              <div className="os-info">
                <div className="os-box os-dark os-reveal" style={i(1)}><small>{c.contact.location[0]}</small><h3 className="os-heading-m">{c.contact.location[1]}</h3></div>
                <div className="os-box os-reveal" style={i(2)}><small>{c.contact.email}</small><a className="os-en os-mail" href={`mailto:${EMAIL}`} dir="ltr">{EMAIL}</a></div>
                <div className="os-box os-reveal" style={i(3)}><small>{c.contact.whatsapp[0]}</small><b>{c.contact.whatsapp[1]}</b></div>
              </div>
            </div>
          </section>
        </main>

        <footer className="os-site">
          <div className="os-wrap">
            <div className="os-cols">
              <div>
                <a href="#home" className="os-logo" aria-label={c.homeLabel}><Mark theme="inverse" /><span className="os-word"><b>أورفانتا</b><small>ORVANTA</small></span></a>
                <p className="os-display-l os-foot-tag">{c.footer.tagline}</p>
                <p className="os-en os-foot-alt">{c.footer.taglineAlt}</p>
              </div>
              <div><h4>{c.footer.company}</h4><ul><li><a href="#about">{c.nav.about}</a></li><li><a href="#store">{c.nav.store}</a></li><li><a href="#contact">{c.nav.contact}</a></li></ul></div>
              <div><h4>{c.footer.acts}</h4><ul>{c.acts.map((a) => <li key={a.n}><a href="#activities">{a.t}</a></li>)}</ul></div>
              <div><h4>{c.footer.contact}</h4><ul><li>{c.contact.location[1]}</li><li><a className="os-en" href={`mailto:${EMAIL}`} dir="ltr">{EMAIL}</a></li><li>{c.footer.whatsapp}</li></ul></div>
            </div>

            {/* The office statement Google's review reads: kept word for word. */}
            <section className="os-officenote" aria-labelledby="os-office-title">
              <div dir="rtl" lang="ar">
                <h2 id="os-office-title">أورفانتا</h2>
                <p>نظام تشغيل أعمال داخلي تديره أورفانتا. المكتب الخاص لصاحب الشركة، وليس خدمة عامة.</p>
                <p>للتواصل: <a href={`mailto:${EMAIL}`}>{EMAIL}</a></p>
                <nav className="os-officelinks" aria-label="صفحات عامة">
                  <Link href="/">أورفانتا</Link>
                  <Link href="/privacy">الخصوصية</Link>
                  <Link href="/terms">الشروط</Link>
                  <Link href="/login">دخول المكتب</Link>
                  <a href={`mailto:${EMAIL}`}>{EMAIL}</a>
                </nav>
              </div>
              <div lang="en" dir="ltr" className="os-officenote-en">
                <h3>Orvanta</h3>
                <p>Orvanta is an internal business operating system operated by Orvanta. The private office belongs to the company owner. It is not a public service.</p>
                <p>Contact: <a href={`mailto:${EMAIL}`}>{EMAIL}</a></p>
              </div>
            </section>

            <div className="os-legal"><span>{c.footer.legal}</span><span className="os-en">© 2026 ORVANTA</span></div>
          </div>
        </footer>
      </div>
    </div>
  );
}
