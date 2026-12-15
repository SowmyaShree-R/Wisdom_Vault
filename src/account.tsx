import {useEffect,useState} from 'react'
import {Link,useNavigate} from 'react-router-dom'

export type User={name:string, admin:boolean}
type Draft={id:number,body:string}
export async function api<T>(path:string,data?:object):Promise<T>{
  const response=await fetch('/api/'+path,{
    method:data?'POST':'GET',headers:{'Content-Type':'application/json'},
    body:JSON.stringify(data)
  })
  const result=await response.json().catch(()=>null)
  if(!response.ok) throw Error(typeof result?.detail==='string'?result.detail:'Service unavailable. Please try again.')
  return result
}

export function Login({done}:{done:(user:User)=>void}){
  const [register,toggle]=useState(false)
  const [error,report]=useState('')
  const [busy,setBusy]=useState(false)
  return <form className="modal" style={{margin:'auto'}} onSubmit={async e=>{
    e.preventDefault()
    setBusy(true)
    try{done(await api<User>(register?'register':'login',Object.fromEntries(new FormData(e.currentTarget))))}
    catch(e){report((e as Error).message)}
    finally{setBusy(false)}
  }}>
    <div className="section-kicker">WISDOMVAULT</div>
    <h2>{register?'Create account':'Sign in'}</h2>
    <label className="form-label">Username<input name="name" autoComplete="username" required pattern="[a-zA-Z0-9_]{3,32}" title="3–32 letters, numbers or underscores"/></label>
    <label className="form-label">Password<input name="password" type="password" autoComplete={register?'new-password':'current-password'} required minLength={10} maxLength={128} placeholder="At least 10 characters"/></label>
    <p role="alert">{error}</p>
    <div className="modal-actions"><button type="button" className="btn btn-outline" onClick={()=>{toggle(!register);report('')}}>{register?'Sign in':'Create account'}</button>
    <button disabled={busy} className="btn btn-dark">Continue</button></div>
  </form>
}

export function Share(){
  const [body,setBody]=useState('')
  const [busy,setBusy]=useState(false)
  const [error,report]=useState('')
  const navigate=useNavigate()
  return <form className="modal" style={{margin:'auto'}} onSubmit={async e=>{
    e.preventDefault()
    setBusy(true)
    try{await api('drafts',{body});navigate('/contributions')}
    catch(e){report((e as Error).message);setBusy(false)}
  }}>
    <div className="section-kicker">SHARE KNOWLEDGE</div>
    <h2>What would you like to teach?</h2>
    <p className="modal-copy">Describe a practice in your own words. This draft stays private.</p>
    <textarea style={{width:'100%',font:'inherit',color:'inherit',background:'inherit',padding:12,borderRadius:10}} aria-label="Your knowledge" rows={8} value={body} maxLength={20000} onChange={e=>setBody(e.target.value)}/>
    <p role="alert">{error}</p>
    <div className="modal-actions"><button disabled={busy||!body.trim()} className="btn btn-dark">Save private draft</button></div>
  </form>
}

export function Mine(){
  const [items,update]=useState<Draft[]>()
  const [error,report]=useState('')
  useEffect(()=>{api<Draft[]>('drafts').then(update).catch(e=>report(e.message))},[])
  return <><div className="page-head"><h1>My knowledge</h1><Link className="btn btn-dark" to="/share">Share knowledge</Link></div>
    {error || (!items?'Loading…':!items.length?'Your private drafts will appear here.':items.map(d=>
      <article className="record-card" key={d.id}><div className="record-card-body"><div className="section-kicker">PRIVATE DRAFT</div>
      <p style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{d.body}</p></div></article>))}
  </>
}

export function UsersList(){
  const [users,setUsers]=useState<User[]>([])
  const [error,report]=useState('')
  useEffect(()=>{api<User[]>('admin/users').then(setUsers).catch(e=>report(e.message))},[])
  return <><div className="page-head"><h1>Users</h1></div>{error}
    {users.map(u=><div className="repository-row" key={u.name}>{u.name} · {u.admin?'Administrator':'Contributor'}</div>)}</>
}
