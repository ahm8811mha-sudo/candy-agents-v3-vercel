/**
 * Copy for the public company site, Arabic first with an English mirror.
 * Facts come from the owner's approved brief and CV only. Store items are
 * labelled samples; no real product, price, cart or payment exists here.
 */
export type Lang = "ar" | "en";
export type PageId = "home" | "about" | "activities" | "store" | "contact";
export const PAGES: PageId[] = ["home", "about", "activities", "store", "contact"];

export const EMAIL = "orvantacompany@gmail.com";

type Activity = { n: string; t: string; d: string; b: string[]; dark?: boolean };

const ACTS: Record<Lang, Activity[]> = {
  ar: [
    { n: "01", t: "التجارة الإلكترونية", d: "متجر أورفانتا: منتجات مختارة بتجربة شراء واضحة وبسيطة.", b: ["متجر إلكتروني على Shopify", "هوية واحدة للموقع والمتجر", "يضم كل خطوط منتجات أورفانتا"] },
    { n: "02", t: "تطوير المنتجات", d: "من فكرة المنتج إلى نموذج جاهز للتصنيع، مع موردين ومصنّعين محليين ودوليين.", b: ["تقييم أفكار المنتجات", "التفاوض مع الموردين والمصنّعين", "مراجعة العروض الفنية والتجارية (RFQ) لمنتجات OEM/ODM", "متابعة النماذج حتى الجاهزية للتصنيع"] },
    { n: "03", t: "أورفانتا | أعمال", d: "خدمة شراكة لتأسيس وتشغيل وإدارة مشاريع الأغذية والمشروبات في الرياض.", b: ["تأسيس المشروع", "التشغيل", "الإدارة"], dark: true },
    { n: "04", t: "أورفانتا | عطور", d: "أول خط منتجات أورفانتا، متاح في المتجر.", b: ["خط عطور بعلامة أورفانتا", "يُعرض في متجر أورفانتا"] },
  ],
  en: [
    { n: "01", t: "E-commerce", d: "The Orvanta store: selected products with a clear, simple buying experience.", b: ["An online store on Shopify", "One identity for the site and the store", "Home to every Orvanta product line"] },
    { n: "02", t: "Product development", d: "From a product idea to a prototype ready for manufacturing, with local and international suppliers and manufacturers.", b: ["Evaluating product ideas", "Negotiating with suppliers and manufacturers", "Reviewing technical and commercial offers (RFQ) for OEM/ODM products", "Following prototypes until they are ready for manufacturing"] },
    { n: "03", t: "Orvanta | Business", d: "A partnership service to set up, operate and manage food and beverage projects in Riyadh.", b: ["Project set-up", "Operations", "Management"], dark: true },
    { n: "04", t: "Orvanta | Perfumes", d: "The first Orvanta product line, available in the store.", b: ["A perfume line under the Orvanta brand", "Offered in the Orvanta store"] },
  ],
};

