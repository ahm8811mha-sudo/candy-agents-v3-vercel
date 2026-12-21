/** The departments that each own one company policy. The slug is the key; the name is what the site shows. */
export const POLICY_DEPARTMENTS: Record<string, string> = {
  executive: "الإدارة التنفيذية",
  finance: "المالية",
  accounting: "المحاسبة",
  marketing: "التسويق",
  operations: "العمليات",
  sales: "المبيعات",
  procurement: "المشتريات",
  "government-relations": "العلاقات الحكومية",
  governance: "الحوكمة",
  opportunities: "الفرص والاستخبارات",
  diwan: "الديوان التنفيذي",
  it: "التقنية والأمن",
  design: "التصميم والإبداع",
  general: "السياسة العامة للشركة",
};
/** Company-wide slots belong to no single department; they are written by the executive office. */
export const COMPANY_WIDE_POLICIES = ["general"];
export const isPolicyDepartment = (slug: string) => Object.prototype.hasOwnProperty.call(POLICY_DEPARTMENTS, slug);
export const policyIdFor = (tenant: string, department: string) => `pol-${tenant}-${department}`;

/** The policy department each employee belongs to, so every employee has a slot. */
export const EMPLOYEE_POLICY_DEPARTMENT: Record<string, string> = {
  sultan: "executive",
  abdulrahman: "finance",
  ameen: "accounting",
  noura: "marketing",
  fahad: "operations",
  sara: "sales",
  khalid: "procurement",
  majed: "government-relations",
  hares: "governance",
  rased: "opportunities",
  diwan: "diwan",
  it: "it",
  lama: "design",
};
