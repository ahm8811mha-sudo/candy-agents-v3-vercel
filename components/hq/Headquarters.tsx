"use client";

import Link from "next/link";
import {useCallback,useEffect,useRef,useState} from "react";
import {getAgent} from "@/lib/company/agents";
import OfficeDashboard from "../OfficeDashboard";
import {CompanyCounters,Panel,type Employee,type Floor} from "../LiveOfficeFloor";
import FloorPlan from "./FloorPlan";
import {type Mode,modes,viewFor,statusText,statuses,matchEmployee,employeeHref,officeTime,latestActivity,displayName} from "./presentation";
import s from "./Headquarters.module.css";

const refreshEvery=12_000;

function useOffice(){
  const [data,setData]=useState<Floor|null>(null);
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(false);
  const [expired,setExpired]=useState(false);
  const current=useRef<AbortController|null>(null);
  const load=useCallback(async()=>{
    if(current.current) return;
    if(!navigator.onLine){setError("انقطع الاتصال بالإنترنت.");return;}
    const controller=new AbortController();
    current.current=controller;
    const timeout=window.setTimeout(()=>controller.abort(),16000);
    setBusy(true);
    try{
      const res=await fetch("/api/company/office",{cache:"no-store",signal:controller.signal});
      if(current.current!==controller)return;
      if(res.status===401 || res.status===403){
        setExpired(true);setData(null);setError("سجّل الدخول لعرض المكتب.");return;
      }
      if(!res.ok) throw new Error();
      const json=await res.json();
      if(!json.ok || !Array.isArray(json.employees) || !json.counters || !Number.isFinite(Date.parse(json.asOf))) throw new Error();
      if(current.current===controller){ setData(json);setError("");setExpired(false); }
    }catch{
      if(current.current===controller) setError(navigator.onLine?"تعذّر تحديث سجل المكتب.":"انقطع الاتصال بالإنترنت.");
    }finally{
      clearTimeout(timeout);
      if(current.current===controller){current.current=null;setBusy(false);}
    }
  },[]);
  useEffect(()=>{
    const refresh=()=>{if(document.visibilityState==="visible")void load();};
    const disconnect=()=>{current.current?.abort();setError("انقطع الاتصال بالإنترنت.");};
    refresh();
    const timer=window.setInterval(refresh,refreshEvery);
    document.addEventListener("visibilitychange",refresh);
    window.addEventListener("online",refresh);window.addEventListener("offline",disconnect);
    window.addEventListener("pageshow",refresh);
    return ()=>{
      current.current?.abort();current.current=null;clearInterval(timer);
      document.removeEventListener("visibilitychange",refresh);
      window.removeEventListener("online",refresh);window.removeEventListener("offline",disconnect);
      window.removeEventListener("pageshow",refresh);
    };
  },[load]);
  return {data,error,busy,load,expired};
}

function Icon({kind}:{kind:Mode|"reload"|"expand"|"shrink"}) {
  const shapes={
    plan:"M3 3h18v18H3z M3 10h8 M11 3v12 M15 10h6 M14 16h7",
    team:"M3 20v-2a6 6 0 0 1 12 0v2 M13 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0 M17 4a4 4 0 0 1 0 7 M18 14q4 1 3 6",
    board:"M3 21H21 M5 17V9h3v8 M11 17V3h3v14 M17 17v-6h3v6",
    reload:"M21 10A9 9 0 1 0 20 16 M21 4v6h-6",
    expand:"M3 9V3h6 M15 3h6v6 M3 15v6h6 M15 21h6v-6",
    shrink:"M3 9h6V3 M15 3v6h6 M3 15h6v6 M15 21v-6h6"
  };
  return <svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={shapes[kind]}/></svg>;
}

function Details({person,back}:{person:Employee;back:()=>void}){
  const responsibilities=getAgent(person.id)?.responsibilities;
  return <div className={s.details}>
    <div className={s.focusTitle}>
      <span data-status={person.status}><i/>{statusText[person.status]}</span>
      <button type="button" onClick={back}>رجوع</button>
    </div>
    <Panel person={person}>
      {responsibilities && responsibilities.length>0 && <div className={s.duties}>
        <h3>المسؤوليات</h3>
        <ul aria-label="المسؤوليات">{responsibilities.map(duty=><li key={duty}>{duty}</li>)}</ul>
      </div>}
    </Panel>
    <div className={s.detailLinks}>
      <Link className={s.primary} href={employeeHref(person)}>{person.id==="owner"?"ملف قراراتك":"إصدار أمر إلى "+displayName(person)}</Link>
      {person.sector && person.sector!=="board" && <Link href={"/office/"+person.sector}>غرفة القطاع</Link>}
    </div>
    {person.timeline?.length>0 && <details className={s.events}>
      <summary>سجل النشاط</summary>
      {person.timeline.map(e=><div key={e.id}><small>{officeTime(e.at,true)} · {e.kind}</small><div>{e.title}</div></div>)}
    </details>}
  </div>;
}

