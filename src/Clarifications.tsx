import {useEffect,useRef,useState} from 'react'
import {Mic,Volume2} from 'lucide-react'
import type {Entry} from './demo'
import type {Analysis} from './analysis'
import {languages,preferences} from './workspace'
import TranscriptionProgress from './TranscriptionProgress'

export type Reply={question:string,answer:string,unknown:boolean}
type Change={section:string,replace:number,point:string}
export type Round={at:number,replies:Reply[],changes:Change[],before:Record<string,string[]>}
export function questions(record:Entry){
  if(record.questions?.length)return record.questions
  const lines=record.note?.split(/(?<=[?？])\s+|\n+/).map(q=>q.trim()).filter(Boolean)
  if(lines?.length)return lines
  return record.analysis?.gaps.length?record.analysis.gaps.map(g=>g.question):['What additional details would you like to share?']
}
const actions={display:'flex',flexWrap:'wrap' as const,gap:8,marginTop:12}
const inputStyle={width:'100%',font:'inherit',color:'inherit',background:'inherit',padding:10,resize:'vertical' as const}

export function RequestQuestions({record,cancel,send}:{record:Entry,cancel:()=>void,send:(items:string[])=>Promise<void>}){
  const [items,set]=useState(record.analysis?.gaps.length?record.analysis.gaps.map(g=>g.question):[''])
  const [busy,wait]=useState(false)
  const clean=Array.from(new Set(items.map(q=>q.trim()).filter(Boolean)))
  return <section className="panel">
    <h3>Questions for the contributor</h3>
    {record.approved&&<p>This record will leave Explore until approved again.</p>}
    {items.map((q,i)=><div key={i}>
      <label className="form-label">Question {i+1}<textarea rows={2} maxLength={2000} style={inputStyle} value={q} onChange={e=>set(items.map((v,j)=>j===i?e.target.value:v))}/></label>
      {items.length>1&&<button className="inline-link" onClick={()=>set(items.filter((_,j)=>i!==j))}>Remove question {i+1}</button>}
    </div>)}
    <div style={actions}>
      <button className="btn btn-outline" disabled={items.length>=20} onClick={()=>set([...items,''])}>Add question</button>
      <button className="btn btn-outline" disabled={busy} onClick={cancel}>Cancel</button>
      <button className="btn btn-dark" disabled={!clean.length||busy} onClick={async()=>{wait(true);try{await send(clean)}finally{wait(false)}}}>Send questions</button>
    </div>
  </section>
}

export function History({record}:{record:Entry}){
  return <>{record.rounds?.slice().reverse().map((round,i)=><details key={round.at} open={!i}>
    <summary>Clarification received · {new Date(round.at).toLocaleString()}</summary>
    {round.replies.map((r,j)=><div key={j}><b>{r.question}</b><p>{r.unknown?"I don't know":r.answer}</p></div>)}
    {round.changes.map((c,j)=><div key={j}><b>{c.section}</b>
      {c.replace>=0&&<p>Previously · {round.before[c.section]?.[c.replace]}</p>}<p>Updated · {c.point}</p></div>)}
  </details>)}</>
}

