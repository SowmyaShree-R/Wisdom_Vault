import {Clarifications,History,RequestQuestions,questions,type Reply,type Round} from './Clarifications'
import {concepts,Activity,AgentsView,AnalyticsView,Directory,GraphView,category,author,language as spoken,historyFor,languages,preferences} from './workspace'
import TranscriptionProgress from './TranscriptionProgress'
import {Summary,Questions,extract,type Analysis} from './analysis'
﻿import {useEffect,useRef,useState} from 'react'
import {Link,useNavigate,useSearchParams} from 'react-router-dom'
import {Mic,Check,Volume2} from 'lucide-react'
import {openDB} from 'idb'

export const demo=import.meta.env.DEV && import.meta.env.VITE_DEMO!=='false'
type Transcript={translation?:string,useEnglish?:boolean,scriptWarning?:boolean,model?:string,language:string,text:string,review:boolean,segments:{start:number,end:number,text:string,uncertain:boolean,retried?:boolean}[]}
export type Entry={questions?:string[],draftAnswers?:Reply[],rounds?:Round[],author?:string,events?:{at:number,label:string,ms?:number}[],id:number,title:string,body:string,clip?:Blob,transcript?:Transcript,analysis?:Analysis,note?:string,state:'In review'|'Approved'|'Needs clarification'|'Rejected',approved?:number}
const database=()=>openDB('wisdomvault-presentation',1,{
  upgrade(db){db.createObjectStore('entries',{keyPath:'id'})}
})
async function save(item:Entry,event:string=item.state,logOnly=false,ms?:number){
  const db=await database()
  try{
    const tx=db.transaction('entries','readwrite')
    const old:Entry|undefined=await tx.store.get(item.id)
    if(logOnly&&!old)throw Error('Record removed.')
    const events=old?historyFor(old).slice():[]
    const at=Date.now()
    if(event==='Submitted'||event==='Resubmitted'){
      if(item.transcript&&item.transcript.text!==old?.transcript?.text)events.push({at,label:'Transcript saved'})
      events.push({at,label:'Knowledge structured'},{at,label:'Gaps and sources checked'})
    }
    events.push({at,label:event,ms})
    await tx.store.put({...((logOnly&&old)||item),events})
    await tx.done
  }finally{db.close()}
  window.dispatchEvent(new Event('vault-update'))
}

async function removeEntry(id:number){
  const db=await database()
  try{await db.delete('entries',id)}finally{db.close()}
  window.dispatchEvent(new Event('vault-update'))
}

function Player({clip,segments}:{clip:Blob,segments?:Transcript['segments']}){
  const audio=useRef<HTMLAudioElement>(null)
  const [error,warn]=useState('')
  async function seek(start:number){
    if(!audio.current)return
    try{
      audio.current.currentTime=start
      await audio.current.play()
      warn('')
    }catch{warn('Start playback with the audio controls, then select a timestamp.')}
  }
  const [url,set]=useState('')
  useEffect(()=>{
    const src=URL.createObjectURL(clip)
    set(src)
    return ()=>URL.revokeObjectURL(src)
  },[clip])
  return <><audio ref={audio} style={{width:'100%'}} controls src={url||undefined} preload={segments?'metadata':'none'}/>
    {error&&<p role="alert">{error}</p>}
    {segments&&<details open><summary>Timestamped transcript</summary>{segments.map((s,i)=><p key={i}>
    <button className="inline-link" onClick={()=>seek(s.start)} aria-label={'Play from '+s.start+' seconds'}>{s.start}s – {s.end}s</button> · {s.text}</p>)}</details>}</>
}

function reviewIssue(body:string){
  if(body.includes('[Review audio '))return 'Listen to the marked time ranges and replace each review marker with the words you hear before generating a record.'
  const words=body.normalize('NFC').toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu)||[]
  for(let size=1;size<=16;size++){
    for(let i=0;i+4*size<=words.length;i++){
      if(words[i]!==words[i+size])continue
      let n=size
      while(n<size*4&&words[i+n]===words[i+n%size])n++
      if(n===4*size)return 'Repeated speech detected near “'+words.slice(i,i+size).join(' ')+'”. Retry with Turbo or correct the text after listening.'
    }
  }
  return ''
}

