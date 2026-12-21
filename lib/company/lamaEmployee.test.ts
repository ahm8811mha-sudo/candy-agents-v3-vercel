import { beforeEach, describe, expect, it } from "vitest";
import { bridgeRoster, agentInbox, isBridgeAgent } from "./agentBridge";
import { _clearChairmanCommands, issueChairmanCommand, routeChairmanCommand } from "./chairmanCommands";
import { EMPLOYEE_AGENT_IDS, agentMayApproveSpend, employeeActorBlocked, isEmployeeAgent } from "./spendChain";
import { EMPLOYEE_POLICY_DEPARTMENT, POLICY_DEPARTMENTS } from "./policyDepartments";
import { employeeIds, isEmployee } from "./meetings";
import { SEATS } from "@/components/hq/FloorPlan";
import { OFFICE_ROOMS } from "@/components/LiveOfficeFloor";
import { sectorLeadOf } from "./agents";

describe("Lama, design and visual identity director", () => {
  beforeEach(() => _clearChairmanCommands());

  it("is on the bridge roster with her Arabic name, role and department, and no spend approval", () => {
    const lama = bridgeRoster().find((a) => a.id === "lama");
    expect(lama).toMatchObject({ id: "lama", name: "لمى", title: "مديرة التصميم والهوية البصرية", department: "التصميم والإبداع", reportsTo: "sultan", authorityLimitSAR: 0, spendApproval: "none" });
    expect(isBridgeAgent("lama")).toBe(true);
    expect(bridgeRoster("lama")).toHaveLength(1);
  });

  it("opens her own bridge inbox", async () => {
    const inbox = await agentInbox("lama");
    expect(inbox).toBeTruthy();
  });

  it("receives a Chairman order addressed to her by name or id", async () => {
    expect(routeChairmanCommand("لمى: جهزي الهوية البصرية للعرض").ownerAgentId).toBe("lama");
    expect(routeChairmanCommand("يا لمى راجعي الشعار").ownerAgentId).toBe("lama");
    expect(routeChairmanCommand("@lama صممي قالب العرض").ownerAgentId).toBe("lama");
    const command = await issueChairmanCommand("جهزي مسودة داخلية", { assignee: "lama" });
    expect(command.ownerAgentId).toBe("lama");
  });

  it("is an employee in the spend chain with zero authority and cannot decide spend", () => {
    expect(isEmployeeAgent("lama")).toBe(true);
    expect(EMPLOYEE_AGENT_IDS).toHaveLength(13);
    expect(agentMayApproveSpend("lama", 1)).toBe(false);
    expect(employeeActorBlocked("lama")).toBe(true);
    expect(sectorLeadOf("lama")).toBe("sultan");
  });

  it("has her own policy slot and is a meeting employee", () => {
    expect(EMPLOYEE_POLICY_DEPARTMENT.lama).toBe("design");
    expect(POLICY_DEPARTMENTS.design).toBe("التصميم والإبداع");
    expect(isEmployee("lama")).toBe(true);
    expect(employeeIds()).toContain("lama");
  });

  it("has a seat on the office floor plan and in the executive room", () => {
    expect(SEATS.map(([id]) => id)).toContain("lama");
    expect(OFFICE_ROOMS.find((room) => room.key === "executive")?.seats).toContain("lama");
  });
});
