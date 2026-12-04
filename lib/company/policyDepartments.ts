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
  it: "التقنية والأمن",
};
export const isPolicyDepartment = (slug: string) => Object.prototype.hasOwnProperty.call(POLICY_DEPARTMENTS, slug);
export const policyIdFor = (tenant: string, department: string) => `pol-${tenant}-${department}`;
