import type { Employee, Floor } from "../LiveOfficeFloor";

export const statusText = {
  working:"قيد العمل", waiting:"بانتظار قرار", blocked:"متعطل أو معاد",idle:"لا نشاط جارٍ"
};
export const statuses = ["blocked","waiting","working","idle"] as const;
export const modes = {plan:"المخطط",board:"لوحة الرئيس",team:"الفريق"};
export type Mode = keyof typeof modes;
export const viewFor = (raw?:string):Mode => raw==="board" || raw==="team" ? raw : "plan";

export const displayName = (p:Employee)=>p.id==="owner"?"مكتبك":p.id==="it"?"التقنية":p.name;
export function officeTime(value?:string|null, includeDate=false){
  if(!value || !Number.isFinite(Date.parse(value))) return "غير مسجّل";
  return new Intl.DateTimeFormat("ar-SA-u-ca-gregory-nu-latn",{
    timeZone:"Asia/Riyadh", hour:"2-digit",minute:"2-digit",hourCycle:"h23",
    ...(includeDate ? {month:"short",day:"numeric"} as const : {})
  }).format(new Date(value));
}
export function employeeHref(p:Employee) {
  return p.id==="owner"?"/decisions":"/commands?assignee="+encodeURIComponent(p.id);
}
export function matchEmployee(p:Employee,term:string){
  const norm=(s:string)=>s.normalize("NFD").replace(/[\u064b-\u065f]/g,"").toLowerCase().trim();
  return norm([p.name,displayName(p),p.department,p.title,p.id].join(" ")).includes(norm(term));
}
export function latestActivity(floor:Floor) {
  const seen=new Set<string>();
  return floor.employees.flatMap(p => (p.timeline||[]).map(e=>({...e,person:p})))
    .filter(e=>{if (!e.id || !Number.isFinite(Date.parse(e.at)) || seen.has(e.id)) return false; seen.add(e.id);return true;})
    .sort((a,b)=> Date.parse(b.at)-Date.parse(a.at)).slice(0,8);
}