async function analyze(body:string,transcript?:Transcript,ignore?:number,signal?:AbortSignal){
  const issue=reviewIssue(body)
  if(issue)throw Error(issue)
  const db=await database()
  const all:Entry[]=await db.getAll('entries').finally(()=>db.close())
  const data=await extract(body,all.filter(r=>r.id!==ignore&&r.state!=='Rejected').reverse().slice(0,60),signal)
  if(transcript?.useEnglish)data.checks.push('Based on the reviewed English translation. Compare it with the original language.')
  if(transcript?.review)data.checks.push('Whisper flagged uncertain or repeated audio. Compare with playback.')
  if(transcript&&!transcript.useEnglish&&transcript.text.trim()!==body.trim())data.checks.push('The contributor edited the original transcript. Review the differences.')
  return data
}

export function Capture({existing,onDone}:{existing?:Entry,onDone?:()=>void}){
  const [draft,setDraft]=useState<Analysis>()
  async function prepare(){
    setBusy(true)
    warn('')
    show('Organizing your account locally with Qwen. Longer interviews can take several minutes…')
    const controller=new AbortController()
    request.current=controller
    try{
      const source=transcript?.useEnglish?transcript.translation?.trim():body.trim()
      if(!source)throw Error('Enter the source text before generating a record.')
      const data=await analyze(source,transcript,existing?.id,controller.signal)
      setDraft(data)
      if(!title.trim())name(data.title||data.overview.slice(0,75))
    }catch(e){if(!controller.signal.aborted)warn((e as Error).message)}
    finally{setBusy(false);show('');request.current=null}
  }
  const [clip,setClip]=useState<Blob|undefined>(existing?.clip)
  const [body,write]=useState(existing?.body||'')
  const [title,name]=useState(existing?.title||'')
  const [status,show]=useState('')
  const [busy,setBusy]=useState(false)
  const [recording,setRecording]=useState(false)
  const [allowed,consent]=useState(false)
  const [error,warn]=useState('')
  const recorder=useRef<MediaRecorder|null>(null)
  const [language,select]=useState(existing?.transcript?.language||preferences().language)
  const [transcript,result]=useState<Transcript|undefined>(existing?.transcript)
  const request=useRef<AbortController|null>(null)
  const alive=useRef(true)
  const navigate=useNavigate()
  useEffect(()=>{
    alive.current=true
    return ()=>{
      alive.current=false
      request.current?.abort()
      if(recorder.current?.state==='recording') recorder.current.stop()
    }
  },[])
  async function capture(tab:boolean){
    let stream:MediaStream|undefined
    setBusy(true)
    warn('')
    try{
      stream=tab?await navigator.mediaDevices.getDisplayMedia({video:true,audio:true}):
        await navigator.mediaDevices.getUserMedia({audio:true})
      const source=stream
      const tracks=source.getAudioTracks()
      if(!tracks.length||!alive.current) throw Error()
      const rec=new MediaRecorder(new MediaStream(tracks))
      recorder.current=rec
      const parts:Blob[]=[]
      rec.ondataavailable=e=>{if(e.data.size)parts.push(e.data)}
      rec.onstop=()=>{
        source.getTracks().forEach(t=>t.stop())
        if(!alive.current)return
        setRecording(false)
        if(parts.length)setClip(new Blob(parts,{type:rec.mimeType}))
        else warn('No audio recorded. Check the source and try again.')
      }
      source.getTracks().forEach(t=>t.onended=()=>{if(rec.state==='recording')rec.stop()})
      rec.start(1000)
      setRecording(true)
    }catch{
      stream?.getTracks().forEach(t=>t.stop())
      warn(tab?'Choose a browser tab and enable tab audio, or upload an audio file.':'Microphone unavailable. Check permission or upload a file.')
    }finally{setBusy(false)}
  }
  async function translate(){
    if(!transcript)return
    const issue=reviewIssue(body)
    if(issue){warn(issue);return}
    if(transcript.translation&&!window.confirm('Replace your edited English translation?'))return
    request.current=new AbortController()
    setBusy(true);warn('');show('Translating to English on this computer…')
    try{
      const response=await fetch('/api/analyze/translate',{method:'POST',signal:request.current.signal,
        headers:{'Content-Type':'application/json','X-Vault-Analysis':'1'},body:JSON.stringify({text:body,language:transcript.language})})
      const data=await response.json()
      if(!response.ok||!data.text)throw Error()
      result({...transcript,translation:data.text,useEnglish:true})
      if(data.numbersChanged)warn('Quantities differ. Please check the translation before continuing.')
    }catch{if(!request.current?.signal.aborted)warn('Translation failed. Your original is preserved.')}
    finally{show('');setBusy(false);request.current=null}
  }
  async function transcribe(audio:Blob){
    if(language&&body.trim()&&!window.confirm('Replace the current text with a new transcript if successful?'))return
    warn('')
    setBusy(true)
    const job=crypto.randomUUID()
    show('speech:'+job)
    const controller=new AbortController()
    request.current=controller
    try{
      const response=await fetch('/api/transcribe?language='+(language||'detect'),{
        method:'POST',body:audio,signal:controller.signal,headers:{'X-Vault-Audio':'1','X-Vault-Job':job}
      })
      const data=await response.json()
      if(!response.ok){warn(data.detail||'Transcription failed.');return}
      if(!language){
        const supported=Object.prototype.hasOwnProperty.call(languages,data.language)
        select(supported?data.language:'')
        warn((data.uncertain?'Uncertain result. ':'')+'Detected '+(languages[data.language]||data.language)+' from '+data.samples+' speech sample(s). '+(supported?'Confirm below or change the language above.':'Select the correct language above.'))
        return
      }
      result(data)
      write(data.text)
    }catch{
      if(!controller.signal.aborted)warn('Start the local speech service (speech.py) and try again.')
    }finally{
      show('')
      setBusy(false)
      request.current=null
    }
  }
  async function submit(){
    if(!allowed||!draft)return
    setBusy(true)
    try{
      await save({id:existing?.id??Date.now(),title:title.trim()||body.trim().split(/[.!?\n]/)[0].slice(0,75)||'Recorded conversation',body:body.trim(),clip,transcript,analysis:{...draft,
        category:draft.category.trim(),overview:draft.overview.trim(),
        groups:Object.fromEntries(Object.entries(draft.groups).map(([heading,items])=>[heading,items.map(x=>x.trim()).filter(Boolean)] as const).filter(([,items])=>items.length))},rounds:existing?.rounds,author:existing?.author||preferences().name,state:'In review'},existing?'Resubmitted':'Submitted')
      if(onDone)onDone();else navigate('/contributions')
    }catch{warn('Could not save. Check available browser storage.');setBusy(false)}
  }
  const permission=<label><input type="checkbox" checked={allowed} disabled={busy||recording} onChange={e=>consent(e.target.checked)}/> I have permission to record and share this material in the demo.</label>
  const reviewHeading=useRef<HTMLHeadingElement>(null)
  useEffect(()=>{
    if(draft) reviewHeading.current?.scrollIntoView?.({block:'center'})
  },[!!draft])
  if(draft)return <div className="modal" style={{margin:'auto'}}>
    <div className="section-kicker">CONTRIBUTOR REVIEW</div><h2 ref={reviewHeading}>Review your record</h2>
    {clip&&<Player clip={clip}/>}
    <label className="form-label">Title<input value={title} onChange={e=>name(e.target.value)}/></label>
    <details><summary>Compare with your account</summary><p style={{whiteSpace:"pre-wrap"}}>{body}</p>{transcript?.translation&&<p>{transcript.translation}</p>}</details><Summary data={draft} edit={setDraft} language={transcript?.useEnglish?'en':transcript?.language}/>
    {permission}
    {!allowed&&<p className="modal-copy">Confirm permission above to submit this record for review.</p>}
    <p role="alert">{error}</p>
    <div className="modal-actions" style={{flexWrap:'wrap'}}>
      <button className="btn btn-outline" disabled={busy} onClick={()=>setDraft(undefined)}>Edit account</button>
      <button className="btn btn-dark" disabled={busy||!allowed||!title.trim()||!draft.category.trim()||!draft.overview.trim()} onClick={submit}>Submit for review</button>
    </div>
  </div>
  return <div className="modal" style={{margin:'auto'}}>
    <div className="section-kicker">SHARE KNOWLEDGE</div><h2>What would you like to teach?</h2>
    {existing?.note&&<p>Reviewer feedback · {existing.note}</p>}
    {onDone&&<button className="btn btn-outline" onClick={onDone}>Cancel revision</button>}
    <p className="modal-copy">Choose a clip up to 10 minutes and 64 MB. For a video, share its browser tab with audio enabled. Only sound is recorded.</p>
    {permission}
    {!allowed&&<p className="modal-copy">{body.trim()?'You can generate a draft from the text below. Confirm permission to use audio or submit the record.':'Confirm permission to use audio, or enter your account below.'}</p>}
    {recording?<div className="modal-actions"><button className="btn btn-dark" onClick={()=>recorder.current?.stop()}>Stop recording</button></div>:
      clip?<><Player clip={clip}/><label className="form-label">Spoken language<select disabled={busy} value={language} onChange={e=>{select(e.target.value);warn('')}}><option value="">Auto-detect</option>{Object.entries(languages).map(([id,label])=><option key={id} value={id}>{label}</option>)}</select></label><div className="modal-actions">
      <button className="btn btn-outline" disabled={busy} onClick={()=>{setClip(undefined);result(undefined);warn('')}}>Remove audio</button>
      <button className="btn btn-dark" disabled={!allowed||busy} onClick={()=>transcribe(clip)}>{!language?'Detect language':(transcript?'Retry in ':'Transcribe in ')+languages[language]}</button></div></>:
      <><div className="modal-actions" style={{flexWrap:'wrap'}}>
      <button className="btn btn-dark" disabled={!allowed||busy} onClick={()=>capture(false)}><Mic size={16}/>Microphone</button>
      <button className="btn btn-outline" disabled={!allowed||busy} onClick={()=>capture(true)}><Volume2 size={16}/>Tab audio</button></div>
      <label className="form-label">Or upload audio<input disabled={!allowed||busy} type="file" accept="audio/*" onChange={e=>setClip(e.target.files?.[0])}/></label></>}
    {status.startsWith('speech:')?<TranscriptionProgress key={status} job={status.slice(7)}/>:<p role="status">{status}</p>}{status&&<button className="btn btn-outline" onClick={()=>{request.current?.abort()}} >{status.startsWith('speech:')?'Cancel transcription':'Stop waiting'}</button>}
    {!busy&&clip&&!language&&<p className="modal-copy">Choose the main spoken language directly, or detect it first. For Kannada with English craft terms, choose Kannada.</p>}
    {transcript?.scriptWarning&&<p role="alert">No Kannada script was detected in the result. Check the audio and language before continuing.</p>}
    {transcript&&<details open={transcript.review}><summary>{transcript.model||"Whisper Large V3"} · {languages[transcript.language]||transcript.language} · Original transcript</summary>
      {transcript.review&&<p role="alert">Possible repetition or unclear speech. Compare with playback before submitting.</p>}
      {transcript.segments.map((s,i)=><p key={i}><b>{s.start}s – {s.end}s {s.retried?'· Retried · Review':s.uncertain?'· Review':''}</b> {s.text}</p>)}</details>}
    <label className="form-label">Title (optional)<input value={title} onChange={e=>name(e.target.value)}/></label>
    <label className="form-label">Review the transcript or write your own account<textarea disabled={busy} rows={5} style={{width:'100%',padding:10,font:'inherit',color:'inherit',background:'inherit'}} value={body} onChange={e=>{write(e.target.value);warn('');if(transcript?.translation)result({...transcript,translation:undefined,useEnglish:false})}}/></label>
    {transcript&&transcript.language!=='en'&&<section>
      <button className="btn btn-outline" disabled={!body.trim()||busy} onClick={translate}>{transcript.translation?'Translate again':'Translate to English'}</button>
      {transcript.translation!==undefined&&<>
        <label className="form-label">English translation<textarea style={{width:'100%',font:'inherit',color:'inherit',padding:10,background:'inherit'}} rows={6} disabled={busy} value={transcript.translation} onChange={e=>result({...transcript,translation:e.target.value})}/></label>
        <label className="form-label">Generate record from<select disabled={busy} value={transcript.useEnglish?'en':'original'} onChange={e=>result({...transcript,useEnglish:e.target.value==='en'})}><option value="original">Reviewed original</option><option value="en">English translation</option></select></label>
        <p className="modal-copy">Verify names, measurements and craft terms. Changing the source text clears the translation.</p>
      </>}
    </section>}
    <p className="modal-copy">Include the materials, steps and how you know the craft is done. Saved in this browser only.</p>
    <p role="alert">{error}</p>
    {body.trim()&&!error&&<p role="status">{reviewIssue(body)}</p>}
    {!body.trim()&&<p className="modal-copy">Transcribe your audio or enter text to generate a record.</p>}
    <button className="btn btn-dark" disabled={busy||recording||!body.trim()} onClick={prepare}>{busy&&status.startsWith("Organizing")?"Generating record…":"Generate knowledge record"}</button>
  </div>
}