export function Clarifications({record,back,persist}:{record:Entry,back:()=>void,persist:(r:Entry,draft:boolean)=>Promise<void>}){
  const [answers,set]=useState<Reply[]>(()=>record.draftAnswers||questions(record).map(question=>({question,answer:'',unknown:false})))
  const [changes,preview]=useState<Change[]>()
  const [busy,status]=useState('')
  const [notice,inform]=useState('')
  const [active,select]=useState(-1)
  const [job,track]=useState('')
  const [lang,language]=useState(record.transcript?.language||preferences().language)
  const [permission,allow]=useState(false)
  const recorder=useRef<MediaRecorder|null>(null)
  const controller=useRef<AbortController|null>(null)
  const alive=useRef(true)
  const top=useRef<HTMLDivElement>(null)
  const answered=answers.filter(a=>a.unknown||a.answer.trim()).length
  const supplied=answers.filter(a=>!a.unknown)
  const locked=!!busy||active>=0
  const groups=record.analysis?.groups||{}
  useEffect(()=>{
    alive.current=true
    return ()=>{
      alive.current=false
      controller.current?.abort()
      window.speechSynthesis?.cancel()
      if(recorder.current?.state==='recording')recorder.current.stop()
      recorder.current?.stream.getTracks().forEach(t=>t.stop())
    }
  },[])
  function update(i:number,patch:Partial<Reply>){
    set(old=>old.map((r,j)=>j===i?{...r,...patch}:r))
    inform('')
  }
  async function voice(i:number){
    window.speechSynthesis?.cancel()
    let stream:MediaStream|undefined
    status('Opening microphone…');inform('')
    try{
      stream=await navigator.mediaDevices.getUserMedia({audio:true})
      if(!alive.current){stream.getTracks().forEach(t=>t.stop());return}
      const rec=new MediaRecorder(stream)
      recorder.current=rec
      const parts:Blob[]=[]
      rec.ondataavailable=e=>{if(e.data.size)parts.push(e.data)}
      rec.onstop=async()=>{
        stream?.getTracks().forEach(t=>t.stop())
        if(!alive.current)return
        select(-1)
        const id=crypto.randomUUID()
        status('Transcribing your answer…');track(id)
        controller.current=new AbortController()
        try{
          const response=await fetch('/api/transcribe?language='+lang,{method:'POST',headers:{'X-Vault-Audio':'1','X-Vault-Job':id},
            body:new Blob(parts,{type:rec.mimeType}),signal:controller.current.signal})
          const data=await response.json()
          if(!response.ok||!data.text)throw Error(data.detail||'No speech detected.')
          update(i,{answer:[answers[i].answer,data.text].filter(Boolean).join(' ')})
          inform(data.review?'Check the uncertain transcription before continuing.':'Check your transcribed answer before continuing.')
        }catch(e){inform((e as Error).message)}
        finally{controller.current=null;status('');track('')}
      }
      stream.getTracks().forEach(t=>t.onended=()=>{if(rec.state==='recording')rec.stop()})
      rec.start(1000);select(i)
    }catch{stream?.getTracks().forEach(t=>t.stop());inform('Microphone unavailable. Check permission or type your answer.')}
    finally{status('')}
  }
  async function saveDraft(){
    status('Saving…')
    try{await persist({...record,draftAnswers:answers},true);inform('Draft saved in this browser.')}
    catch(e){inform((e as Error).message)}
    finally{status('')}
  }
  async function prepare(){
    status('Preparing section updates…');inform('')
    try{
      await persist({...record,draftAnswers:answers},true)
    }catch(e){status('');inform((e as Error).message);return}
    const fallback=supplied.map(a=>({section:'Contributor notes',replace:-1,point:a.answer.trim()}))
    controller.current=new AbortController()
    try{
      if(!supplied.length){preview([]);return}
      const signal=controller.current.signal
      const headers={'Content-Type':'application/json','X-Vault-Analysis':'1'}
      const replies=supplied.map(({answer,question})=>({answer,question}))
      const response=await fetch('/api/analyze/clarify',{method:'POST',signal,headers,body:JSON.stringify({title:record.title,groups,replies})})
      if(response.status===404){
        const analysis=await fetch('/api/analyze',{method:'POST',signal,headers,body:JSON.stringify({text:replies.map(a=>a.answer).join('\n'),previous:[]})})
        if(!analysis.ok)throw Error()
        const data:Analysis=await analysis.json()
        const proposals=Object.entries(data.groups).flatMap(([section,points])=>points.map(point=>({section,replace:-1,point})))
        preview(proposals.length?proposals:fallback)
        inform('Review these additions from your answers. The original sections are preserved.')
      }else{
        if(!response.ok)throw Error()
        const data=await response.json()
        preview(data.changes)
      }
    }catch{
      if(!controller.current?.signal.aborted){preview(fallback);inform('AI suggestions unavailable. Review your answers as contributor notes.')}
    }finally{controller.current=null;status('');top.current?.scrollIntoView?.({block:'start'})}
  }
  async function submit(){
    if(!changes)return
    status('Sending answers…')
    const applied=changes.filter(c=>c.point.trim())
    const updated=structuredClone(groups)
    for(const c of applied){
      const key=c.section.trim()||'Contributor notes'
      if(!Object.prototype.hasOwnProperty.call(updated,key))Object.defineProperty(updated,key,{value:[],enumerable:true})
      if(c.replace>=0&&c.replace<updated[key].length)updated[key][c.replace]=c.point.trim()
      else if(!updated[key].includes(c.point.trim()))updated[key].push(c.point.trim())
    }
    const gaps=(record.analysis?.gaps||[]).filter(g=>!supplied.some(a=>a.question.trim()===g.question.trim()))
    for(const a of answers.filter(a=>a.unknown)){
      if(!gaps.some(g=>g.question===a.question))gaps.push({topic:'Unanswered',question:a.question})
    }
    const analysis:Analysis={...(record.analysis||{category:'Uncategorized',overview:record.title,checks:[],similar:[]}),groups:updated,gaps}
    const round:Round={at:Date.now(),replies:answers.map(a=>a.unknown?{...a,answer:''}:a),changes:applied,before:groups}
    try{
      await persist({...record,analysis,rounds:[...(record.rounds||[]),round],state:'In review',approved:undefined,note:undefined,questions:undefined,draftAnswers:undefined},false)
      back()
    }catch(e){inform((e as Error).message)}
    finally{status('')}
  }
  return <div ref={top} style={{maxWidth:760,margin:'auto'}}>
    <div className="section-kicker">{changes?'REVIEW YOUR REPLIES':'CLARIFICATION REQUESTED'}</div>
    <h1>{record.title}</h1>
    <p>{answered} of {answers.length} answered</p>
    <progress aria-label="Answers completed" style={{width:'100%',accentColor:'#244638'}} value={answered} max={answers.length}/>
    <details><summary>Original account</summary><p>{record.body}</p></details>
    {!changes&&<div className="panel">
      <label className="form-label">Spoken language<select value={lang} disabled={locked} onChange={e=>language(e.target.value)}><option value="">Auto-detect</option>{Object.entries(languages).map(([id,label])=><option key={id} value={id}>{label}</option>)}</select></label>
      <label><input type="checkbox" checked={permission} disabled={locked} onChange={e=>allow(e.target.checked)}/> Allow recording my answers for local transcription.</label>
      <p>Only your edited answer text is saved. The original audio stays unchanged.</p>
    </div>}
    {answers.map((a,i)=><section className="panel" key={i} style={{marginTop:12}}>
      <div className="section-kicker">QUESTION {i+1}</div><h3>{a.question}</h3>
      {changes?<p>{a.unknown?"I don't know":a.answer}</p>:<>
        {window.speechSynthesis&&<button className="inline-link" disabled={locked} onClick={()=>{
          speechSynthesis.cancel()
          const speech=new SpeechSynthesisUtterance(a.question)
          speech.lang=/[\u0B80-\u0BFF]/.test(a.question)?'ta-IN':/^[\x00-\x7F]+$/.test(a.question)?'en-IN':lang||navigator.language
          speech.onerror=()=>inform('Question playback unavailable for this voice.')
          speechSynthesis.speak(speech)
        }}><Volume2 size={16}/> Listen to question</button>}
        <label className="form-label">Answer {i+1}<textarea style={inputStyle} rows={3} maxLength={4000} placeholder="Type your answer here…" disabled={locked||a.unknown} value={a.answer} onChange={e=>update(i,{answer:e.target.value})}/></label>
        <div style={actions}>
          {active===i?<button className="btn btn-dark" onClick={()=>recorder.current?.stop()}>Stop recording</button>:
            <button className="btn btn-outline" disabled={!permission||locked||a.unknown} onClick={()=>voice(i)}><Mic size={15}/> Record answer</button>}
          <label><input type="checkbox" disabled={locked} checked={a.unknown} onChange={e=>update(i,{unknown:e.target.checked})}/> I don't know</label>
        </div>
      </>}
    </section>)}
    {changes&&<section className="panel"><h2>Proposed changes</h2>
      <p>Only the lines below will change. Clear a suggestion to leave the existing record as it is. Unanswered questions stay open.</p>
      {changes.map((c,i)=><div key={i}>
        <label className="form-label">Update section {i+1}<select value={c.section} onChange={e=>preview(changes.map((v,j)=>i===j?{...v,section:e.target.value,replace:-1}:v))}>
          {[...new Set([...Object.keys(groups),c.section,'Contributor notes'])].map(k=><option key={k}>{k}</option>)}
        </select></label>
        {groups[c.section]?.length>0&&<label className="form-label">Placement {i+1}<select value={c.replace} onChange={e=>preview(changes.map((v,j)=>i===j?{...v,replace:Number(e.target.value)}:v))}>
          <option value={-1}>Add a new line</option>
          {groups[c.section].map((line,k)=><option key={k} value={k} disabled={changes.some((other,j)=>j!==i&&other.section===c.section&&other.replace===k)}>Replace · {line}</option>)}
        </select></label>}
        {c.replace>=0&&<p>Previously · {groups[c.section]?.[c.replace]}</p>}
        <label className="form-label">{c.section}<textarea style={inputStyle} rows={2} value={c.point} onChange={e=>preview(changes.map((v,j)=>j===i?{...v,point:e.target.value}:v))}/></label>
      </div>)}
    </section>}
    <p role="status">{busy||notice}</p>
    {job&&<TranscriptionProgress job={job}/>}
    {busy&&controller.current&&<button className="btn btn-outline" onClick={()=>controller.current?.abort()}>Stop waiting</button>}
    <div style={actions}>{changes?<><button className="btn btn-outline" disabled={locked} onClick={()=>preview(undefined)}>Edit answers</button>
      <button className="btn btn-dark" disabled={locked} onClick={submit}>Resubmit for verification</button></>:<>
      <button className="btn btn-outline" disabled={locked} onClick={back}>Back to My knowledge</button>
      <button className="btn btn-outline" disabled={locked} onClick={saveDraft}>Save draft</button>
      <button className="btn btn-dark" disabled={locked||answered!==answers.length} onClick={prepare}>Review answers</button></>}</div>
  </div>
}
