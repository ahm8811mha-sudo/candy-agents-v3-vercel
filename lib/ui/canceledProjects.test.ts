import { describe, expect, it } from "vitest";
import { isCanceledProject, splitCanceledProjects } from "./canceledProjects";

describe("canceled project separation", () => {
  it("flags CANCELLED (and the CANCELED spelling) and the dashboard archived flag", () => {
    expect(isCanceledProject({ status: "CANCELLED" })).toBe(true);
    expect(isCanceledProject({ status: "cancelled" })).toBe(true);
    expect(isCanceledProject({ status: "CANCELED" })).toBe(true);
    expect(isCanceledProject({ status: "ACTIVE", archived: true })).toBe(true);
  });

  it("keeps active, completed, on-hold and archived-but-not-cancelled projects in the main list", () => {
    for (const status of ["ACTIVE", "COMPLETED", "ON_HOLD", "ARCHIVED", "CLOSED", "REJECTED", ""]) {
      expect(isCanceledProject({ status })).toBe(false);
    }
  });

  it("splits a mixed list and preserves order", () => {
    const list = [
      { id: "26", status: "ACTIVE" },
      { id: "25", status: "CANCELLED" },
      { id: "7", status: "CANCELLED" },
      { id: "24", status: "COMPLETED" },
    ];
    const { current, canceled } = splitCanceledProjects(list);
    expect(current.map((p) => p.id)).toEqual(["26", "24"]);
    expect(canceled.map((p) => p.id)).toEqual(["25", "7"]);
  });
});
