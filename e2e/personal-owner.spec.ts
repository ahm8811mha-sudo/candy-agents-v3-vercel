import { expect, test } from "@playwright/test";

const ownerCode = process.env.ORVANTA_OWNER_ACCESS_KEY || "";

// External font CSS is render-blocking; when the sandbox/CI proxy stalls the
// request instead of resetting it, first paint hangs and visibility asserts
// time out. Abort those requests so browser tests are deterministic.
test.beforeEach(async ({ page }) => {
  await page.route(/fonts\.(googleapis|gstatic)\.com/, (route) => route.abort());
});

test("only the top-level health endpoint is public", async ({ request }) => {
  const publicHealth = await request.get("/api/health");
  expect(publicHealth.status()).toBe(200);

  const detailedDatabaseHealth = await request.get("/api/health/supabase");
  expect(detailedDatabaseHealth.status()).toBe(401);
  await expect(detailedDatabaseHealth.json()).resolves.toMatchObject({ code: "OWNER_ACCESS_REQUIRED" });
});

test("anonymous visitors see the public home, and the trusted owner device unlocks", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole("heading", { name: "من الفكرة إلى السوق.", exact: true, level: 1 })).toBeVisible();
  await expect(page.getByText("مهلة المراجعة الداخلية", {exact:true})).toBeVisible();
  await expect(page.getByText("48h", {exact:true})).toBeVisible();
  await expect(page.getByRole("link", { name: "الخصوصية" })).toBeVisible();
  await expect(page.locator(".orvanta-workbench-shell")).toHaveCount(0);

  await page.goto("/status");
  await expect(page).toHaveURL(/\/login/);
  await expect(page.getByRole("heading", { name: /فتح Orvanta على هذا الجهاز/ })).toBeVisible();

  await page.getByLabel("رمز وصول المالك").fill(ownerCode);
  await page.getByRole("button", { name: "فتح النسخة الخاصة" }).click();

  // The login returns the owner to the page they asked for (?next=/status).
  await expect(page).toHaveURL(/\/status$/);
  await expect(page.getByRole("heading", { name: "النظام" })).toBeVisible();

  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "مكتبي", exact: true, level: 1 })
  ).toBeVisible();

  await page.goto("/status");
  await expect(page.getByText("مركز الاعتمادية والتشغيل")).toBeVisible();
});

test("locking the device restores the access gate", async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("رمز وصول المالك").fill(ownerCode);
  await page.getByRole("button", { name: "فتح النسخة الخاصة" }).click();
  await expect(page).toHaveURL(/\/$/);

  await page.getByTitle("قفل النسخة الخاصة على هذا الجهاز").click();
  await expect(page).toHaveURL(/\/login/);
  await page.goto("/status");
  await expect(page).toHaveURL(/\/login/);
});
