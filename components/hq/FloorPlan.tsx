import { memo } from "react";
import Link from "next/link";
import type { Employee, Floor } from "../LiveOfficeFloor";
import { deskRole, displayName, statusText } from "./presentation";
import styles from "./Headquarters.module.css";

// Coordinates use the same physical orientation in both reading directions.
export const SEATS = [
  ["hares",99,82,"#42566b"],["abdulrahman",273,82,"#3d7180"],
  ["sultan",447,82,"#234872"],["owner",621,82,"#9c7243"],
  ["majed",440,251,"#8c624b"],["ameen",606,251,"#4b7473"],
  ["noura",440,373,"#a16867"],["sara",606,373,"#3e625d"],
  ["fahad",440,495,"#407b77"],["khalid",606,495,"#42435c"],
  ["it",440,617,"#4967a0"],["rased",606,617,"#654e66"],
  ["diwan",145,610,"#305079"],
  ["lama",250,846,"#7a4f6d"],
] as const;
// The floor gained a design annex below the entrance (21/12/2026) for Lama's desk. Everything above keeps
// its place: the drawing is still scaled 1.225 vertically and seat tops use the same 800-unit basis.
const ANNEX_HEIGHT = 170;
const PLAN_HEIGHT = 980 + ANNEX_HEIGHT;
const wrapStations = new Set(["sara", "noura", "lama"]);

function Plant({x,y,size=1}:{x:number;y:number;size?:number}) {
  return <g transform={`translate(${x} ${y}) scale(${size})`}>
    <circle r="21" cy="6" fill="#2e433b" opacity=".21"/><circle r="19" fill="#f7f1e7"/><circle r="14" fill="#453b2b"/>
    {[0,52,110,173,211,278,316].map((angle,i)=><g key={angle} transform={`rotate(${angle}) scale(${i%2?.92:1.13})`}>
      <path d="M0 3 Q-16 -9 1 -26 Q14 -7 0 3" fill={["#28675a","#53946b","#277456","#41794d"][i%4]}/>
      <path d="M0 1 L1 -22" stroke="#b4d69b" strokeWidth="1.5" opacity=".58"/>
    </g>)}
    <circle r="5" fill="#99b779"/>
  </g>;
}

function Chair({x,y,angle=0}:{x:number;y:number;angle?:number}) {
  return <g transform={`translate(${x},${y}) rotate(${angle})`}>
    <rect x="-15" y="-10" width="34" height="30" rx="9" fill="#363d3d" opacity=".18"/>
    <rect x="-16" y="-14" width="32" height="28" rx="7" fill="url(#hqSeat)" stroke="#365060" strokeWidth="2"/>
    <path d="M-16 -3 V7 Q-16 16 -8 16 H8 Q16 16 16 7 V-3" stroke="#23394a" strokeWidth="4" fill="none" strokeLinecap="round"/>
  </g>;
}

