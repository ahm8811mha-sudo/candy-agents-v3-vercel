import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import OfficeDashboard from "./OfficeDashboard";
import ProjectsBoard from "./ProjectsBoard";

function json(value: unknown) {
  return new Response(JSON.stringify(value), { status: 200, headers: { "Content-Type": "application/json" } });
}

const summary = { totalTasks: 2, internalDone: 0, realWorldConfirmed: 0, honestProgress: 0, planReady: 0, waitingFunding: 0 };

function boardProject(id: string, name: string, status: string, projectNumber: number) {
  return { id, name, status, projectNumber, createdAt: "2026-12-06T00:00:00.000Z", budgetSAR: null, summary, overdueCount: 0, cancelNote: status === "CANCELLED" ? "ملغى بأمر المالك" : null, attachments: [], tasks: [] };
}

function officeProject(id: string, name: string, status: string, number: number) {
  const archived = status === "CANCELLED";
  return { id, number, name, status, statusLabel: archived ? "ملغى" : "نشط", active: !archived, progress: 0, tone: "ok", counts: { total: 0, open: 0, overdue: 0, stuck: 0, done: 0, cancelled: 0 }, archived, archiveNote: archived ? "ملغى بأمر المالك" : null, href: "/projects?project=" + id, steps: [], spend: [] };
}

function officePayload(projects: unknown[]) {
  return { ok: true, asOf: "2026-12-21T00:00:00.000Z", kpis: [], values: {}, history: { baselineDate: null }, needsAction: [], stuck: [], projects };
}

function stubFetch(routes: Record<string, unknown>) {
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    for (const [key, value] of Object.entries(routes)) if (url.startsWith(key)) return json(value);
    return json({ ok: true });
  }));
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

describe("/office «المشاريع وخطواتها»", () => {
  it("hides cancelled projects from the main list and shows them only through the archive icon", async () => {
    stubFetch({ "/api/company/office/dashboard": officePayload([
      officeProject("p26", "براند العبايات — سَمْت | SAMT", "ACTIVE", 26),
      officeProject("p25", "مشروع ملغى أول", "CANCELLED", 25),
      officeProject("p7", "مشروع ملغى ثان", "CANCELLED", 7),
    ]) });
    render(<OfficeDashboard />);
    const list = await screen.findByTestId("office-current-projects");
    expect(within(list).getByText(/سَمْت/)).toBeTruthy();
    expect(within(list).queryByText(/مشروع ملغى أول/)).toBeNull();
    expect(screen.queryByTestId("office-canceled-projects")).toBeNull();

    const toggle = screen.getByTestId("office-canceled-toggle");
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(toggle.getAttribute("aria-label")).toContain("المشاريع الملغية");
    fireEvent.click(toggle);

    const archive = await screen.findByTestId("office-canceled-projects");
    expect(within(archive).getByText(/مشروع ملغى أول/)).toBeTruthy();
    expect(within(archive).getByText(/مشروع ملغى ثان/)).toBeTruthy();
    expect(within(archive).queryByText(/سَمْت/)).toBeNull();
    expect(toggle.getAttribute("aria-expanded")).toBe("true");

    fireEvent.click(toggle);
    await waitFor(() => expect(screen.queryByTestId("office-canceled-projects")).toBeNull());
  });

  it("shows the Arabic empty state and no icon when there is nothing cancelled and nothing active", async () => {
    stubFetch({ "/api/company/office/dashboard": officePayload([]) });
    render(<OfficeDashboard />);
    expect(await screen.findByText("لا توجد مشاريع نشطة حالياً")).toBeTruthy();
    expect(screen.queryByTestId("office-canceled-toggle")).toBeNull();
  });

  it("shows the empty state when every project is cancelled, with the icon available", async () => {
    stubFetch({ "/api/company/office/dashboard": officePayload([officeProject("p7", "مشروع ملغى ثان", "CANCELLED", 7)]) });
    render(<OfficeDashboard />);
    expect(await screen.findByText("لا توجد مشاريع نشطة حالياً")).toBeTruthy();
    expect(screen.getByTestId("office-canceled-toggle")).toBeTruthy();
  });
});

describe("/projects board", () => {
  it("lists only non-cancelled projects by default and opens the cancelled archive from its icon", async () => {
    stubFetch({
      "/api/projects": { ok: true, projects: [
        boardProject("p26", "براند العبايات — سَمْت | SAMT", "ACTIVE", 26),
        boardProject("p25", "مشروع ملغى أول", "CANCELLED", 25),
      ] },
      "/api/company/decisions-file": { ok: true, decisions: [] },
    });
    render(<ProjectsBoard />);
    const list = await screen.findByTestId("projects-current-list");
    expect(within(list).getByText(/سَمْت/)).toBeTruthy();
    expect(within(list).queryByText(/مشروع ملغى أول/)).toBeNull();

    fireEvent.click(screen.getByTestId("projects-canceled-toggle"));
    const archive = await screen.findByTestId("projects-canceled-list");
    expect(within(archive).getByText(/مشروع ملغى أول/)).toBeTruthy();
    expect(within(archive).queryByText(/سَمْت/)).toBeNull();
    expect(screen.getByTestId("projects-canceled-note")).toBeTruthy();
  });

  it("opens the cancelled archive when a deep link points at a cancelled project", async () => {
    window.history.replaceState(null, "", "/projects?project=p25");
    stubFetch({
      "/api/projects": { ok: true, projects: [
        boardProject("p26", "براند العبايات — سَمْت | SAMT", "ACTIVE", 26),
        boardProject("p25", "مشروع ملغى أول", "CANCELLED", 25),
      ] },
      "/api/company/decisions-file": { ok: true, decisions: [] },
    });
    render(<ProjectsBoard />);
    const archive = await screen.findByTestId("projects-canceled-list");
    expect(within(archive).getByText(/مشروع ملغى أول/)).toBeTruthy();
  });

  it("shows «لا توجد مشاريع نشطة حالياً» when every project is cancelled", async () => {
    stubFetch({
      "/api/projects": { ok: true, projects: [boardProject("p25", "مشروع ملغى أول", "CANCELLED", 25)] },
      "/api/company/decisions-file": { ok: true, decisions: [] },
    });
    render(<ProjectsBoard />);
    expect(await screen.findByTestId("projects-no-active")).toBeTruthy();
    expect(screen.getByText("لا توجد مشاريع نشطة حالياً")).toBeTruthy();
    expect(screen.queryByText(/مشروع ملغى أول/)).toBeNull();
    expect(screen.getByTestId("projects-canceled-toggle")).toBeTruthy();
  });
});
