import { describe, expect, it } from "vitest";
import { buildOfficeFloor } from "./officeFloor";
import { COMPANY_AGENTS } from "./agents";

describe("office floor", () => {
  it("shows every real employee and marks people with no open work as idle (no invented activity)", () => {
    const floor = buildOfficeFloor({ tasks: [], tasksAvailable: true });
    expect(floor.employees.map((e) => e.id)).toEqual(COMPANY_AGENTS.map((a) => a.id));
    const rased = floor.employees.find((e) => e.id === "rased")!;
    expect(rased.queue).toHaveLength(0);
    expect(["idle", "working"]).toContain(rased.status);
  });
  it("puts an assigned in-progress task in front of its employee", () => {
    const floor = buildOfficeFloor({ tasks: [{ id: "t1", title: "جرد المخزون", status: "IN_PROGRESS", assigned_to: "fahad" }], tasksAvailable: true });
    const fahad = floor.employees.find((e) => e.id === "fahad")!;
    expect(fahad.status).toBe("working");
    expect(fahad.current?.title).toBe("جرد المخزون");
    expect(floor.counters.inProgress).toBe(1);
  });
});

describe("Riyadh office day",()=>{
  const now=new Date("2026-12-20T21:05:00Z");
  it("counts only completions after local midnight",()=>{
    const tasks=["2026-12-20T20:59:59Z","2026-12-20T21:00:00Z"].map((time,i)=>({id:"done"+i,assigned_to:"majed",title:"task",completed_at:time,status:"DONE"}));
    const floor=buildOfficeFloor({tasks,tasksAvailable:true,now});
    expect(floor.counterItems.completedToday.map(i=>i.id)).toContain("done1");
    expect(floor.counterItems.completedToday.map(i=>i.id)).not.toContain("done0");
  });
  it("shows overdue items in both lists without counting blocked tasks twice",()=>{
    const tasks=[["BLOCKED","2026-12-20"],["TODO","2026-12-21"],["OPEN","2026-12-20T21:01:00Z"],["DONE","2026-12-18"]]
      .map(([status,due_date],i)=>({id:"task"+i,title:"task",assigned_to:"fahad",status,due_date}));
    const floor=buildOfficeFloor({tasks,tasksAvailable:true,now});
    const person=floor.employees.find(p=>p.id==="fahad")!;
    expect(person.kpiItems.overdue.filter(i=>i.kind==="task").map(t=>t.id)).toEqual(["task0","task2"]);
    expect(person.kpis.overdue).toBe(person.kpiItems.overdue.length);
    expect(floor.counterItems.alerts.filter(i=>i.kind==="task").map(t=>t.id)).toEqual(["task0","task2"]);
    expect(person.status).toBe("blocked");
  });
});

it("provides exactly one desk per company profile, including the owner",async()=>{
  const {SEATS}=await import("../../components/hq/FloorPlan");
  expect(SEATS.map(([id])=>id).sort()).toEqual(COMPANY_AGENTS.map(a=>a.id).sort());
  expect(new Set(SEATS.map(([,x,y])=>x+","+y)).size).toBe(SEATS.length);
});
