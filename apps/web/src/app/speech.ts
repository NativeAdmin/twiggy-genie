type VoiceInfo=Pick<SpeechSynthesisVoice,'lang'|'name'|'default'>
export function chooseVoice<T extends VoiceInfo>(voices:T[],locale:string){
  const tag=locale.toLowerCase()
  const language=tag.split('-')[0]
  function score(v:T){
    const lang=v.lang.toLowerCase().replace('_','-')
    if(lang.split('-')[0]!==language)return -1
    return (lang===tag?6:0)+(/natural|enhanced|neural|premium/i.test(v.name)?8:0)+(v.default?1:0)
  }
  return voices.filter(v=>score(v)>=0).sort((a,b)=>score(b)-score(a))[0]
}

export function spokenText(reply:string,locale:string){
  const hindi=locale==='hi-IN'
  return reply.replace(/\x60\x60\x60[\s\S]*?\x60\x60\x60/g,' ')
    .replace(/^\s*(?:tool(?: trace| call)?|trace|requestId|confirmationId)\s*:.*$/gim,'')
    .replace(/\[([^\]]+)\]\([^)]+\)/g,'$1').replace(/https?:\/\/\S+/g,'')
    .replace(/^\s*(?:#{1,6}|[-*>•])\s+/gm,'').replace(/[*_\x60~|]/g,' ')
    .replace(/(?:₹|INR\b)\s*(\d+(?:,\d{2,3})*)(?:\.(\d{1,2}))?/gi,(_,n:string,f?:string)=>{
      const amount=n.replaceAll(',','')
      const coins=Number(f?.padEnd(2,'0')??0)
      return amount+(hindi?' रुपये':amount==='1'?' rupee':' rupees')+
        (coins?(hindi?' और ':' and ')+coins+(hindi?' पैसे':' paise'):'')
    })
    .replace(/[ \t]+/g,' ').trim().replace(/([^\n.!?।:])\s*\n+/g,'$1. ').replace(/\s+/g,' ')
}
