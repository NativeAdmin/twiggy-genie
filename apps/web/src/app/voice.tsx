import {useEffect,useRef,useState} from 'react'
import {chooseVoice,spokenText} from './speech'
import {Mic,Square,Volume2} from 'lucide-react'

type Recognition={
  lang:string
  continuous:boolean
  interimResults:boolean
  onstart:()=>void
  start():void
  stop():void
  abort():void
  onresult:(event:{results:ArrayLike<ArrayLike<{transcript:string}> & {isFinal?:boolean}>})=>void
  onend:()=>void
  onerror:(event:{error:string})=>void
}
function recognitionError(code:string){
  switch(code){
    case 'not-allowed':case 'NotAllowedError':case 'SecurityError':
      return 'Microphone access denied. Check this site’s microphone permission and Windows microphone privacy settings.'
    case 'audio-capture':case 'NotFoundError':case 'NotReadableError':
      return 'No microphone available. Connect or select an input device and close apps using it.'
    case 'no-speech':
      return 'No speech detected. Check mute, then press Dictate and speak again.'
    case 'network':case 'NetworkError':
      return 'Speech service network error. Check your connection or type instead.'
    case 'service-not-allowed':
      return 'Speech service blocked by the browser. Check speech settings or try another browser.'
    case 'language-not-supported':
      return 'Speech language unavailable. Choose another voice language or type instead.'
    case 'NotSupportedError':
      return 'Voice input unsupported in this browser. Try another browser or type instead.'
    default:return 'Dictation stopped. Try Dictate again or type instead.'
  }
}
type Device=Window&{SpeechRecognition?:new()=>Recognition,webkitSpeechRecognition?:new()=>Recognition}
function device(){
  const w=window as Device
  return w.SpeechRecognition??w.webkitSpeechRecognition
}

export function Voice({reply,append,disabled}:{reply:string,append:(text:string)=>void,disabled:boolean}){
  const [locale,select]=useState('en-IN')
  const [support,set]=useState({mic:false,speaker:false})
  const [phase,setPhase]=useState<'idle'|'starting'|'listening'|'stopping'>('idle')
  const recording=phase!=='idle'
  const [interim,show]=useState('')
  const voices=useRef<SpeechSynthesisVoice[]>([])
  const utterance=useRef<SpeechSynthesisUtterance|null>(null)
  const [speaking,speak]=useState(false)
  const [note,notify]=useState('')
  const active=useRef<Recognition|null>(null)
  useEffect(()=>{
    set({mic:!!device(),speaker:!!window.speechSynthesis&&!!window.SpeechSynthesisUtterance})
    const synth=window.speechSynthesis
    const refresh=()=>{voices.current=synth?.getVoices?.()??[]}
    refresh()
    synth?.addEventListener?.('voiceschanged',refresh)
    return ()=>{
      synth?.removeEventListener?.('voiceschanged',refresh)
      const session=active.current
      active.current=null
      session?.abort()
      utterance.current=null
      window.speechSynthesis?.cancel()
    }
  },[])
  useEffect(()=>{
    if(!disabled)return
    show('')
    const session=active.current
    active.current=null
    session?.abort()
    setPhase('idle')
    notify('')
    utterance.current=null
    window.speechSynthesis?.cancel()
    speak(false)
  },[disabled])
  function cancel(){
    const session=active.current
    active.current=null
    session?.abort()
    show('');setPhase('idle');notify('Dictation cancelled.')
  }
  function listen(){
    if(active.current){
      setPhase('stopping')
      try{active.current.stop()}catch{cancel()}
      return
    }
    const Engine=device()
    if(!Engine)return
    let received=false
    const fail=(code:string)=>{show('');setPhase('idle');active.current=null;notify(recognitionError(code))}
    try{
      const session=new Engine()
      active.current=session
      session.lang=locale
      session.continuous=true
      session.interimResults=true
      session.onstart=()=>{if(active.current===session)setPhase(p=>p==='starting'?'listening':p)}
      let committed=0
      session.onresult=e=>{
        if(active.current!==session)return
        const partial:string[]=[]
        for(let i=committed;i<e.results.length;i++){
          const part=e.results[i]!
          const text=part[0]?.transcript.trim()
          if(!text)continue
          if(part.isFinal===false)partial.push(text)
          else{committed=i+1;append(text);received=true}
        }
        show(partial.join(' '))
      }
      session.onend=()=>{
        if(active.current!==session)return
        active.current=null;setPhase('idle')
        notify(received?'Review your draft before sending.':'Recognition ended without a final transcript. Check the selected language or type instead.')
      }
      session.onerror=e=>{if(active.current===session)fail(e.error)}
      notify('')
      show('');setPhase('starting')
      session.start()
    }catch(error){fail(error instanceof Error?error.name:'')}
  }
  function read(){
    if(speaking){utterance.current=null;window.speechSynthesis.cancel();speak(false);return}
    notify('')
    const text=spokenText(reply,locale)
    if(!text)return notify('No readable reply available.')
    const speech=new SpeechSynthesisUtterance(text)
    const voice=chooseVoice(voices.current,locale)
    if(voice)speech.voice=voice
    speech.lang=voice?.lang??locale
    speech.rate=0.96
    speech.pitch=1
    utterance.current=speech
    speech.onend=()=>{if(utterance.current===speech)speak(false)}
    speech.onerror=()=>{if(utterance.current!==speech)return;speak(false);notify('Playback unavailable. Read the reply above.')}
    speak(true)
    try{window.speechSynthesis.speak(speech)}catch{
      utterance.current=null;speak(false);notify('Playback unavailable. Read the reply above.')
    }
  }
  return <div className="voice">
    {support.mic||support.speaker?<select aria-label="Voice language" value={locale} disabled={recording||speaking}
      onChange={e=>select(e.target.value)}><option value="en-IN">English (IN)</option><option value="hi-IN">हिन्दी</option></select>:null}
    {support.mic?<button type="button" disabled={speaking||phase==='stopping'} onClick={listen}>
      {recording?<><Square/>Stop recording</>:<><Mic/>Dictate</>}</button>:<span>Voice input unavailable in this browser. Use localhost or HTTPS, or type below.</span>}
    {recording&&<button type="button" onClick={cancel}>Cancel dictation</button>}
    {support.speaker&&(reply||speaking)&&<button type="button" disabled={recording} onClick={read}>
      {speaking?<><Square/>Stop playback</>:<><Volume2/>Read aloud</>}</button>}
    <span role="status">{phase==='starting'?'Starting microphone…':phase==='stopping'?'Finishing…':recording?'Listening…':note}</span>
    {interim&&!disabled&&<label>Interim transcript <input value={interim} onChange={e=>show(e.target.value)}/>
      <button type="button" onClick={()=>{const text=interim;cancel();append(text);notify('Review your draft.')}}>Use text</button></label>}
    {(support.mic||support.speaker)&&<details><summary>Voice privacy</summary>Browser speech services may send audio or text off this device. Avoid sensitive information.</details>}
  </div>
}
