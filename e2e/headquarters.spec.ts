import { expect, test } from "@playwright/test";
test.use({serviceWorkers:"block"});

test("owner gate protects the workplace while setup assets are public", async ({page,request}) => {
  await page.goto("/iphone.html");
  await expect(page.getByRole("heading",{name:"أورفانتا على آيفون"})).toBeVisible();
  const manifest=await (await request.get("/manifest.webmanifest")).json();
  expect(manifest).toMatchObject({start_url:"/office",display:"standalone"});
  for(const file of ["/office-180.png",...manifest.icons.map((i:{src:string})=>i.src)]) {
    expect((await request.get(file)).headers()["content-type"]).toContain("image/png");
  }
  const worker=await request.get("/sw.js");
  expect(worker.headers()["content-type"]).toContain("javascript");
  expect((await request.get("/api/company/office")).status()).toBe(401);
  await page.getByRole("link",{name:"فتح المكتب الآن"}).click();
  await expect(page).toHaveURL(/\/login\?next=%2Foffice/);
});

test.describe("company headquarters",()=>{
  test.beforeEach(async ({page})=>{
    const res=await page.context().request.post("/api/owner-access",{data:{code:process.env.ORVANTA_OWNER_ACCESS_KEY || ""}});
    expect(res.status()).toBe(200);
  });

  test("each name has a visible role on the floor, in the team and in the employee file",async({page})=>{
    const snapshot=await (await page.context().request.get("/api/company/office")).json();
    snapshot.employees.find((e:{id:string})=>e.id==="majed").current={title:"متابعة الترخيص"};
    await page.route("**/api/company/office",r=>r.fulfill({json:{...snapshot,tasksAvailable:true}}));
    await page.addInitScript(()=>localStorage.setItem("orvanta-theme","dark"));
    await page.goto("/office?view=plan");
    const floor=page.getByRole("group",{name:"مخطط مكاتب الموظفين"});
    const seats=floor.getByRole("button");
    await expect(seats).toHaveCount(snapshot.employees.length);
    const titles=seats.locator("small");
    await expect(titles).toHaveCount(snapshot.employees.length);
    for(const person of snapshot.employees) {
      const seat=floor.getByRole("button",{name:person.title});
      await expect(seat.locator("small")).toBeVisible();
      await expect(seat.locator("small")).toHaveText(/\S/);
    }
    const checkLabels=async()=>{
      expect(await titles.evaluateAll(nodes=>{
        const boxes=nodes.map(n=>n.parentElement!.getBoundingClientRect());
        return nodes.every((n,i)=>n.scrollWidth<=n.clientWidth+1 && boxes.every((b,j)=>
          j===i || b.right<=boxes[i].left || b.left>=boxes[i].right || b.bottom<=boxes[i].top || b.top>=boxes[i].bottom));
      })).toBe(true);
    };
    await page.evaluate(()=>document.fonts.ready.then(()=>true));
    await checkLabels();
    // The fixed white nameplates must remain readable under global dark mode styles.
    const ink=await seats.first().evaluate(el=>[...el.querySelectorAll("strong,small")].map(n=>getComputedStyle(n).color));
    expect(ink).toEqual(["rgb(20, 46, 66)","rgb(40, 88, 101)"]);
    await page.getByRole("button",{name:"تكبير المخطط"}).click();
    await checkLabels();
    await page.getByRole("button",{name:"تصغير المخطط"}).click();
    await seats.filter({hasText:"ماجد"}).locator("small").click();
    await expect(page.locator(".ov-panel")).toContainText("قائد قطاع الامتثال والعلاقات الحكومية");
    await expect(page.getByRole("list",{name:"المسؤوليات"})).toContainText("التراخيص والأنظمة");
    await page.getByRole("navigation",{name:"عرض المكتب"}).getByRole("button",{name:"الفريق"}).click();
    const row=page.getByRole("region",{name:"حالة الموظفين"}).getByRole("button",{name:/ماجد/});
    await expect(row).toContainText("قائد قطاع الامتثال والعلاقات الحكومية");
    await expect(row).toContainText("متابعة الترخيص");
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1)).toBe(true);
  });

  test("move from the plan through work and team to an unsent order",async({page})=>{
    let writes=0;
    await page.route("**/api/commands",route=>{
      if(route.request().method()==="POST"){writes++;return route.abort();}
      return route.continue();
    });
    await page.goto("/office?view=plan");
    const tabs=page.getByRole("navigation",{name:"عرض المكتب"});
    await expect(page.getByRole("link",{name:"قاعة الاجتماعات"})).toHaveAttribute("href","/meetings");
    await page.getByRole("button",{name:"تكبير المخطط"}).click();
    await page.getByRole("button",{name:"تصغير المخطط"}).click();
    await page.getByRole("link",{name:/تنبيهات/}).filter({has:page.locator("b")}).click();
    await expect(page.getByRole("region",{name:/متعطل أو متأخر: القائمة/})).toBeVisible();
    await tabs.getByRole("button",{name:"لوحة الرئيس"}).click();
    await expect(page.getByRole("heading",{name:"لوحة العمليات"})).toBeVisible();
    await expect(page).toHaveURL(/view=board/);
    await tabs.getByRole("button",{name:"الفريق"}).click();
    const roster=page.getByRole("region",{name:"حالة الموظفين"});
    await roster.getByRole("searchbox").fill("سُلطان");
    await expect(roster.getByRole("button")).toHaveCount(1);
    await roster.getByRole("button",{name:/سلطان/}).click();
    await expect(page.locator(".ov-panel")).toContainText("سلطان");
    await expect(page).toHaveURL(/desk=sultan/);
    await page.getByRole("link",{name:"إصدار أمر إلى سلطان"}).click();
    await expect(page.locator('select[name="assignee"]')).toHaveValue("sultan");
    expect(writes).toBe(0);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1)).toBe(true);
  });

  test("state changes, failures and session expiry never fabricate attendance",async({page})=>{
    let status=200;
    const snapshot=await (await page.context().request.get("/api/company/office")).json();
    const ceo=snapshot.employees.find((e:{id:string})=>e.id==="sultan");
    ceo.status="working";
    await page.route("**/api/company/office",route=>route.fulfill({status,json:status===200?{...snapshot,tasksAvailable:true}:{ok:false}}));
    await page.goto("/office?view=plan&desk=sultan");
    const refresh=page.getByRole("button",{name:"تحديث سجل المكتب"});
    await expect(page.locator(".ov-panel")).toContainText("سلطان");
    await expect(page.getByRole("button",{name:/سلطان، قيد العمل/})).toBeAttached();
    ceo.status="blocked";
    await refresh.click();
    await expect(page.getByRole("button",{name:/سلطان، متعطل/})).toBeAttached();
    status=503;
    await refresh.click();
    await expect(page.locator("main").getByRole("alert")).toContainText("تعذّر تحديث");
    await expect(page.locator(".ov-panel")).toContainText("سلطان");
    status=401;
    await page.getByRole("button",{name:"إعادة المحاولة"}).click();
    await expect(page.locator(".ov-panel")).toHaveCount(0);
    await expect(page.locator("main").getByRole("alert").getByRole("link")).toContainText("تسجيل الدخول");
  });
});
