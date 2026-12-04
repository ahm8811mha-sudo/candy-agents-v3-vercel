import { describe, expect, it } from "vitest";
import { addDays, addWorkingDays, arDate, daysBetween, isWorkingDay, riyadhToday } from "./riyadhTime";

describe("Riyadh calendar dates", () => {
  it("between 00:00 and 03:00 Riyadh, today is already the Riyadh day, not the UTC one", () => {
    // 5/12/2026 01:50 Riyadh = 4/12/2026 22:50 UTC: the bug that wrote 7/12 for "+3 days".
    const now = new Date("2026-12-04T22:50:00Z");
    expect(now.toISOString().slice(0, 10)).toBe("2026-12-04");
    expect(riyadhToday(now)).toBe("2026-12-05");
    expect(addDays(riyadhToday(now), 3)).toBe("2026-12-08");
  });

  it("counts Sunday to Thursday as working days", () => {
    expect(isWorkingDay("2026-12-04")).toBe(false); // Friday
    expect(isWorkingDay("2026-12-05")).toBe(false); // Saturday
    expect(isWorkingDay("2026-12-06")).toBe(true); // Sunday
    // A reply on Thursday 10/12 + 5 working days = Thursday 17/12.
    expect(addWorkingDays("2026-12-10", 5)).toBe("2026-12-17");
    // A reply on Friday 11/12 + 5 working days = Thursday 17/12.
    expect(addWorkingDays("2026-12-11", 5)).toBe("2026-12-17");
    expect(addWorkingDays("2026-12-06", 1)).toBe("2026-12-07");
  });

  it("formats and measures plain dates", () => {
    expect(arDate("2026-12-08")).toBe("8/12/2026");
    expect(arDate(null)).toBe("—");
    expect(daysBetween("2026-12-01", "2026-12-08")).toBe(7);
  });
});
