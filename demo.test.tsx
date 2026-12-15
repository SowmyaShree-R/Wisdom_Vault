// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import {test,expect} from 'vitest'
import {render,screen,fireEvent} from '@testing-library/react'
import {MemoryRouter} from 'react-router-dom'
import App from './src/App'

test('contributor submits, admin reviews, approved record reaches Explore',async()=>{
  render(<MemoryRouter initialEntries={['/share']}><App/></MemoryRouter>)
  fireEvent.click(await screen.findByRole('checkbox'))
  fireEvent.change(screen.getByRole('textbox',{name:/Title/}),{target:{value:'Blue clay demo'}})
  fireEvent.change(screen.getByRole('textbox',{name:/Review the transcript/}),{target:{value:'We select clay from the riverbank.'}})
  vi.stubGlobal('fetch',vi.fn(async()=>new Response(JSON.stringify({
    overview:'We select clay from the riverbank.',category:'Pottery',groups:{Process:['We select clay from the riverbank.']},
    checks:[],similar:[],gaps:[{topic:'Completion cues',question:'How do you know it is ready?'}]
  }))))
  fireEvent.click(screen.getByText('Generate knowledge record'))
  await screen.findByText('Review your record')
  fireEvent.click(screen.getByText('Submit for review'))
  expect(await screen.findByText('Blue clay demo')).toBeTruthy()
  fireEvent.click(screen.getByText('Explore knowledge'))
  expect(screen.queryByText('Blue clay demo')).toBeNull()
  fireEvent.click(screen.getByText('Admin Dashboard'))
  expect(screen.queryByText('My contributions')).toBeNull()
  expect(screen.queryByText('Explore knowledge')).toBeNull()
  fireEvent.click(screen.getByText('Knowledge gaps',{selector:'span'}))
  await screen.findByText('How do you know it is ready?')
  fireEvent.click(screen.getByText('Verification queue',{selector:'span'}))
  fireEvent.click(await screen.findByText('Approve'))
  await screen.findByText('No submissions awaiting review.')
  fireEvent.click(screen.getByText('User Dashboard'))
  fireEvent.click(screen.getByText('Explore knowledge',{selector:'span'}))
  expect(await screen.findByText('Blue clay demo')).toBeTruthy()
})

import {vi,afterEach} from 'vitest'
import {cleanup} from '@testing-library/react'
import {Capture} from './src/demo'
afterEach(()=>{cleanup();vi.unstubAllGlobals()})

test('tab capture records only audio and releases both tracks',async()=>{
  const sound={stop:vi.fn()},picture={stop:vi.fn()}
  const source={getTracks:()=>[sound,picture],getAudioTracks:()=>[sound]}
  Object.defineProperty(navigator,'mediaDevices',{configurable:true,value:{getDisplayMedia:async()=>source}})
  let recorded
  vi.stubGlobal('MediaStream',class{constructor(tracks){recorded=tracks}})
  vi.stubGlobal('MediaRecorder',class{
    start(){this.state='recording'}
    stop(){this.state='inactive';this.onstop()}
  })
  render(<MemoryRouter><Capture/></MemoryRouter>)
  fireEvent.click(screen.getByRole('checkbox'))
  fireEvent.click(screen.getByText('Tab audio'))
  fireEvent.click(await screen.findByText('Stop recording'))
  expect(recorded).toEqual([sound])
  expect(sound.stop).toHaveBeenCalled()
  expect(picture.stop).toHaveBeenCalled()
})

test('Large V3 sends the clip locally, detects language and keeps editable text separate',async()=>{
  const fetchSpeech=vi.fn(async()=>new Response(JSON.stringify({
    text:'A painted book.',language:'en',review:true,
    segments:[{start:0,end:2,text:'A painted book.',uncertain:true}]
  })))
  vi.stubGlobal('fetch',fetchSpeech)
  const makeURL=URL.createObjectURL
  const revoke=URL.revokeObjectURL
  URL.createObjectURL=()=> 'blob:test'
  URL.revokeObjectURL=()=>{}
  try{
    render(<MemoryRouter><Capture/></MemoryRouter>)
    fireEvent.click(screen.getByRole('checkbox'))
    const clip=new File(['test'],'voice.wav',{type:'audio/wav'})
    fireEvent.change(screen.getByLabelText('Or upload audio'),{target:{files:[clip]}})
    fetchSpeech.mockImplementationOnce(async()=>new Response(JSON.stringify({language:'en',samples:3})))
    fireEvent.click(screen.getByText('Detect language'))
    fireEvent.click(await screen.findByText('Transcribe in English'))
    await screen.findByText(/Whisper Large V3 · English/)
    expect(fetchSpeech).toHaveBeenCalledWith('/api/transcribe?language=en',expect.objectContaining({body:clip}))
    expect(screen.getByText(/Possible repetition/)).toBeTruthy()
    const editor=screen.getByLabelText(/Review the transcript/)
    fireEvent.change(editor,{target:{value:'Corrected words'}})
    expect(screen.getByText(/A painted book\./)).toBeTruthy()
  }finally{
    URL.createObjectURL=makeURL
    URL.revokeObjectURL=revoke
  }
})