function Station({x,y,coat,id,active}:{x:number;y:number;coat:string;id:string;active:boolean}){
  const executive = y<200;
  const wrap = wrapStations.has(id);
  const hair = wrap ? (id==="sara" ? "#253741":"#6b4a40") : id==="owner" ? "#eee5d6" : "#382e2c";
  return <g transform={`translate(${x} ${y})`}>
    <g transform={executive?"scale(1.05)":"scale(.95)"}>
      <ellipse cx="4" cy="16" rx="33" ry="28" fill="#182d39" opacity=".14"/>
      <rect x="-69" y="-49" width="138" height="55" rx="7" fill="#412b22" opacity=".16" transform="translate(2 6)"/>
      <rect x="-68" y="-50" width="136" height="55" rx="6" fill={executive?"#935e3c":"#aaa599"}/>
      <rect x="-68" y="-52" width="136" height="52" rx="6" fill={executive?"url(#hqDesk)":"#fffcf4"} stroke="#ffffff" strokeOpacity=".67"/>
      <rect x="-25" y="-42" width="50" height="25" rx="4" fill="#0e2632"/>
      <rect x="-22" y="-39" width="44" height="18" rx="1" fill={active?"#1e5764":"#394f64"}/>
      <path d="M-18 -34 h10 M-18 -30 h16 M-18 -26 h7" stroke={active?"#8afad7":"#a8c3ce"} strokeWidth="2.5"/>
      <path d="M4 -25 l6 -7 4 3 4 -6" fill="none" stroke={active?"#3ef2b4":"#86aacf"} strokeWidth="2"/>
      <rect x="-22" y="-15" width="44" height="12" rx="2" fill="#d2dadd"/>
      <path d="M-19 -11h38M-19 -7h38" strokeDasharray="3 2" stroke="#7b8b90" strokeWidth="2"/>
      <circle cx="41" cy="-34" r="8" fill="#d9dcdb"/><circle cx="41" cy="-35" r="6" fill="white"/><circle cx="41" cy="-35" r="4" fill="#855b41"/>
      <g transform="rotate(-12 -45 -24)">
        <rect x="-56" y="-39" width="22" height="29" rx="2" fill={executive?"#fff9ea":"#bfd4d2"}/>
        <path d="M-52 -31 h13 M-52 -26 h10 M-52 -21 h14" stroke="#718890" strokeWidth="1.9"/>
      </g>
      <g transform="translate(0 12) scale(1.6)"><Chair x={0} y={0}/></g>
      <path d="M-20 17 Q-23 8 -23 0 L-12 -7 M20 17 Q23 8 23 0 L12 -7" stroke={coat} strokeWidth="12" fill="none" strokeLinecap="round"/>
      <path d="M-17 -5l6 -2 M17 -5l-6 -2" stroke="#daa47a" strokeWidth="7" strokeLinecap="round"/>
      <ellipse rx="23" ry="16" cy="14" fill={coat}/>
      <circle cy="5" r="15" fill="#d39b75"/>
      <ellipse rx={wrap?16:14} ry={wrap?18:14} cy="10" fill={hair}/>
      <path d="M-9 7 Q-8 -2 5 0" stroke="white" opacity=".22" fill="none" strokeWidth="3" strokeLinecap="round"/>
      {id==="owner" && <path d="M-14 3 q14 -10 28 0" stroke="#273442" strokeWidth="4" fill="none"/>}
    </g>
  </g>;
}