export function content(lang: Lang) {
  const ar = lang === "ar";
  return {
    acts: ACTS[lang],
    nav: ar
      ? { home: "الرئيسية", about: "عن الشركة", activities: "أنشطتنا", store: "المتجر", contact: "تواصل" }
      : { home: "Home", about: "About", activities: "What we do", store: "Store", contact: "Contact" },
    titles: ar
      ? { home: "أورفانتا · من الفكرة إلى السوق", about: "عن الشركة · أورفانتا", activities: "أنشطتنا · أورفانتا", store: "المتجر · أورفانتا", contact: "تواصل · أورفانتا" }
      : { home: "Orvanta · From idea to market", about: "About · Orvanta", activities: "What we do · Orvanta", store: "Store · Orvanta", contact: "Contact · Orvanta" },
    homeLabel: ar ? "أورفانتا، الرئيسية" : "Orvanta, home",
    menu: ar ? "القائمة" : "Menu",
    close: ar ? "إغلاق" : "Close",
    cart: ar ? "السلة التجريبية" : "Demo cart",
    langSwitch: ar ? "EN" : "ع",
    langLabel: ar ? "Switch to English" : "التبديل إلى العربية",
    office: ar ? "دخول المكتب" : "Office sign-in",
    partner: ar ? "ابدأ شراكة" : "Start a partnership",
    hero: {
      l1: ar ? "من الفكرة" : "From idea",
      l2: ar ? "إلى السوق." : "to market.",
      lead: ar
        ? "أورفانتا شركة تجارية سعودية: نطوّر المنتجات مع الموردين والمصنّعين، ونوصلها إلى السوق عبر متجرنا، ونبني شراكات تشغيلية في قطاع الأغذية والمشروبات."
        : "Orvanta is a Saudi trading company: we develop products with suppliers and manufacturers, bring them to market through our store, and build operating partnerships in food and beverage.",
      explore: ar ? "اكتشف أنشطتنا" : "Explore what we do",
      store: ar ? "المتجر" : "Store",
    },
    actsTitle: ar ? "أنشطتنا" : "What we do",
    allActs: ar ? "كل الأنشطة" : "All activities",
    more: ar ? "اعرف المزيد" : "Learn more",
    howTitle: ar ? "كيف نعمل" : "How we work",
    steps: ar
      ? [["01", "الفكرة", "تقييم فكرة المنتج وجدواها."], ["02", "الشريك", "التفاوض مع الموردين والمصنّعين محليًا ودوليًا، ومراجعة العروض الفنية والتجارية."], ["03", "النموذج", "اختيار شريك التصنيع ومتابعة النماذج حتى الجاهزية للتصنيع."], ["04", "السوق", "الإطلاق عبر متجر أورفانتا."]]
      : [["01", "Idea", "Assessing the product idea and its feasibility."], ["02", "Partner", "Negotiating with local and international suppliers and manufacturers, and reviewing technical and commercial offers."], ["03", "Prototype", "Choosing the manufacturing partner and following prototypes until they are ready for manufacturing."], ["04", "Market", "Launch through the Orvanta store."]],
    biz: {
      title: ar ? "أورفانتا | أعمال" : "Orvanta | Business",
      lead: ACTS[lang][2].d,
      pills: ar ? ["تأسيس", "تشغيل", "إدارة"] : ["Set-up", "Operations", "Management"],
    },
    storeTeaser: ar ? "من المتجر" : "From the store",
    allProducts: ar ? "كل المنتجات" : "All products",
    cta: {
      title: ar ? "لديك فكرة منتج أو مشروع؟" : "Have a product idea or a project?",
      lead: ar ? "نسمعك، ونرد بخطوة واضحة." : "We listen, and reply with a clear next step.",
      button: ar ? "تواصل معنا" : "Contact us",
    },
    about: {
      l1: ar ? "شركة تجارية تبني" : "A trading company building",
      l2a: ar ? "الجسر بين " : "the bridge between ",
      l2b: ar ? "الفكرة والسوق." : "idea and market.",
      lead: ar
        ? "أورفانتا مشروع تجاري سعودي من الرياض، يعمل تحت مؤسسة أحمد ناصر فهد الأحمد للتجارة. نجمع التجارة الإلكترونية وتطوير المنتجات وخدمات الشراكة في كيان واحد، بقرار واضح وتنفيذ منضبط."
        : "Orvanta is a Saudi trading venture from Riyadh, operating under مؤسسة أحمد ناصر فهد الأحمد للتجارة. We bring e-commerce, product development and partnership services together in one entity, with clear decisions and disciplined execution.",
      valuesTitle: ar ? "ما نؤمن به" : "What we believe in",
      values: ar
        ? [["01", "الوضوح", "قرار واضح، سعر واضح، ومعلومة كاملة للعميل والشريك."], ["02", "الانضباط", "كل منتج يمر بتقييم ونموذج قبل أن يصل إلى السوق."], ["03", "الشراكة", "نعمل مع موردين ومصنّعين وشركاء تشغيل بعلاقة طويلة المدى."]]
        : [["01", "Clarity", "A clear decision, a clear price, and complete information for the customer and the partner."], ["02", "Discipline", "Every product goes through evaluation and a prototype before it reaches the market."], ["03", "Partnership", "We work with suppliers, manufacturers and operating partners for the long term."]],
      govTitle: ar ? "الإدارة" : "Governance",
      gov: ar
        ? [["المالك ورئيس مجلس الإدارة · الإشراف والاعتماد النهائي", "[معاينة: الاسم بانتظار الموافقة]"], ["الرئيس التنفيذي · الإدارة اليومية", "[معاينة: الاسم بانتظار الموافقة]"]]
        : [["Owner and Chairman · oversight and final approval", "[Preview: name pending approval]"], ["Chief Executive · day-to-day management", "[Preview: name pending approval]"]],
    },
    activities: {
      l1: ar ? "أربعة أنشطة،" : "Four activities,",
      l2: ar ? "هوية واحدة." : "one identity.",
      ask: ar ? "تواصل بخصوص هذا النشاط" : "Ask about this activity",
    },
    store: {
      title: ar ? "متجر أورفانتا" : "Orvanta Store",
      lead: ar ? "كل منتجات أورفانتا في مكان واحد، بالهوية نفسها وتجربة شراء بسيطة." : "All Orvanta products in one place, with the same identity and a simple buying experience.",
      cats: ar ? ["الكل", "عطور", "خط منتجات قادم"] : ["All", "Perfumes", "Upcoming line"],
      label: ar ? "عيّنات للعرض · سلة تجريبية" : "SAMPLES · DEMO CART",
      sample: ar ? "عيّنة" : "Sample",
      product: (i: number) => (ar ? "عيّنة منتج " : "Sample product ") + String(i + 1).padStart(2, "0"),
      price: ar ? "سعر تجريبي" : "Sample price",
      add: ar ? "أضف للسلة" : "Add to cart",
      added: ar ? "أُضيف ✓" : "Added ✓",
      note: ar
        ? "منتجات وأسعار تجريبية للعرض فقط: لا يوجد شراء أو دفع هنا، والسلة لا تحفظ شيئًا. المنتجات الحقيقية تُربط من متجر أورفانتا على Shopify لاحقًا."
        : "Sample products and prices for display only: there is no purchase or payment here, and the cart saves nothing. Real products will be linked from the Orvanta Shopify store later.",
    },
    contact: {
      title: ar ? "لنبدأ بخطوة واضحة." : "Let's start with a clear step.",
      tabs: ar ? { partner: "شراكة أعمال", product: "تطوير منتج", store: "استفسار متجر" } : { partner: "Business partnership", product: "Product development", store: "Store enquiry" },
      extra: ar
        ? { partner: ["الجهة / المشروع", "اسم الشركة أو المشروع"], product: ["فكرة المنتج", "صف المنتج باختصار"], store: ["رقم الطلب (اختياري)", "مثال: 1024"] }
        : { partner: ["Company / project", "Company or project name"], product: ["Product idea", "Describe the product briefly"], store: ["Order number (optional)", "e.g. 1024"] },
      name: ar ? ["الاسم", "اسمك الكامل"] : ["Name", "Your full name"],
      phone: ar ? ["رقم الجوال", "05xxxxxxxx"] : ["Mobile number", "05xxxxxxxx"],
      message: ar ? ["رسالتك", "اكتب باختصار ما تحتاجه"] : ["Your message", "Briefly describe what you need"],
      send: ar ? "إرسال عبر البريد" : "Send by email",
      sendNote: ar ? "يفتح تطبيق البريد لديك برسالة جاهزة إلى " : "Your email app opens with a ready message to ",
      location: ar ? ["الموقع", "الرياض، المملكة العربية السعودية"] : ["Location", "Riyadh, Saudi Arabia"],
      email: ar ? "البريد الإلكتروني" : "Email",
      whatsapp: ar ? ["واتساب", "سيُضاف لاحقًا"] : ["WhatsApp", "Coming soon"],
      subject: ar ? "رسالة من موقع أورفانتا" : "Message from the Orvanta website",
    },
    footer: {
      tagline: ar ? "من الفكرة إلى السوق." : "From idea to market.",
      taglineAlt: ar ? "From idea to market." : "من الفكرة إلى السوق.",
      company: ar ? "الشركة" : "Company",
      acts: ar ? "أنشطتنا" : "What we do",
      contact: ar ? "تواصل" : "Contact",
      whatsapp: ar ? "واتساب: سيُضاف لاحقًا" : "WhatsApp: coming soon",
      legal: ar ? "أورفانتا · مؤسسة أحمد ناصر فهد الأحمد للتجارة" : "Orvanta · مؤسسة أحمد ناصر فهد الأحمد للتجارة",
    },
  };
}
