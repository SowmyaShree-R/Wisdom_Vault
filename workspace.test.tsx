// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import {openDB} from 'idb'
import {beforeEach,afterEach,expect,test,vi} from 'vitest'
import {cleanup,render,screen,fireEvent,waitFor} from '@testing-library/react'
import {MemoryRouter} from 'react-router-dom'
import App from './src/App'

const analysis={overview:'We use indigo.',category:'Dyeing',groups:{Process:['We use indigo.']},checks:[],similar:[],gaps:[{topic:'History',question:'Who taught you?'}]}
beforeEach(async()=>{
  sessionStorage.setItem('demo-admin','yes')
  localStorage.clear()
  const db=await openDB('wisdomvault-presentation',1,{upgrade(db){db.createObjectStore('entries',{keyPath:'id'})}})
  await db.clear('entries')
  const id=Date.now()-5000
  await db.put('entries',{id,body:'We use indigo.',title:'River dyes',author:'Maya',state:'Approved',approved:id+1,analysis,transcript:{text:'We use indigo.',language:'en',review:false,segments:[{start:0,end:2,text:'We use indigo.'}]}})
  await db.put('entries',{id:id-1000,title:'Lake colours',author:'Ali',body:'Another practice',state:'In review',analysis})
  db.close()
})
afterEach(()=>{cleanup();vi.restoreAllMocks();vi.unstubAllGlobals()})
function open(path:string){render(<MemoryRouter initialEntries={[path]}><App/></MemoryRouter>)}
async function tab(name:string){fireEvent.click(await screen.findByText(name,{selector:'span'}))}
test('dashboard, graph, categories, people, analytics, filtered repository and interview', async()=>{
  open('/app')
  await screen.findByText('Recent activity')
  await tab('Knowledge graph')
  await screen.findByRole('button',{name:'Lake colours'})
  fireEvent.click(screen.getByRole('button',{name:'Lake colours'}))
  fireEvent.click(screen.getByText('Open record'))
  await screen.findByText('Lake colours',{selector:'h3'})
  expect(screen.queryByText('River dyes')).toBeNull()
  await tab('Categories')
  fireEvent.click(await screen.findByText('Dyeing'))
  await screen.findByText('Lake colours',{selector:'h3'})
  fireEvent.change(screen.getByLabelText('Record status'),{target:{value:'Approved'}})
  expect(screen.queryByText('Lake colours')).toBeNull()
  await tab('Users')
  fireEvent.click(await screen.findByText('Maya'))
  await screen.findByText('River dyes',{selector:'h3'})
  expect(screen.queryByText('Lake colours')).toBeNull()
  await tab('Analytics')
  fireEvent.click(await screen.findByRole('button',{name:'Language'}))
  fireEvent.click(await screen.findByText('English'))
  await screen.findByText('River dyes',{selector:'h3'})
  expect(screen.queryByText('Lake colours')).toBeNull()
  await tab('Interviews')
  await screen.findByText('Timestamped transcript')
  expect(screen.queryByText('Lake colours')).toBeNull()
})
test('analysis preview is logged and clarification withdraws publication',async()=>{
  vi.stubGlobal('fetch',vi.fn(async()=>new Response(JSON.stringify(analysis))))
  open('/agents')
  fireEvent.click(await screen.findByText('Run analysis'))
  await screen.findByText('Analysis preview')
  await tab('Agent activity')
  await screen.findByText('Analysis preview completed',{selector:'span'})
  await tab('Knowledge gaps')

  fireEvent.click((await screen.findAllByText('Request clarification'))[0])
  fireEvent.click(screen.getByText('Send questions'))
  await screen.findByText(/Reviewer feedback/)
  fireEvent.click(screen.getByText('User Dashboard'))
  await tab('Explore knowledge')
  await screen.findByText('Approved contributions will appear here.')
  await tab('My knowledge')
  fireEvent.click(await screen.findByText('Answer questions'))
  expect(screen.getByLabelText('Answer 1')).toHaveProperty('value','')
})
test('settings persist in both workspaces, and search only exposes approved records',async()=>{
  open('/settings')
  fireEvent.change(await screen.findByLabelText('Workspace name'),{target:{value:'Craft archive'}})
  fireEvent.click(screen.getByText('Save changes'))
  await screen.findByText('Craft archive')
  fireEvent.click(screen.getByText('User Dashboard'))
  await tab('Settings')
  fireEvent.change(await screen.findByLabelText('Contributor name'),{target:{value:'Ravi'}})
  fireEvent.change(screen.getByLabelText('Default spoken language'),{target:{value:'ta'}})
  fireEvent.click(screen.getByText('Save changes'))
  await screen.findByText('Ravi')
  await tab('Home')
  await screen.findByText('River dyes')
  fireEvent.click(screen.getByText('Search knowledge'))
  await screen.findByText('River dyes')
  expect(screen.queryByText('Lake colours')).toBeNull()
  fireEvent.change(screen.getByPlaceholderText('Search approved contributions'),{target:{value:'no match'}})
  await waitFor(()=>expect(screen.queryByText('River dyes')).toBeNull())
})


test('gallery subjects filter samples independently of live records',async()=>{
  open('/samples')
  fireEvent.click(await screen.findByText('Natural dyeing',{selector:'b'}))
  await screen.findByText('The indigo vat, kept alive')
  expect(screen.queryByText('River dyes')).toBeNull()
  expect(screen.getByText(/Showing 1 of 6 records/)).toBeTruthy()
})

