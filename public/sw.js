// Never persist HTML, user data, or API responses in CacheStorage.
self.addEventListener("install", event => event.waitUntil(self.skipWaiting()));
self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    await caches.delete("orvanta-v1");
    await self.clients.claim();
  })());
});
self.addEventListener("fetch", event => {
  const req = event.request;
  if (req.method !== "GET" || req.mode !== "navigate") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return;
  event.respondWith(fetch(req).catch(() => new Response(
    '<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<title>Orvanta</title><body style="background:#0c2136;color:#eefafc;font:18px/1.8 system-ui;padding:15vh 9vw">' +
    '<h1>انقطع الاتصال</h1><p>يحتاج عرض بيانات الشركة إلى الإنترنت. أعد الاتصال ثم افتح المكتب من جديد.</p>' +
    '<a style="color:#67e3cc" href="/office">فتح المكتب</a></body></html>',
    { status: 503, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } }
  )));
});