function Team({staff,show,selected}:{staff:Employee[];show:(id:string)=>void;selected:string}){
  const [term,setTerm]=useState("");
  const [filter,setFilter]=useState("all");
  const rows=staff.filter(p=>matchEmployee(p,term) && (filter==="all" || filter===p.status))
    .sort((a,b)=>(b.kpis?.overdue||0)-(a.kpis?.overdue||0)||b.queue.length-a.queue.length);
  const max=Math.max(1,...staff.map(p=>p.queue.length));
  return <section className={s.roster} aria-label="حالة الموظفين">
    <div className={s.filters}>
      <input type="search" aria-label="بحث عن موظف" placeholder="اسم الموظف أو القسم" value={term} onChange={e=>setTerm(e.target.value)}/>
      <select aria-label="حالة العمل" value={filter} onChange={e=>setFilter(e.target.value)}>
        <option value="all">كل الحالات</option>{statuses.map(k=><option key={k} value={k}>{statusText[k]}</option>)}
      </select>
    </div>
    <div className={s.keyline}><span>الموظف والمهمة الحالية</span><span>مفتوح</span><span>متأخر</span></div>
    {rows.map(person=><button type="button" key={person.id} data-status={person.status} className={s.teamRow} onClick={()=>show(person.id)} aria-pressed={selected===person.id}>
      <span><strong><i/>{displayName(person)}<span className={s.jobTitle}>{person.title}</span></strong>
        {person.current?.title && <small>{person.current.title}</small>}
        <span className={s.meter}><span style={{width:100*person.queue.length/max+"%"}}/></span></span>
      <b>{person.queue.length}</b><b className={person.kpis?.overdue ? s.warn:undefined}>{person.kpis?.overdue??"–"}</b>
    </button>)}
    {!rows.length && <p role="status" className={s.empty}>لا يوجد موظف يطابق البحث.</p>}
  </section>;
}

function Pulse({floor,show}:{floor:Floor;show:(id:string)=>void}){
  const items=latestActivity(floor);
  return <div className={s.pulse}>
    <h2>آخر النشاطات</h2>
    {items.slice(0,5).map(e=><button key={e.id} onClick={()=>show(e.person.id)} type="button">
      <time dateTime={e.at}>{officeTime(e.at,true)}</time>
      <b>{displayName(e.person)}</b> · {e.title}
    </button>)}
    {!items.length && <p>لا توجد نشاطات مسجّلة في آخر قراءة.</p>}
  </div>;
}

