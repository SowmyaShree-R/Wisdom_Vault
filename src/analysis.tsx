import {useEffect} from 'react'

export type Analysis={
  title?:string
  engine?:string
  evidence?:Record<string,string>
  overview:string
  category:string
  groups:Record<string,string[]>
  gaps:{topic:string,question:string}[]
  checks:string[]
  similar:number[]
}

export async function extract(text:string,previous:{title:string,body:string}[],signal?:AbortSignal){
  const response=await fetch('/api/analyze',{
    method:'POST',headers:{'Content-Type':'application/json','X-Vault-Analysis':'1'},
    body:JSON.stringify({text,previous:previous.map(p=>p.body.slice(0,600))}),signal
  })
  if(!response.ok)throw Error(response.status===422?'Use up to 30,000 characters and 400 sentences.':'Could not finish the local summary. Check knowledge.py and the model installation, then retry.')
  const data:Analysis=await response.json()
  for(const i of data.similar)data.checks.push('Possible related record · '+previous[i].title)
  return data
}

export function Questions({data}:{data:Analysis}){
  return data.gaps.length?<ul>{data.gaps.map((g,i)=><li key={i}><b>{g.topic}</b><p>{g.question}</p></li>)}</ul>:<p>No follow-up questions suggested.</p>
}

export function Summary({data,edit,publicView=false,language,compact=false}:{data:Analysis,edit?:(a:Analysis)=>void,publicView?:boolean,language?:string,compact?:boolean}){
  useEffect(()=>()=>{if(edit)window.speechSynthesis?.cancel()},[!!edit])
  const fieldStyle={width:'100%',font:'inherit',padding:10,color:'inherit',background:'inherit',resize:'vertical' as const}
  return <div style={{overflowWrap:'anywhere'}}>
    {edit?<><label className="form-label">Suggested category<input value={data.category} onChange={e=>edit({...data,category:e.target.value})}/></label>
      <label className="form-label">Overview<textarea rows={4} style={fieldStyle} value={data.overview} onChange={e=>edit({...data,overview:e.target.value})}/></label>
    </>:compact?null:<><div className="section-kicker">{data.category}</div><p className="modal-copy">{data.overview}</p></>}
    {edit&&window.speechSynthesis&&<button className="btn btn-outline" onClick={()=>{
      speechSynthesis.cancel()
      const line=new SpeechSynthesisUtterance(data.overview)
      if(language)line.lang=language
      speechSynthesis.speak(line)
    }}>Listen to summary</button>}
    {edit&&<p className="modal-copy">Review the wording below. Use one line per item and remove any unsupported details.</p>}
    {Object.entries(data.groups).map(([topic,lines])=>{
      const List=/process|step|procedure|preparation|application|cultivation|method|sequence/i.test(topic)?'ol':'ul'
      return edit?<label key={topic} className="form-label">{topic}<textarea style={fieldStyle} rows={Math.min(12,lines.length+2)}
        value={lines.join('\n')} onChange={e=>edit({...data,groups:{...data.groups,[topic]:e.target.value.split('\n')}})}/></label>:
        <section key={topic}><h4>{topic}</h4><List>{lines.filter(Boolean).map((line,i)=><li key={i}>{line}</li>)}</List></section>
    })}
    {!publicView&&<>
      <h4>Suggested follow-up questions</h4><Questions data={data}/>
      <h4>Source checks</h4>
      <p>{data.engine?'AI draft · Confirm facts and quantities against the source.':'Earlier extract · Regenerate to get a concise summary.'}</p>
      {data.checks.map((check,i)=><p key={i}>{check}</p>)}
      {data.evidence&&<details><summary>Related source passages</summary>
        <p>Matched by topic. These passages may support only part of a section.</p>
        {Object.entries(data.evidence).map(([key,value])=><div key={key}><b>{key}</b><p>{value}</p></div>)}
      </details>}
    </>}
  </div>
}