test('a saved transcript can generate a draft before confirming permission to share',async()=>{
  const text='I paint the edges of old books.'
  vi.stubGlobal('fetch',vi.fn(async()=>new Response(JSON.stringify({
    overview:text,category:'Painting',groups:{Process:[text]},checks:[],similar:[],gaps:[]
  }))))
  render(<MemoryRouter><Capture existing={{id:12,title:'Fore-Edge Painting',body:text,state:'In review'}}/></MemoryRouter>)
  const generate=screen.getByText('Generate knowledge record') as HTMLButtonElement
  expect(generate.disabled).toBe(false)
  fireEvent.click(generate)
  const submit=await screen.findByText('Submit for review') as HTMLButtonElement
  expect(submit.disabled).toBe(true)
  fireEvent.click(screen.getByRole('checkbox'))
  expect(submit.disabled).toBe(false)
})

import TranscriptionProgress from './src/TranscriptionProgress'

test('progress displays the audio position reported by Whisper',async()=>{
  const get=vi.fn(async()=>new Response(JSON.stringify({
    stage:'Transcribing',language:'ta',total:240,processed:90
  })))
  vi.stubGlobal('fetch',get)
  render(<TranscriptionProgress job="demo-progress"/>)
  await screen.findByText('1:30 / 4:00 audio · 37%')
  expect(screen.getByRole('progressbar').getAttribute('value')).toBe('37')
  expect(screen.getByRole('status').textContent).toContain('TA')
  expect(get).toHaveBeenCalledWith('/api/transcribe/progress/demo-progress',expect.anything())
})

test('a Tamil loop cannot silently enter knowledge extraction',async()=>{
  const fetchModel=vi.fn()
  vi.stubGlobal('fetch',fetchModel)
  render(<MemoryRouter><Capture/></MemoryRouter>)
  fireEvent.change(screen.getByLabelText(/Review the transcript/),{target:{value:'குழுவின் '.repeat(12)}})
  fireEvent.click(screen.getByText('Generate knowledge record'))
  await screen.findByText(/Repeated speech detected/)
  expect(fetchModel).not.toHaveBeenCalled()
})

test('Kannada selection overrides English suggestion and preserves original with translation',async()=>{
  const source='ಸೂಜಿಗೆ ದಾರ ಹಾಕಿ.'
  const translated='Thread the needle.'
  const request=vi.fn(async(url:string)=>{
    if(url.endsWith('detect'))return new Response(JSON.stringify({language:'en',samples:3,uncertain:true}))
    if(url.endsWith('language=kn'))return new Response(JSON.stringify({language:'kn',text:source,segments:[{text:source,start:0,end:3}]}))
    if(url.endsWith('/translate'))return new Response(JSON.stringify({text:translated}))
    return new Response(JSON.stringify({overview:translated,title:'Embroidery',groups:{},gaps:[],similar:[],checks:[],category:'Textiles'}))
  })
  vi.stubGlobal('fetch',request)
  vi.spyOn(URL,'createObjectURL').mockReturnValue('blob:clip')
  vi.spyOn(URL,'revokeObjectURL').mockImplementation(()=>{})
  try{
    render(<MemoryRouter><Capture/></MemoryRouter>)
    fireEvent.click(screen.getByRole('checkbox'))
    fireEvent.change(screen.getByLabelText('Or upload audio'),{target:{files:[new File(['a'],'voice.wav',{type:'audio/wav'})]}})
    fireEvent.click(screen.getByText('Detect language'))
    await screen.findByText('Transcribe in English')
    expect(request).toHaveBeenCalledTimes(1)
    fireEvent.change(screen.getByLabelText('Spoken language'),{target:{value:'kn'}})
    fireEvent.click(screen.getByText('Transcribe in Kannada'))
    fireEvent.click(await screen.findByText('Translate to English'))
    await screen.findByDisplayValue(translated)
    expect(screen.getByLabelText(/Review the transcript/)).toHaveProperty('value',source)
    fireEvent.click(screen.getByText('Generate knowledge record'))
    await screen.findByText('Review your record')
    expect(JSON.parse(request.mock.calls.at(-1)[1].body).text).toBe(translated)
  }finally{vi.restoreAllMocks()}
})