const Architecture = memo(function Architecture(){
  return <>
    <defs>
      <pattern width="112" height="32" id="hqOak" patternUnits="userSpaceOnUse">
        <rect width="112" height="32" fill="#e4d2b9"/>
        <path d="M0 0H112 V16 H0 M49 16V32" stroke="#a48765" strokeWidth="1" opacity=".28" fill="none"/>
        <path d="M9 7H82 M53 23H110 M0 27H35" stroke="#fff4db" strokeWidth="2" opacity=".36"/>
      </pattern>
      <pattern width="28" height="28" id="hqTile" patternUnits="userSpaceOnUse">
        <rect width="28" height="28" fill="#d8d9d5"/><path d="M0 28V0H28" stroke="white" opacity=".7" fill="none"/>
      </pattern>
      <linearGradient id="hqDesk" x2=".85" y2="1"><stop stopColor="#d9a778"/><stop offset="1" stopColor="#ba8050"/></linearGradient>
      <linearGradient id="hqSeat" x2=".15" y2="1"><stop stopColor="#8aa8b8"/><stop offset="1" stopColor="#50697e"/></linearGradient>
      <linearGradient id="hqRug" x2="1" y2=".6"><stop stopColor="#7b989b"/><stop offset="1" stopColor="#aec1c2"/></linearGradient>
      <linearGradient id="hqLight" x2=".7" y2=".7"><stop stopColor="#fff" stopOpacity=".48"/><stop offset="1" stopColor="#fff" stopOpacity="0"/></linearGradient>
    </defs>
    <path d="M12 14H708V784H250V748H12Z" fill="url(#hqOak)"/>
    <path d="M12 12H708V185H12ZM12 247H300V516H12Z" fill="#e4eae9"/>
    <path d="M360 208H689V690H360Z" fill="#d7dad3" opacity=".8"/>
    <path d="M12 12H708V780H250V745H12Z" fill="url(#hqLight)"/>
    {[0,1,2,3].map(k=><g key={k} transform={`translate(${k*174} 0)`}>
      <rect x="34" y="32" width="130" height="125" rx="8" fill="#bac9ce" opacity=".6"/>
      <rect x="39" y="37" width="120" height="115" rx="5" fill="none" stroke="#eef3f3" strokeWidth="2"/>
      <path d="M17 186H129" stroke="#5c828a" strokeWidth="7" opacity=".85"/>
      <path d="M17 184H129" stroke="#d4f5fc" strokeWidth="3"/>
      <path d="M130 186V136" stroke="#577583" strokeWidth="3"/>
      <path d="M130 136A50 50 0 0 1 180 186" fill="none" stroke="#658491" strokeDasharray="3 4" strokeWidth="1.5"/>
      <Plant x={36} y={39} size={.65}/>
    </g>)}
    <rect x="32" y="266" width="246" height="236" rx="8" fill="url(#hqRug)"/>
    <rect x="40" y="274" width="230" height="220" rx="5" fill="none" stroke="#d4e1dc" strokeWidth="2"/>
    {[322,382,442].map(y=><g key={y}><Chair x={77} y={y} angle={90}/><Chair x={232} y={y} angle={-90}/></g>)}
    {[124,184].map(x=><g key={x}><Chair x={x} y={287} angle={180}/><Chair x={x} y={476}/></g>)}
    <rect x="101" y="310" width="115" height="158" rx="22" fill="#2b3331" opacity=".26"/>
    <rect x="96" y="303" width="116" height="158" rx="22" fill="url(#hqDesk)" stroke="#f3d1a6" strokeWidth="3"/>
    <path d="M155 308V456" stroke="#8b5b35" opacity=".5" strokeWidth="2"/>
    <rect x="27" y="322" width="9" height="118" rx="2" fill="#263b4d"/>
    <rect x="36" y="325" width="4" height="112" fill="#b9eff9"/>
    <Plant x={154} y={354} size={.72}/><Plant x={48} y={478} size={.9}/><Plant x={265} y={280} size={.75}/>
    <path d="M300 251V423 M300 484V515" stroke="#6599a1" strokeWidth="7"/>
    <path d="M300 252V423 M300 484V513" stroke="#dbf7f7" strokeWidth="3"/>
    <path d="M300 423H239 A61 61 0 0 0 300 484" fill="none" stroke="#587780" strokeWidth="2"/>
    <path d="M15 248H300M15 518H300M186 14V187 M360 14V187 M534 14V187 M250 746V706H303M619 706H708" fill="none" stroke="#65717a" strokeWidth="8"/>
    <g fill="#416454"><rect x="322" y="266" width="19" height="109" rx="4"/><rect x="322" y="525" width="19" height="114" rx="4"/></g>
    {[281,319,354,540,574,612].map(y=><Plant key={y} x={331} y={y} size={.88}/>)}
    <rect x="452" y="705" width="252" height="74" fill="url(#hqTile)"/>
    <path d="M452 781V705H558 M579 705V782" fill="none" stroke="#526371" strokeWidth="7"/>
    <rect x="596" y="746" width="108" height="27" rx="3" fill="url(#hqDesk)"/>
    <rect x="652" y="748" width="42" height="22" rx="4" fill="#f2f4ef"/>
    <rect x="661" y="751" width="24" height="16" rx="4" fill="#99b4bb"/>
    <rect x="600" y="748" width="23" height="21" rx="3" fill="#223448"/>
    {[476,521].map(x=><g key={x}><ellipse cx={x} cy="746" rx="13" ry="19" fill="#fff"/><ellipse cx={x} cy="743" rx="7" ry="12" fill="#ccdbdb"/><rect x={x-15} y="759" width="30" height="12" rx="3" fill="white"/></g>)}
    <rect x="85" y="558" width="180" height="94" rx="10" fill="#cfb790"/>
    <path d="M226 573H247Q259 573 259 586V646H175 M83 646H61Q49 646 49 634V582" stroke="#a36c41" fill="none" strokeWidth="11" strokeLinecap="round"/>
    <Plant x={48} y={554} size={.9}/><Plant x={273} y={668} size={1.05}/>
    <g fill="#547483" stroke="#304f65" strokeWidth="2">
      <rect x="26" y="640" width="38" height="82" rx="10"/>
      <rect x="45" y="679" width="62" height="45" rx="10"/>
    </g>
    <circle cx="121" cy="705" r="18" fill="#fffbf3" stroke="#b6ada1" strokeWidth="2"/>
    <Plant x={121} y={705} size={.45}/>
    <path d="M13 746V13H707V782H250V746H236 M151 746H8" stroke="#172938" fill="none" strokeWidth="14" strokeLinejoin="round"/>
    <path d="M151 746V666 M235 746A81 81 0 0 0 151 666" stroke="#354b5c" strokeWidth="3" fill="none"/>
    <path d="M46 13H151 M225 13H324 M398 13H499 M568 13H676 M707 247V390 M707 454V609 M13 310V461" stroke="#a2d5e1" strokeWidth="7" fill="none"/>
    <path d="M46 13H151 M225 13H324 M398 13H499 M568 13H676 M707 247V390 M707 454V609 M13 310V461" stroke="white" strokeWidth="2" fill="none"/>
    <path d="M195 798V768M183 780L195 767L207 780" fill="none" stroke="#42768a" strokeWidth="5" strokeLinecap="round"/>
    <text x="350" y="752" fontFamily="Sora,sans-serif" fontWeight="700" fill="#5a6666" fontSize="18" letterSpacing="3" textAnchor="middle">ORVANTA</text>
  </>;
});


