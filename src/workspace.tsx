import {useEffect,useState} from 'react'
import {Link} from 'react-router-dom'
import {ArrowRight,Search} from 'lucide-react'
import type {Entry} from './demo'
import {Summary,type Analysis} from './analysis'

export const languages:Record<string,string>={en:'English',te:'Telugu',hi:'Hindi',ta:'Tamil',kn:'Kannada',ml:'Malayalam',bn:'Bengali',mr:'Marathi',gu:'Gujarati'}
const defaults={name:'Ananya',language:'',workspace:'WisdomVault',period:'all'}
export function preferences():typeof defaults{
  try{return {...defaults,...JSON.parse(localStorage.getItem('vault-preferences')||'{}')}}catch{return defaults}
}
export function Settings({admin}:{admin:boolean}){
  const [form,change]=useState(preferences)
  const [notice,notify]=useState('')
  function field(key:keyof typeof form,value:string){change({...form,[key]:value});notify('')}
  return <><div className="page-head"><h1>Settings</h1></div>
    <form className="panel settings-panel" onSubmit={e=>{
      e.preventDefault()
      const value={...form,name:form.name.trim(),workspace:form.workspace.trim()}
      if(!value.name||!value.workspace)return notify('Please enter a name.')
      try{
        localStorage.setItem('vault-preferences',JSON.stringify(value))
        window.dispatchEvent(new Event('vault-preferences'))
        change(value)
        notify('Saved in this browser.')
      }catch{notify('Browser storage unavailable.')}
    }}>
      <h2>{admin?'Workspace preferences':'Your preferences'}</h2>
      {admin?<><label>Workspace name<input required maxLength={32} value={form.workspace} onChange={e=>field('workspace',e.target.value)}/></label>
        <label>Default analytics period<select value={form.period} onChange={e=>field('period',e.target.value)}><Periods/></select></label></>:
        <><label>Contributor name<input required maxLength={48} value={form.name} onChange={e=>field('name',e.target.value)}/></label>
        <label>Default spoken language<select value={form.language} onChange={e=>field('language',e.target.value)}><option value="">Auto-detect</option>{Object.entries(languages).map(([id,name])=><option key={id} value={id}>{name}</option>)}</select></label>
        <p>These settings apply to new contributions. Anyone using this browser profile can access the demo records.</p></>}
      <button className="btn btn-dark">Save changes</button><p role="status">{notice}</p>
    </form></>
}
function Periods(){return <><option value="all">All time</option><option value="7">Last 7 days</option><option value="30">Last 30 days</option><option value="90">Last 90 days</option></>}
export const category=(r:Entry)=>r.analysis?.category||'Uncategorized'
export const author=(r:Entry)=>r.author||'Unattributed'
export const language=(r:Entry)=>r.transcript?(languages[r.transcript.language]||r.transcript.language):r.clip?'Audio only':'Written'
export const historyFor=(r:Entry):{at:number,label:string,ms?:number}[]=>r.events||[{at:r.id,label:'Submitted'},...(r.approved?[{at:r.approved,label:'Approved'}]:[])]
const recordLink=(r:Entry)=>'/repository?id='+r.id
const link=(key:string,value:string)=>'/repository?'+new URLSearchParams({[key]:value})
function Title({name,desc}:{name:string,desc:string}){
  return <div className="page-head"><div><div className="eyebrow-small">COMMUNITY WORKSPACE</div><h1>{name}</h1><p>{desc}</p></div></div>
}
function counts(rows:Entry[],key:(r:Entry)=>string){
  const groups=new Map<string,number>()
  rows.forEach(r=>groups.set(key(r),(groups.get(key(r))||0)+1))
  return [...groups].sort((a,b)=>b[1]-a[1])
}
function Empty(){return <div className="empty-state"><b>No contributions yet</b><Link className="inline-link" to="/share">Share knowledge <ArrowRight size={14}/></Link></div>}
export function Directory({rows,users}:{rows:Entry[],users:boolean}){
  const [q,set]=useState('')
  const key=users?author:category
  const groups=counts(rows,key).filter(([text])=>text.toLowerCase().includes(q.trim().toLowerCase()))
  return <><Title name={users?'Users':'Categories'} desc={users?'Contributor names on this device. Names are labels and may be shared by multiple people.':'Select a category to see its records.'}/>
    <div className="archive-search"><Search size={16}/><input aria-label="Filter directory" placeholder={users?'Find a contributor':'Find a category'} value={q} onChange={e=>set(e.target.value)}/></div>
    {!rows.length?<Empty/>:!groups.length?<p>No matches.</p>:<div className="categories-list">{groups.map(([text,n])=>
      <Link className="category-row" key={text} to={link(users?'author':'category',text)}>
        <div className="category-row-icon">{text.slice(0,1)}</div><div><h2>{text}</h2>
        <p>{n} total · {rows.filter(r=>key(r)===text&&r.approved).length} approved</p></div><ArrowRight size={16}/>
      </Link>)}</div>}
  </>
}
export function AnalyticsView({rows}:{rows:Entry[]}){
  const [days,period]=useState(preferences().period)
  const filtered=rows.filter(r=>days==='all'||r.id>=Date.now()-Number(days)*86400000)
  const [metric,choose]=useState('Status')
  const axes:Record<string,[(r:Entry)=>string,string]>={Status:[r=>r.state,'state'],Category:[category,'category'],Language:[language,'language'],Contributor:[author,'author']}
  const [key,param]=axes[metric]
  const approved=filtered.filter(r=>r.approved).length
  return <><Title name="Analytics" desc="Based on the original submission date in this browser."/>
    <div className="graph-filter-row"><select className="select-button" aria-label="Analytics period" value={days} onChange={e=>period(e.target.value)}><Periods/></select>
      {Object.keys(axes).map(m=><button key={m} className={'graph-filter '+(m===metric?'active':'')} onClick={()=>choose(m)}>{m}</button>)}</div>
    <div className="stats-grid">{[['Submissions',filtered.length],['Approved',approved],['With recordings',filtered.filter(r=>r.clip).length],['Contributors',new Set(filtered.map(r=>r.author).filter(Boolean)).size]].map(([k,n])=><div className="stat-card" key={k}><div className="stat-label">{k}</div><b>{n}</b></div>)}</div>
    <section className="panel"><h2>Submissions by {metric.toLowerCase()}</h2>
      {!filtered.length&&<p>No submissions in this period.</p>}
      {counts(filtered,key).map(([text,n])=><Link className="repository-row" style={{display:'flex',gap:12,alignItems:'center'}} key={text} to={link(param,text)+'&days='+days}>
        <span style={{width:'35%'}}>{text}</span><meter min={0} max={filtered.length} value={n} style={{flex:1}}/><b>{n} · {Math.round(100*n/filtered.length)}%</b><ArrowRight size={14}/>
      </Link>)}
    </section></>
}
export function concepts(r:Entry){
  if(!r.analysis?.engine)return []
  return [...new Set(Object.entries(r.analysis.groups).filter(([k])=>/materials|tools|ingredients|equipment|variations/i.test(k))
    .flatMap(([,v])=>v).map(v=>v.trim().toLowerCase()).filter(v=>v.length>0&&v.length<=65))]
}
export function GraphView({rows}:{rows:Entry[]}){
  const [id,focus]=useState(0)
  const [concept,pick]=useState('')
  const [kind,filter]=useState('Category')
  const [page,go]=useState(0)
  const root=rows.find(r=>r.id===id)||rows[0]
  const attrs:Record<string,(r:Entry)=>string>={Category:category,Contributor:author,Language:language}
  if(!root)return <><Title name="Knowledge graph" desc="Discover shared categories, contributors and languages."/><Empty/></>
  const options=concepts(root)
  const key=attrs[kind],label=concept||key(root)
  const related=rows.filter(r=>r.id!==root.id&&(concept?concepts(r).includes(concept):key(r)===label))
  const nodes=[root,...related.slice(page*7,page*7+7)]
  function select(value:number){focus(value);go(0);pick('')}
  return <><Title name="Knowledge graph" desc="Select a record, then explore what connects it to other contributions."/>
    <div className="graph-filter-row">
      <select className="select-button" style={{maxWidth:'100%'}} aria-label="Focus record" value={root.id} onChange={e=>select(Number(e.target.value))}>{rows.map(r=><option key={r.id} value={r.id}>{r.title}</option>)}</select>
      {Object.keys(attrs).map(k=><button className={'graph-filter '+(!concept&&kind===k?'active':'')} key={k} onClick={()=>{filter(k);go(0);pick('')}}>{k}</button>)}
      {options.length>0&&<select className="select-button" aria-label="Shared materials and tools" value={concept} onChange={e=>{pick(e.target.value);go(0)}}>
        <option value="">Materials, tools and variations</option>{options.map(v=><option key={v}>{v}</option>)}</select>}
    </div>
    <div className="graph-layout"><div className="graph-canvas"><div className="graph-grid"/>
      <svg className="graph-edges" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">{nodes.map((r,i)=><line key={r.id} x1="50" y1="50" x2={i%2?81:19} y2={rowY(i,nodes.length)}/>)}</svg>
      <Link className="graph-node graph-material node-active" style={{left:'50%',top:'50%',maxWidth:'27%',whiteSpace:'normal',overflowWrap:'anywhere'}} to={link(concept?'concept':kind.toLowerCase(),label)}><span/>{label}</Link>
      {nodes.map((r,i)=><button title={r.title} className={'graph-node graph-record '+(r===root?'node-active':'')} key={r.id} onClick={()=>select(r.id)} style={{left:i%2?'81%':'19%',top:rowY(i,nodes.length)+'%',maxWidth:'28%',whiteSpace:'normal',overflowWrap:'anywhere'}}><span/>{r.title.slice(0,40)}</button>)}
    </div><aside className="panel"><div className="section-kicker">{concept?"Shared detail":kind}</div><h2>{root.title}</h2><p>{root.analysis?.overview||root.body.slice(0,200)}</p>
      <Link className="inline-link" to={recordLink(root)}>Open record <ArrowRight size={14}/></Link>
      <p>{related.length} related records</p>
      {page>0&&<button className="btn btn-outline" onClick={()=>go(page-1)}>Previous</button>}
      {(page+1)*7<related.length&&<button className="btn btn-outline" onClick={()=>go(page+1)}>Next</button>}
    </aside></div></>
}
function rowY(i:number,n:number){return (Math.floor(i/2)+1)*100/(Math.ceil((n-i%2)/2)+1)}
export function Activity({rows,compact=false}:{rows:Entry[],compact?:boolean}){
  const [filter,set]=useState('')
  const events=rows.flatMap(r=>historyFor(r).map(e=>({...e,r}))).sort((a,b)=>b.at-a.at)
  return <section className="panel"><h2>{compact?'Recent activity':'Agent activity'}</h2>
    {!compact&&<select className="select-button" aria-label="Filter activity" value={filter} onChange={e=>set(e.target.value)}><option value="">All events</option>
    {[...new Set(events.map(e=>e.label))].map(k=><option key={k}>{k}</option>)}</select>}
    {!events.length&&<Empty/>}
    {events.filter(e=>!filter||e.label===filter).slice(0,compact?5:undefined).map(({at,label,r,ms},i)=>
      <Link className="repository-row" style={{display:'flex',justifyContent:'space-between',flexWrap:'wrap'}} key={i} to={recordLink(r)}><b>{r.title}</b><span>{label}</span><small>{ms!==undefined&&(ms/1000).toFixed(1)+"s · "}{new Date(at).toLocaleString()}</small></Link>)}
    {compact&&<Link className="inline-link" to="/activity">All activity</Link>}
  </section>
}
export function AgentsView({rows,run}:{rows:Entry[],run:(r:Entry)=>Promise<Analysis>}){
  const [id,select]=useState(0)
  const record=rows.find(r=>r.id===id)||rows[0]
  const [result,show]=useState<Analysis>()
  const [busy,setBusy]=useState(false)
  const [error,warn]=useState('')
  useEffect(()=>{show(undefined);warn('')},[record?.id])
  async function check(){
    setBusy(true);warn('');show(undefined)
    try{show(await run(record))}catch(e){warn((e as Error).message)}finally{setBusy(false)}
  }
  return <><Title name="Agent control center" desc="Run local analysis on a saved account. Results here are a preview and leave the approved text unchanged."/>
    {!record?<Empty/>:<section className="panel"><div className="graph-filter-row">
    <select className="select-button" style={{maxWidth:'100%'}} disabled={busy} aria-label="Analyze record" value={record.id} onChange={e=>select(Number(e.target.value))}>{rows.map(r=><option key={r.id} value={r.id}>{r.title}</option>)}</select>
    <button className="btn btn-dark" disabled={busy||!record.body} onClick={check}>{busy?'Analyzing…':'Run analysis'}</button></div>
    <p>{record.transcript?.model|| (record.transcript?'Saved transcript':record.clip?'Audio only':'Written account')}</p>
    <div className="stats-grid">
      <div className="stat-card"><div className="stat-label">Summary</div><b>{busy?'Running':(result||record.analysis)?.engine||'Pending'}</b></div>
      <div className="stat-card"><div className="stat-label">Questions</div><b>{(result||record.analysis)?.gaps.length??'—'}</b></div>
      <div className="stat-card"><div className="stat-label">Flags</div><b>{(result||record.analysis)?.checks.length??'—'}</b></div>
      <div className="stat-card"><div className="stat-label">Review</div><b>{record.state}</b></div></div>
    {error&&<p role="alert">{error}</p>}
    {result?<><h2>Analysis preview</h2><Summary data={result}/></>:<Link className="inline-link" to={recordLink(record)}>View saved record</Link>}
    </section>}</>
}
