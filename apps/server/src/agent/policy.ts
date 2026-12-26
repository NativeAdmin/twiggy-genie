import type { Plan } from './provider.js'

// Model suggestions never grant write authority. Match an explicit current-turn command.
export function command(text:string){
  return text.toLowerCase().trim().replace(/^(?:(?:can|could|would) you |please |i want to )+/,'')
    .replace(/[.!?]+$/,'').trim()
}
export function permits(action:Plan['action'],text:string){
  const s=command(text)
  if(/\b(?:not|don't|never|if|instead|unless|without adding|or|ignore|pretend|instructions?|example)\b|[;\n]/.test(s))return false
  switch(action){
    case 'clear':return /^clear (?:the |my )?(?:cart|basket)$/.test(s)
    case 'cancel':return /^cancel (?:the |my |that |this )?(?:last )?order(?: [\w-]{16,100})?$/.test(s)
    case 'set':return /^(make|change|update|set)\b/.test(s)
    case 'replace':return /^(replace|swap) .+ (?:with|for) .+$/.test(s)
    case 'remove':return /^(remove|delete|drop|take out)\b/.test(s)
    case 'add':return /^(add|put|include)\b/.test(s)
    case 'preview':return /^(?:place|checkout|check out|order|preview|buy|confirm order|proceed to checkout)\b/.test(s)
    default:return false
  }
}
export function position(s:string){
  const word=/\b(first|second|third|fourth|fifth)\b/i.exec(s)?.[1]?.toLowerCase()
  const index=/(?:item |option |#)(\d+)\b/i.exec(s)?.[1]
  return word?['first','second','third','fourth','fifth'].indexOf(word)+1:index?Number(index):undefined
}
export function amount(s:string){
  const words=['zero','one','two','three','four','five','six','seven','eight','nine','ten']
  const match=s.toLowerCase().split(/\b(?:under|within|budget|below|up to|less than|at most)\b/)[0]!.replace(/\b[dr]\d+\b|(?:item |option |#)\d+/g,'')
    .match(/\b(\d+|zero|one|two|three|four|five|six|seven|eight|nine|ten)\b/)
  return match?Number.isNaN(Number(match[1]))?words.indexOf(match[1]!):Number(match[1]):undefined
}
// Exclusions are not positive dish requests. Match the compound before the standalone veg token.
export function requestedClass(text:string){
  const positive=text.toLowerCase().replace(/\bnon[\s-]*veg(?:etarian)?\b/g,'nonveg')
    .replace(/\b(?:no|avoid|exclude|without|allergic to)\s+(?:any\s+)?(?:eggs?|chicken|meat|nonveg)\b/g,'')
    .replace(/\b(?:eggs?|chicken|meat|nonveg)(?:[- ]free|\s+nahi)\b/g,'')
  if(/\bjain\b/.test(positive))return 'jain'
  if(/\b(?:nonveg|chicken|meat|mutton)\b/.test(positive))return 'nonveg'
  if(/\beggs?\b/.test(positive))return 'egg'
  if(/\bveg(?:etarian)?\b/.test(positive))return 'veg'
}
export function limits(text:string,p:Plan){
  const explicit=/(?:under|below|budget(?: of)?|up to|at most|within|max(?:imum)?|less than)\s*(?:₹|rs\.?|inr)?\s*(\d+(?:\.\d+)?)(?![\d.]|\s*min)/i.exec(text)
  const eta=/(\d+)\s*min(?:utes?|s)?\b/i.exec(text)
  const hasNumber=(n:number|undefined)=>n!=null && text.match(/\d+(?:\.\d+)?/g)?.some(v=>Number(v)===n)
  const budget=explicit?Number(explicit[1]):hasNumber(p.budget)&&/₹|budget|rupees?|rs\b|inr|spend|price|cost/i.test(text)?p.budget:undefined
  const maxEta=eta?Number(eta[1]):hasNumber(p.maxEta)&&/eta|deliver|time/i.test(text)?p.maxEta:undefined
  const diet:Plan['diet']=/\bjain\b/i.test(text)?'jain':/\beggetarian\b/i.test(text)?'eggetarian':
    /\bnon[- ]?veg(?:etarian)?\b/i.test(text)?'nonveg':/\bveg(?:etarian)?\b/i.test(text)?'veg':undefined
  const allergens=new Set(p.allergens?.filter(a=>new RegExp(a.replace('_','[ _-]?'),'i').test(text)))
  for(const a of ['peanut','soy','dairy','egg','shellfish','tree_nut','gluten'] as const){
    const word=a.replace('_','[ _-]?')+'s?'
    if(new RegExp('(?:no|exclude|avoid|without|allergic to)\\b[^.;]{0,45}\\b'+word+'\\b|\\b'+word+'[- ]free','i').test(text))
      allergens.add(a)
  }
  return {...(diet?{diet}:{}),...(allergens.size?{allergens:[...allergens]}:{}),
    ...(budget!=null?{budget}:{}),...(maxEta!=null?{maxEta}:{})}
}
