import {useEffect,useState} from 'react'

type Progress={stage:string,total:number,processed:number,language?:string}
const clock=(seconds:number)=>Math.floor(seconds/60)+':'+String(Math.floor(seconds%60)).padStart(2,'0')

export default function TranscriptionProgress({job}:{job:string}){
  const [info,setInfo]=useState<Progress>({stage:'Sending audio',total:0,processed:0})
  const [elapsed,tick]=useState(0)
  const [offline,warn]=useState(false)
  useEffect(()=>{
    const controller=new AbortController()
    const start=Date.now()
    const timer=window.setInterval(()=>tick(Math.floor((Date.now()-start)/1000)),1000)
    let next:number
    async function poll(){
      try{
        const res=await fetch('/api/transcribe/progress/'+job,{cache:'no-store',signal:controller.signal})
        if(res.ok){
          setInfo(await res.json())
          warn(false)
        }else if(res.status!==404||Date.now()-start>5000)warn(true)
      }catch{
        if(!controller.signal.aborted)warn(true)
      }finally{
        if(!controller.signal.aborted)next=window.setTimeout(poll,1000)
      }
    }
    next=window.setTimeout(poll,300)
    return ()=>{controller.abort();window.clearTimeout(next);window.clearInterval(timer)}
  },[job])
  const percent=info.total?Math.min(99,Math.floor(100*info.processed/info.total)):0
  return <div className="modal-copy">
    <div className="section-kicker">WHISPER LARGE V3 TURBO</div>
    <p role="status">{offline?'Progress unavailable · Still waiting for transcription':info.stage}
      {info.language?' · '+info.language.toUpperCase():''}</p>
    <progress aria-label="Audio processed" style={{width:'100%',accentColor:'#244638'}}
      max={100} value={info.total?percent:undefined}/>
    <div>{info.total>0&&<b>{clock(info.processed)} / {clock(info.total)} audio · {percent}%</b>}</div>
    <small>{clock(elapsed)} elapsed · Updates after each segment</small>
  </div>
}