export function Entries({view,question}:{view:string,question?:string}){
  const [params,setParams]=useSearchParams()
  const [rows,set]=useState<Entry[]>([])
  const [error,warn]=useState('')
  const [query,search]=useState('')
  const [asking,ask]=useState<number>()
  const [revision,revise]=useState<Entry>()
  const [preview,showPreview]=useState<{id:number,data:Analysis}>()
  const [working,setWorking]=useState<number>()
  async function update(r:Entry,action:'Analyze'|'Needs clarification'|'Rejected'){
    if(action==='Needs clarification'){ask(r.id);return}
    const note=action==='Rejected'?window.prompt(r.approved?'This will remove the record from Explore until approved again. Explain why.':'Explain your decision to the contributor',''):undefined
    if(note!==undefined&&!note?.trim())return
    if(preview?.id===r.id)showPreview(undefined)
    setWorking(r.id)
    warn('')
    try{
      if(action==='Analyze'){
        if(preview&&!window.confirm('Discard the other unsaved preview?'))return
        const analysis=await analyze(r.transcript?.useEnglish&&r.transcript.translation?r.transcript.translation:r.body,r.transcript,r.id)
        showPreview({id:r.id,data:analysis})
      }else await save({...r,approved:undefined,state:action,note:note||undefined})
    }catch(e){warn((e as Error).message)}
    finally{setWorking(undefined)}
  }
  useEffect(()=>{
    async function refresh(){
      try{
        const db=await database()
        const items:Entry[]=await db.getAll('entries')
        db.close()
        set(items.reverse())
      }catch{warn('Local demo storage unavailable.')}
    }
    refresh()
    window.addEventListener('vault-update',refresh)
    window.addEventListener('focus',refresh)
    return ()=>{window.removeEventListener('vault-update',refresh);window.removeEventListener('focus',refresh)}
  },[])
  const mine=view==='mine',review=view==='review',archive=view==='archive'
  if(mine&&revision?.state==='Needs clarification')return <Clarifications record={revision} back={()=>revise(undefined)} persist={async(item,draft)=>{
    const db=await database()
    try{
      const tx=db.transaction('entries','readwrite')
      const current:Entry|undefined=await tx.store.get(item.id)
      if(!current||current.state!=='Needs clarification'||current.note!==revision.note||current.rounds?.length!==revision.rounds?.length)throw Error('This request has changed. Reopen My knowledge.')
      const next=draft?{...current,draftAnswers:item.draftAnswers}:{...item,events:[...historyFor(current),{at:Date.now(),label:'Clarification received'}]}
      await tx.store.put(next)
      await tx.done
      window.dispatchEvent(new Event('vault-update'))
    }finally{db.close()}
  }}/>
  if(mine&&revision)return <Capture existing={revision} onDone={()=>revise(undefined)}/>
  const terms=question?.toLowerCase().split(/[^\p{L}\p{M}\d]+/u).filter(t=>t.length>2&&!['what','when','the','are','which','were','how','did','for','and','with','from'].includes(t))
  function changeFilter(key:string,value:string){
    const next=new URLSearchParams(params)
    if(value)next.set(key,value);else next.delete(key)
    next.delete('id')
    setParams(next)
  }
  const scope=rows.filter(r=>{
    if(view==='interviews'&&!r.clip&&!r.transcript)return false
    if((view==='review'||archive)&&params.has('id'))return String(r.id)===params.get('id')
    if(view!=='all')return true
    if(params.has('concept')&&!concepts(r).includes(params.get('concept')!))return false
    const days=params.get('days')
    if(days&&days!=='all'&&r.id<Date.now()-Number(days)*86400000)return false
    const fields:Record<string,string>={id:String(r.id),category:category(r),author:author(r),language:spoken(r),state:r.state}
    return Object.entries(fields).every(([key,value])=>!params.has(key)||params.get(key)===value)
  })
  const visible=scope.filter(r=>!terms||terms.some(t=>(r.title+' '+r.body).toLowerCase().includes(t))).filter(r=>review?r.state==='In review':archive?!!r.approved:view==='gaps'?r.state!=='Rejected'&&!!r.analysis?.gaps.length:true)
  if(question&&!visible.length)return <p>No matching approved contributions in this browser.</p>
  if(error&&!rows.length)return <p role="alert">{error}</p>
  if(view==='categories'||view==='users')return <Directory rows={rows} users={view==='users'}/>
  if(view==='analytics')return <AnalyticsView rows={rows}/>
  if(view==='graph')return <GraphView rows={rows}/>
  if(view==='activity')return <Activity rows={rows}/>
  if(view==='agents')return <AgentsView rows={rows} run={async r=>{
    const started=Date.now()
    try{
      const data=await analyze(r.transcript?.useEnglish&&r.transcript.translation?r.transcript.translation:r.body,r.transcript,r.id)
      await save(r,'Analysis preview completed',true,Date.now()-started)
      return data
    }catch(e){
      await save(r,'Analysis preview failed',true,Date.now()-started)
      throw e
    }
  }}/>
  if(view==='home')return <><div className="stats-grid">
    <Link className="stat-card" to="/contributions"><div className="stat-label">My contributions</div><b>{rows.length}</b></Link>
    <Link className="stat-card" to="/contributions"><div className="stat-label">Awaiting my reply</div><b>{rows.filter(r=>r.state==='Needs clarification').length}</b></Link>
    <Link className="stat-card" to="/explore"><div className="stat-label">Approved contributions</div><b>{rows.filter(r=>r.approved).length}</b></Link></div>
    <section className="panel"><h2>Recently approved</h2>
      {rows.filter(r=>r.approved).sort((a,b)=>b.approved!-a.approved!).slice(0,3).map(r=>
      <Link key={r.id} className="repository-row" style={{display:'flex',justifyContent:'space-between'}} to={'/explore?id='+r.id}><b>{r.title}</b><span>{category(r)}</span></Link>)}
      <Link className="inline-link" to="/explore">Explore the archive</Link>
    </section></>
  if(view==='dashboard')return <div className="dashboard"><div className="page-head"><h1>Admin dashboard</h1></div>
    <div className="stats-grid">{[['Knowledge records',rows.length,'/repository'],['Awaiting review',rows.filter(r=>r.state==='In review').length,'/verification'],['Approved',rows.filter(r=>r.approved).length,'/repository?state=Approved'],['Open questions',rows.reduce((n,r)=>n+(r.state==='Rejected'?0:r.analysis?.gaps.length||0),0),'/gaps']].map(([label,count,url])=><Link className="stat-card" key={label} to={String(url)}><div className="stat-label">{label}</div><b>{count}</b></Link>)}</div>
    {error}<Activity rows={rows} compact/></div>
  const matches=visible.filter(r=>[r.title,r.body,r.transcript?.translation||'',archive?'':r.transcript?.text||'',author(r),category(r),spoken(r),r.state].join(" ").toLowerCase().includes(query.trim().toLowerCase()))
  return <section style={{marginBottom:24}}>
    <div className="page-head"><h2>{mine?'My knowledge':review?'Verification queue':archive?'Approved contributions':view==='gaps'?'Knowledge gaps':view==='interviews'?'Interview studio':'Knowledge repository'}</h2>
    {mine&&<Link className="btn btn-dark" to="/share">Share knowledge</Link>}</div>
    {error||(!visible.length&&<p>{review?'No submissions awaiting review.':view==='gaps'?'No open questions.':archive?'Approved contributions will appear here.':view==='interviews'?'No recordings or transcripts yet.':view==='all'&&params.size?'No matching records.':'Your submissions will appear here.'}</p>)}
    {archive&&params.has('id')&&<Link className="inline-link" to="/explore">All approved records</Link>}
    {review&&params.has("id")&&<Link className="inline-link" to="/verification">All pending records</Link>}
    {view==='all'&&<div className="graph-filter-row">
      <select className="select-button" aria-label="Record status" value={params.get('state')||''} onChange={e=>changeFilter('state',e.target.value)}>
        <option value="">All statuses</option>{['In review','Approved','Needs clarification','Rejected'].map(k=><option key={k}>{k}</option>)}
      </select>
      <select className="select-button" aria-label="Record category" value={params.get('category')||''} onChange={e=>changeFilter('category',e.target.value)}>
        <option value="">All categories</option>{[...new Set(rows.map(category))].map(k=><option key={k}>{k}</option>)}
      </select>
    </div>}
    {view==="all"&&params.size>0&&<button className="btn btn-outline" onClick={()=>{setParams({});search("")}}>Clear filters · {Array.from(params.values()).join(" · ")}</button>}
    {!question&&<div className="archive-search"><input placeholder={archive?"Search approved contributions":"Search records"} value={query} onChange={e=>search(e.target.value)}/></div>}
    {!!visible.length&&!matches.length&&<p>No matching records.</p>}
    <div className={archive?'record-grid':''}>
    {matches.map(r=>
      <article className="record-card" key={r.id} style={{display:"block",marginBottom:12}}><div className="record-card-body" style={{overflowWrap:'anywhere'}}>
        <div className="section-kicker">{r.state} · {new Date(r.id).toLocaleString()}</div><h3>{r.title}</h3>
        {r.approved&&<p>Approved {new Date(r.approved).toLocaleString()}</p>}
        {r.state==='Needs clarification'&&<p>Reviewer feedback · {questions(r).length} questions · {r.draftAnswers?.filter(a=>a.unknown||a.answer.trim()).length||0} answered</p>}
        {r.note&&!archive&&r.state!=='Needs clarification'&&<p>Reviewer feedback · {r.note}</p>}
        {asking===r.id&&<RequestQuestions record={r} cancel={()=>ask(undefined)} send={async items=>{
          try{
            await save({...r,state:'Needs clarification',approved:undefined,questions:items,note:items.join('\n'),draftAnswers:undefined})
            ask(undefined);showPreview(undefined)
          }catch{warn('Could not send questions. Please retry.')}
        }}/>}
        {review&&<History record={r}/>}
        <p>{author(r)} · {spoken(r)} · {category(r)}</p>
        {view==='gaps'&&r.analysis&&<>
          {!r.analysis.engine&&<p>Earlier analysis · {r.state==='In review'?<Link className="inline-link" to={'/verification?id='+r.id}>Regenerate in Verification</Link>:'Reopen in My knowledge to update the questions.'}</p>}
          <Questions data={r.analysis}/>
          {asking!==r.id&&r.state!=='Needs clarification'&&<button className="btn btn-outline" disabled={!!working} onClick={()=>update(r,'Needs clarification')}>Request clarification</button>}
          <Link className="inline-link" to={'/repository?id='+r.id}>Open record</Link>
        </>}
        {view==='interviews'&&<>
          {r.transcript?.translation&&<details><summary>English translation</summary><p>{r.transcript.translation}</p></details>}
          {r.clip&&<Player clip={r.clip} segments={r.transcript?.segments}/>}
          {!r.clip&&r.transcript&&<details open><summary>Timestamped transcript</summary>{r.transcript.segments.map((s,i)=><p key={i}>{s.start}s – {s.end}s · {s.text}</p>)}</details>}
        </>}
        {view==='all'&&r.state==='In review'&&<Link className="inline-link" to={"/verification?id="+r.id}>Open verification queue</Link>}
        {review&&<>
          <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(min(100%,300px),1fr))',gap:16,marginBottom:12}}>
            <section className="panel" style={{maxHeight:'65vh',overflowY:'auto'}}>
              <h4>{r.transcript?'Original transcript':'Contributor account'}</h4>
              {r.clip&&<Player clip={r.clip}/>}
              <p style={{whiteSpace:'pre-wrap'}}>{r.transcript?.text||r.body}</p>
              {r.transcript?.translation&&<><h4>English translation</h4><p>{r.transcript.translation}</p></>}
              {r.transcript&&r.body!==r.transcript.text&&<details><summary>Contributor corrections</summary><p>{r.body}</p></details>}
            </section>
            <section className="panel" style={{maxHeight:'65vh',overflowY:'auto'}}>
              <h4>{preview?.id===r.id?'Summary preview':'Knowledge record'}</h4>
              {preview?.id===r.id?<Summary data={preview.data} edit={data=>showPreview({id:r.id,data})}/>:r.analysis&&(r.analysis.engine||r.rounds?.length)?<Summary data={r.analysis}/>:<p>This submission predates generated summaries. Generate a preview for comparison.</p>}
              {r.body&&!r.rounds?.length&&<button className="btn btn-outline" disabled={!!working||preview?.id===r.id} onClick={()=>update(r,'Analyze')}>{working===r.id?'Generating…':'Generate summary preview'}</button>}
              {preview?.id===r.id&&<><button className="btn btn-dark" disabled={!!working||!preview.data.overview.trim()||!preview.data.category.trim()} onClick={async()=>{
                try{await save({...r,analysis:preview.data},'Summary updated');showPreview(undefined)}
                catch{warn('Could not save this summary.')}
              }}>Use this summary</button>
              <button className="btn btn-outline" onClick={()=>showPreview(undefined)}>Discard preview</button></>}
            </section>
          </div>
        </>}
        {(archive||mine||view==='all')&&<>
          {archive&&<p>{r.analysis?.engine?r.analysis.overview:"Open the source account for this earlier record."}</p>}
          <details open={(view==='all'||archive)&&params.has('id')}><summary className="inline-link">{archive?'Read full record':'View details'}</summary>
            {r.analysis&&(r.analysis.engine||r.rounds?.length)?<Summary data={r.analysis} publicView={archive} compact={archive}/>:<p>This record has no generated summary yet.</p>}
            {!archive&&r.analysis&&!r.analysis.engine&&<details><summary>Earlier extraction</summary><Summary data={r.analysis}/></details>}
            {!archive&&<History record={r}/>}
            {r.clip&&<Player clip={r.clip}/>}
            {r.transcript?.translation&&<details><summary>English translation</summary><p>{r.transcript.translation}</p></details>}
            <details><summary>Source account</summary><p style={{whiteSpace:'pre-wrap'}}>{r.body}</p></details>
            {r.transcript&&r.transcript.text!==r.body&&<details><summary>Original transcript</summary><p>{r.transcript.text}</p></details>}
          </details>
        </>}
        {mine&&r.state!=='Needs clarification'&&!r.analysis?.engine&&<p>Open the saved account to generate a summary without recording again.</p>}
        {mine&&r.state!=='Rejected'&&<button className="btn btn-dark" disabled={!!working} onClick={()=>revise(r)}>{r.state==='Needs clarification'?'Answer questions':r.analysis?.engine?'Edit and resubmit':'Generate knowledge record'}</button>}
        {review&&asking!==r.id&&<><button className="btn btn-outline" disabled={!!working} onClick={()=>update(r,'Needs clarification')}>Request clarification</button><button className="btn btn-outline" disabled={!!working} onClick={()=>update(r,'Rejected')}>Reject</button></>}
        {mine&&<button className="btn btn-outline" onClick={()=>{if(window.confirm("Delete this demo contribution and its audio from both dashboards?"))removeEntry(r.id).catch(()=>warn("Could not delete this entry."))}}>Delete contribution</button>}
        {review&&asking!==r.id&&<button disabled={!!working||preview?.id===r.id} className="btn btn-dark" onClick={()=>save({...r,state:'Approved',approved:Date.now()}).catch(()=>warn('Approval could not be saved.'))}><Check size={16}/>Approve</button>}
      </div></article>)}
    </div>
  </section>
}
