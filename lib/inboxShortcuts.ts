/**
 * Keyboard triage on the decision desk. A key press never decides by itself:
 *  - "a" (approve) is disabled for any item with an amount or budget above zero, so money is only
 *    approved with the on-screen button;
 *  - for an item without money, "a" and "r" only open a confirmation that names the item (and shows
 *    its amount); the decision is made by the explicit confirm button, never by a key.
 */
export type ShortcutItem = { id: string; title: string; amount?: number; metadata?: Record<string, unknown> | null };

const MONEY_KEYS = ["amount", "amountSAR", "amount_sar", "budget", "budgetSAR", "budget_sar", "approvedBudget", "approved_budget", "estimatedCost"];

/** The largest money figure the item carries (0 when none). */
export function itemMoney(item: ShortcutItem): number {
  const values: unknown[] = [item.amount];
  const meta = item.metadata || {};
  for (const key of MONEY_KEYS) values.push(meta[key]);
  const nested = meta.spendChain;
  if (nested && typeof nested === "object") values.push((nested as Record<string, unknown>).amountSAR);
  return Math.max(0, ...values.map((value) => Number(value)).filter((value) => Number.isFinite(value)));
}

export type ShortcutOutcome =
  | { kind: "none" }
  | { kind: "blocked"; reason: string }
  | { kind: "confirm"; action: "APPROVED" | "REJECTED" };

export function shortcutOutcome(key: string, item: ShortcutItem | null | undefined): ShortcutOutcome {
  if (!item) return { kind: "none" };
  const k = key.toLowerCase();
  if (k === "a") {
    if (itemMoney(item) > 0) return { kind: "blocked", reason: "الاعتماد بالاختصار معطّل للبنود التي فيها مبلغ؛ استخدم زر «اعتماد» على الشاشة." };
    return { kind: "confirm", action: "APPROVED" };
  }
  if (k === "r") return { kind: "confirm", action: "REJECTED" };
  return { kind: "none" };
}
