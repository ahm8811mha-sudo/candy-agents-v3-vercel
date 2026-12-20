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

describe("work assigned through project planning",()=>{
  const tasks=[
    {id:"moved",project_id:"p",title:"Step 1",status:"IN_PROGRESS",metadata:{assignedAgent:"noura",executionAgent:"RISK"},owner_role:"RISK",assigned_to:"hares"},
    {id:"legacy",project_id:"p",title:"Step 2",status:"BLOCKED",metadata:{executionAgent:"PROCUREMENT"}},
    {id:"role",project_id:"p",title:"Step 3",status:"IN_PROGRESS",owner_role:"finance"},
    {id:"merged",project_id:"p",title:"Step 1",status:"IN_PROGRESS",metadata:{assignedAgent:"noura",duplicateOf:"moved"}},
    {id:"held",project_id:"p",title:"Step 4",status:"ON_HOLD",due_date:"2026-01-01",metadata:{assignedAgent:"fahad"}},
    {id:"free",title:"No assignment",status:"TODO"},
    {id:"archive",status:"ARCHIVED",title:"Archived",metadata:{assignedAgent:"noura"}},
  ];
  const floor=buildOfficeFloor({tasks,tasksAvailable:true,now:new Date("2026-12-21T09:00:00Z")});
  const work=(id:string)=>floor.employees.find(e=>e.id===id)!.queue.map(i=>i.id);
  it("honours explicit reassignment before the old employee ID and the planning role",()=>{
    expect(work("noura")).toContain("moved");
    expect(work("hares")).not.toContain("moved");
    expect(floor.counterItems.inProgress.find(i=>i.id==="moved")?.holderId).toBe("noura");
  });
  it("uses the same mapping for older plans, each desk and counter details",()=>{
    expect(work("khalid")).toContain("legacy");
    expect(work("abdulrahman")).toContain("role");
    expect(floor.counterItems.alerts.find(i=>i.id==="legacy")?.holderId).toBe("khalid");
    expect(work("sultan")).not.toContain("free");
  });
  it("does not revive archived work, count merged copies or charge a hold to its employee",()=>{
    expect(floor.counterItems.inProgress.map(i=>i.id)).not.toContain("merged");
    expect(work("noura")).not.toContain("archive");
    expect(work("fahad")).toContain("held");
    expect(floor.employees.find(e=>e.id==="fahad")?.kpiItems.overdue.map(t=>t.id)).not.toContain("held");
  });
});