export default function Headquarters({initialMode,initialDesk}:{initialMode:Mode;initialDesk:string}) {
  const {data,error,busy,load,expired}=useOffice();
  const [mode,setMode]=useState(initialMode);
  const [selection,setSelection]=useState(initialDesk);
  const [zoom,setZoom]=useState(false);
  const [opened,setOpened]=useState({key:"",revision:0});
  const desk=useRef<HTMLDivElement>(null);
  const floor=useRef<HTMLDivElement>(null);
  const first=useRef(Boolean(initialDesk));
  const focusDesk=useCallback(()=>{
    requestAnimationFrame(()=>{
      if(!desk.current) return;
      desk.current.focus({preventScroll:true});
      const bounds=desk.current.getBoundingClientRect();
      if(bounds.top>window.innerHeight*0.53 || bounds.top<0)desk.current.scrollIntoView({block:"start"});
    });
  },[]);
  useEffect(()=>{
    if(data && first.current){first.current=false;focusDesk();}
  },[data,focusDesk]);
  useEffect(()=>{
    function sync(){
      const url=new URL(location.href);
      setMode(viewFor(url.searchParams.get("view")||undefined));
      setSelection(url.searchParams.get("desk")||"");setZoom(false);
    }
    window.addEventListener("popstate",sync);
    return ()=>window.removeEventListener("popstate",sync);
  },[]);
  function switchTo(next:Mode){
    const url=new URL(location.href);
    url.searchParams.set("view",next);url.searchParams.delete("desk");url.hash="";
    history.pushState(null,"",url);
    setMode(next);setZoom(false);setSelection("");
  }
  function select(id:string){
    const url=new URL(location.href);
    if(id)url.searchParams.set("desk",id);else url.searchParams.delete("desk");
    history.replaceState(null,"",url);
    setSelection(id);
    if(id)focusDesk();else {floor.current?.focus({preventScroll:true});floor.current?.scrollIntoView({block:"start"});}
  }
  const staff=(data?.employees||[]).filter(p=>p.id!=="owner");
  const person=data?.employees.find(p=>p.id===selection);
  const partial=data && (!data.tasksAvailable || data.tasksTruncated);
  const total=staff.length;
  return <main dir="rtl" className={s.hq} aria-labelledby="office-title">
    <header className={s.header}>
      <div><h1 id="office-title">المكتب الحي</h1>
        <p className={s.clock} data-ok={Boolean(data && !error && !partial)}>
          <i/>{data ? (error?"آخر بيانات محفوظة":partial?"قراءة جزئية":"آخر تحديث")+" · "+officeTime(data.asOf)+" الرياض" : error?"التحديث متوقف":"جارٍ فتح المكتب"}
        </p>
      </div>
      <div className={s.tools}>
        <button onClick={()=>void load()} disabled={busy} type="button" aria-label="تحديث سجل المكتب"><Icon kind="reload"/></button>
        <Link href="/commands" className={s.primary}>أمر جديد</Link>
      </div>
    </header>
    <nav className={s.tabs} aria-label="عرض المكتب">
      {(Object.keys(modes) as Mode[]).map(key=><button type="button" key={key} aria-pressed={mode===key} onClick={()=>switchTo(key)}><Icon kind={key}/>{modes[key]}</button>)}
    </nav>
    {error && <div className={s.notice} role="alert">{error} {expired?<Link href="/login?next=/office">تسجيل الدخول</Link>:<button type="button" onClick={()=>void load()}>إعادة المحاولة</button>}</div>}
    {partial && <p className={s.notice}>{data.tasksTruncated?"يشمل العرض أحدث ٥٠٠ مهمة فقط.":"تعذّرت قراءة المهام. قد تكون الأعداد والحالات غير مكتملة."}</p>}
    {mode==="board" && !expired && <>
      {data && <section className={s.summary} aria-label="ملخص الفريق">
        <div><h2>توزيع العمل</h2><p>حالة {total} موظفًا بحسب السجلات</p></div>
        <div>
          <div className={s.band}>{statuses.map(k=><i key={k} data-status={k} style={{flex:staff.filter(p=>p.status===k).length}}/>)}</div>
          <div className={s.legend}>{statuses.map(k=><span key={k} data-status={k}><i/>{statusText[k]} <b>{staff.filter(p=>p.status===k).length}</b></span>)}</div>
        </div>
      </section>}
      <OfficeDashboard openPlan={()=>{switchTo("plan");window.scrollTo({top:0});}}/>
    </>}
    {mode!=="board" && data && <>
      <div className={s.grid}>
        <div className={s.mapPanel} ref={floor} tabIndex={-1}>
          <div className={s.topline}>
            <h2>{mode==="plan"?"مقر أورفانتا":"توزيع المهام"}</h2>
            <span>{total} موظفًا</span>
            {mode==="plan" && <button type="button" aria-label={zoom?"تصغير المخطط":"تكبير المخطط"} aria-pressed={zoom} onClick={()=>setZoom(z=>!z)}><Icon kind={zoom?"shrink":"expand"}/></button>}
          </div>
          {mode==="plan"?<div className={s.canvas} data-zoom={zoom} dir="ltr"><FloorPlan floor={data} selected={selection} show={select}/></div>
            :<Team staff={staff} show={select} selected={selection}/>}
          <div className={s.legend}>{statuses.map(k=><span data-status={k} key={k}><i/>{statusText[k]}</span>)}</div>
        </div>
        <div ref={desk} className={s.sidebar} tabIndex={-1}>
          {person ? <Details key={person.id} person={person} back={()=>select("")}/> : <>
            <div className={s.overview}>
              <h2>سجل اليوم</h2>
              <div className={s.numbers}>
                {([["inProgress","قيد التنفيذ"],["awaitingChairman","بانتظارك"],["alerts","تنبيهات"],["completedToday","تم اليوم"]] as const).map(([key,label])=><a key={key} href="#office-records" onClick={()=>setOpened(prev=>({key,revision:prev.revision+1}))}><b>{data.counters[key]}</b><span>{label}</span></a>)}
              </div>
              <p>{mode==="plan"?"اختر مكتبًا لفتح سجل الموظف أو إصدار أمر له.":"اختر موظفًا لمراجعة أعماله وتكليفه."}</p>
            </div>
            <Pulse floor={data} show={select}/>
            <div className={s.links}><Link href="/decisions">القرارات</Link><Link href="/meetings">الاجتماعات</Link><Link href="/policies">السياسات</Link></div>
          </>}
        </div>
      </div>
      <section className={s.records} id="office-records">
        <h2>تفاصيل السجلات</h2>
        <CompanyCounters key={opened.revision} data={data} initialOpen={opened.key}/>
        {data.flows?.length>0 && <section className={s.flow}>
          <h3>مسار الصرف</h3>
          {data.flows.map(flow=><div key={flow.id}><Link href={"/spend/"+encodeURIComponent(flow.id)}>{flow.title}</Link>
            <span>{flow.stageLabel}</span><button type="button" onClick={()=>select(flow.holder)}>عند {data.employees.find(p=>p.id===flow.holder)?.name||flow.holder}</button></div>)}
        </section>}
      </section>
    </>}
    <footer className={s.footer}>تُحدَّث حالات العمل كل ١٢ ثانية أثناء عرض الصفحة، ولا تعبّر عن حضور الموظف. {mode==="board"?"تُحدَّث مؤشرات العمليات كل دقيقة.":""}{!expired && <Link href="/office?view=team" onNavigate={event=>{event.preventDefault();switchTo("team");window.scrollTo({top:0});}}>دليل الفريق</Link>}</footer>
  </main>;
}