function Annex(){
  return <g>
    {/* Floor of the annex, tucked under the old bottom wall so the two read as one building. */}
    <path d="M12 770H708V946H12Z" fill="#e4d2b9"/>
    <path d="M12 770H708V946H12Z" fill="url(#hqOak)" opacity=".55"/>
    <path d="M12 770H708V946H12Z" fill="url(#hqLight)"/>
    <Plant x={62} y={862} size={.95}/><Plant x={658} y={862} size={.95}/>
    {/* A design table with colour swatches. */}
    <rect x="420" y="846" width="222" height="70" rx="8" fill="#cfb790" opacity=".9"/>
    <path d="M420 852V846H642V916" stroke="#a36c41" fill="none" strokeWidth="6" strokeLinecap="round" opacity=".8"/>
    <rect x="448" y="862" width="50" height="36" rx="3" fill="#f7f1e7" transform="rotate(-8 473 880)"/>
    <rect x="514" y="860" width="50" height="36" rx="3" fill="#bfd4d2" transform="rotate(6 539 878)"/>
    <circle cx="600" cy="882" r="13" fill="#fffbf3" stroke="#b6ada1" strokeWidth="2"/>
    <circle cx="600" cy="882" r="6" fill="#a16867"/>
    {/* Side and bottom walls continue the old outline; the old bottom wall stays as the inner wall with the entrance. */}
    <path d="M13 740V946H707V740" stroke="#172938" fill="none" strokeWidth="14" strokeLinejoin="round"/>
    <path d="M60 946H170 M550 946H660" stroke="#a2d5e1" strokeWidth="7" fill="none"/>
    <path d="M60 946H170 M550 946H660" stroke="white" strokeWidth="2" fill="none"/>
  </g>;
}

export default function FloorPlan({floor,selected,show}:{floor:Floor;selected:string;show:(id:string)=>void}){
  const people=new Map(floor.employees.map(p=>[p.id,p]));
  const occupants=SEATS.flatMap(([id,x,y,coat])=>{
    const person=people.get(id);
    return person ? [{person,x,y,coat}] : [];
  });
  return <div className={styles.drawing} dir="ltr" role="group" aria-label="مخطط مكاتب الموظفين">
    <svg viewBox={"0 0 720 " + PLAN_HEIGHT} width="720" height={PLAN_HEIGHT} aria-hidden="true">
      {/* Add vertical room for each title without stretching the people or desks. */}
      <g transform="scale(1 1.225)"><Annex/><Architecture/></g>
      {occupants.map(({person,x,y,coat})=><Station key={person.id} id={person.id} x={x} y={y*1.225} coat={coat} active={person.status==="working"}/>)}
    </svg>
    <Link href="/meetings" dir="rtl" className={styles.meeting}>قاعة الاجتماعات</Link>
    <span dir="rtl" className={styles.reception}>الاستقبال</span>
    {occupants.map(({person,x,y})=><Seat key={person.id} x={x} y={y} person={person} selected={person.id===selected} show={show}/>)}
  </div>;
}

function Seat({person,x,y,selected,show}:{person:Employee;x:number;y:number;selected:boolean;show:(id:string)=>void}){
  const label=displayName(person);
  return <button type="button" dir="rtl" className={styles.station+(person.id==="owner"?"":" ov-deskbtn")}
    style={{left:(x/720*100)+"%",top:(y/(800*PLAN_HEIGHT/980)*100)+"%"}}
    data-status={person.status} aria-label={label+"، "+statusText[person.status]+"، "+person.title} title={person.title}
    aria-pressed={selected} onClick={()=>show(person.id)}>
    <span className={styles.nameplate}>
      <strong><i aria-hidden="true"/>{label}</strong>
      <small>{deskRole(person)}</small>
    </span>
  </button>;
}