test('review separates source and draft, and gaps show questions only',async()=>{
  const data={...analysis,engine:'Qwen3 4B',overview:'A blue dye technique.',groups:{Materials:['Indigo leaves'],Process:['Prepare the vat.']}}
  vi.stubGlobal('fetch',vi.fn(async()=>new Response(JSON.stringify(data))))
  open('/verification')
  await screen.findByText('Another practice')
  fireEvent.click(screen.getByText('Generate summary preview'))
  await screen.findByText('Summary preview')
  expect((screen.getByText('Approve') as HTMLButtonElement).disabled).toBe(true)
  fireEvent.change(screen.getByLabelText('Overview'),{target:{value:'A revised blue dye technique.'}})
  fireEvent.click(screen.getByText('Use this summary'))
  await screen.findByText('A revised blue dye technique.')
  await tab('Knowledge gaps')
  await screen.findAllByText('Who taught you?')
  expect(screen.queryByText('Another practice')).toBeNull()
  expect(screen.queryByText('Indigo leaves')).toBeNull()
  expect(screen.queryByText('A revised blue dye technique.')).toBeNull()
})

test('existing Coconut Art request preserves original account and saved answers through review',async()=>{
  const db=await openDB('wisdomvault-presentation',1)
  await db.clear('entries')
  const source='My grandfather taught me to make coconut bowls.'
  await db.put('entries',{id:50,title:'Coconut Art',state:'Needs clarification',body:source,
    note:'Which carving tool? What shell thickness? What weather?',
    transcript:{text:source,language:'en',review:false,segments:[]},
    analysis:{...analysis,engine:'Qwen',groups:{Tools:['Carving tool'],Process:['Dry in sunlight.']},gaps:[]}})
  sessionStorage.setItem('demo-admin','no')
  vi.stubGlobal('fetch',vi.fn(async()=>new Response(JSON.stringify({changes:[
    {section:'Tools',replace:0,point:'Small hand chisel'},{section:'Materials',replace:-1,point:'Thick coconut shells'}]}))))
  open('/contributions')
  fireEvent.click(await screen.findByText('Answer questions'))
  fireEvent.change(screen.getByLabelText('Answer 1'),{target:{value:'A small hand chisel.'}})
  fireEvent.click(screen.getByText('Save draft'))
  await screen.findByText('Draft saved in this browser.')
  fireEvent.click(screen.getByText('Back to My knowledge'))
  fireEvent.click(await screen.findByText('Answer questions'))
  expect(screen.getByLabelText('Answer 1')).toHaveProperty('value','A small hand chisel.')
  fireEvent.change(screen.getByLabelText('Answer 2'),{target:{value:'Thick coconut shells.'}})
  fireEvent.click(screen.getAllByLabelText("I don't know")[2])
  fireEvent.click(screen.getByText('Review answers'))
  fireEvent.click(await screen.findByText('Resubmit for verification'))
  await screen.findByText('Edit and resubmit')
  const entry=await db.get('entries',50)
  expect(entry.state).toBe('In review')
  expect(entry.body).toBe(source)
  expect(entry.transcript.text).toBe(source)
  expect(entry.analysis.groups.Tools).toEqual(['Small hand chisel'])
  expect(entry.analysis.groups.Process).toEqual(['Dry in sunlight.'])
  expect(entry.analysis.gaps[0].question).toBe('What weather?')
  expect(entry.draftAnswers).toBeUndefined()
  db.close()
  fireEvent.click(screen.getByText('Admin Dashboard'))
  await tab('Verification queue')
  await screen.findByText(/Previously · Carving tool/)
  expect(screen.getByText('A small hand chisel.')).toBeTruthy()
  fireEvent.click(screen.getByText('Approve'))
  await screen.findByText('No submissions awaiting review.')
})

test('microphone response uses Turbo and existing local analysis fallback',async()=>{
  const db=await openDB('wisdomvault-presentation',1)
  await db.clear('entries')
  await db.put('entries',{id:99,title:'Coconut bowl',body:'We carve.',state:'Needs clarification',note:'Which tool?',analysis:{...analysis,engine:'Qwen',groups:{Tools:['Carving tool']}}})
  sessionStorage.setItem('demo-admin','no')
  const stop=vi.fn()
  const track={stop}
  const stream={getTracks:()=>[track]}
  vi.stubGlobal('navigator',Object.assign(Object.create(navigator),{mediaDevices:{getUserMedia:async()=>stream}}))
  vi.stubGlobal('MediaRecorder',class{
    stream=stream
    mimeType='audio/webm'
    start(){this.state='recording'}
    stop(){this.state='inactive';this.ondataavailable({data:new Blob(['sample'])});this.onstop()}
  })
  vi.stubGlobal('fetch',vi.fn(async(url:string)=>{
    if(url.includes('/transcribe'))return new Response(JSON.stringify({text:'A small hand chisel.'}))
    if(url.endsWith('clarify'))return new Response('{}',{status:404})
    return new Response(JSON.stringify({groups:{Tools:['Small hand chisel']}}))
  }))
  open('/contributions')
  fireEvent.click(await screen.findByText('Answer questions'))
  fireEvent.click(screen.getByLabelText(/Allow recording/))
  fireEvent.click(screen.getByText('Record answer'))
  fireEvent.click(await screen.findByText('Stop recording'))
  await screen.findByDisplayValue('A small hand chisel.')
  expect(stop).toHaveBeenCalled()
  fireEvent.click(screen.getByText('Review answers'))
  await screen.findByText('Proposed changes')
  fireEvent.change(screen.getByLabelText('Placement 1'),{target:{value:'0'}})
  fireEvent.click(screen.getByText('Resubmit for verification'))
  await screen.findByText('Edit and resubmit')
  expect((await db.get('entries',99)).analysis.groups.Tools).toEqual(['Small hand chisel'])
  db.close()
})

