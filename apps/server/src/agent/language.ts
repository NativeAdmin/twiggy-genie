import { command } from './policy.js'

const numberWords:Record<string,number>={
  ek:1,do:2,teen:3,chaar:4,char:4,paanch:5,panch:5,chhe:6,saat:7,aath:8,nau:9,das:10,
  एक:1,दो:2,तीन:3,चार:4,पाँच:5,छह:6,सात:7,आठ:8,नौ:9,दस:10,
}
const aliases=[
  [/मू[ँं]?गफली|moongfali|mungfali/g,'peanut'],[/दूध|डेयरी|doodh|dudh/g,'dairy'],
  [/अं[डड़][ेा]|अण्ड[ेा]|\band[ae]\b/g,'egg'],[/सोया|सोय|soya\b/g,'soy'],[/ग्लूटेन/g,'gluten'],
  [/शेलफिश|झींगा|jhinga/g,'shellfish'],[/ट्री नट्स|काजू|बादाम|kaju|badam/g,'tree_nut'],
  [/मांसाहारी|माँसाहारी|नॉन[ -]?वेज(?:िटेरियन)?|\bma+nsa?ha?ri\b/g,'nonveg'],
  [/चिकन|मुर्गा|मुर्गी|\bmurg[ahi]?\b/g,'chicken'],[/मांस|माँस|मीट|\bmaans\b/g,'meat'],
  [/शाकाहारी|वेज(?:िटेरियन)?|\bsha+ka+ha+ri\b/g,'veg'],[/जैन/g,'jain'],
  [/नहीं|नही|\b(?:nahi|nahin|nhi|mat)\b/g,'nahi'],[/बिना|\bbina\b/g,'without'],
  [/कम|\bkam\b/g,'less'],[/तीख[ाीे]|\b(?:teekh[aei]|tikh[aei]|mirch)\b/g,'spicy'],
  [/मिनट/g,'minutes'],[/रुपये|रुपए|rupaye|rupay|rupees/g,'rs'],
  [/के अंदर|के अन्दर|से कम|तक/g,'ke andar'],
] as const

export function language(raw:string){
  const hindi=/[\u0900-\u097f]/.test(raw)
  const original=command(raw).replace(/[०-९]/g,d=>String(d.charCodeAt(0)-2406)).replace(/।$/,'').trim()
    .replace(/\bnon[\s-]*veg(?:etarian)?\b/g,'nonveg')
  const local=hindi||/\b(kuch|dikhao|chahiye|nahi|nahin|nhi|bina|kar[o]?|khana|mera|meri|andar|isko|hatao|jodo|kam|teekha|tikha|mat|kaisa|hai|tak|daalo)\b/.test(original)
  let text=original.replace(/\b(?:teekh[aei]|tikh[aei])\b/g,'spicy')
  if(local||/\b(?:anda|ande|maans|ma+nsa?ha?ri|sha+ka+ha+ri|murg[ahi]?)\b/.test(original)){
    for(const [pattern,value] of aliases)text=text.replace(pattern,' '+value+' ')
    text=text.replace(/\s+/g,' ').trim()
      .replace(/(\d+(?:\.\d+)?)\s*(?:rs\.? )?(?:ke andar|se (?:kam|less)|tak|से less)/g,'under $1')
      .replace(/(?:non[ -]?veg|meat|chicken)\s+nahi/g,'veg')
      .replace(/nahi spicy|spicy nahi/g,'not spicy')
    if(/\bnahi\b/.test(text)||/मत|एलर्जी|allerg|free\b/.test(text)){
      const excluded=text.match(/\b(?:peanuts?|tree[ _-]?nuts?|dairy|milk|gluten|soy|eggs?|shellfish)\b/g)
      if(excluded)text+=' without '+excluded.map(a=>a==='milk'?'dairy':a).join(', ')
    }
  }
  // Translate only complete cart commands. Approval is always checked on the raw message.
  let edit:string|undefined
  const set=/^(?:isko|ise|इसको|इसे|quantity)\s+(\S+)\s+(?:kar do|karo|कर दो|करो)$/.exec(original)
  if(set){
    const n=numberWords[set[1]!]??Number(set[1])
    if(Number.isInteger(n))edit='set it '+n
  }
  const item=/^(pehla|पहला|dusra|doosra|दूसरा|teesra|तीसरा|d\d{4})(?: item)? (?:cart mein |cart se |कार्ट में |कार्ट से )?(daalo|jodo|add karo|डालो|जोड़ो|hatao|hata do|हटाओ)$/.exec(original)
  if(item){
    const target=/^d\d/.test(item[1]!)?item[1]:/pehla|पहला/.test(item[1]!)?'first':/dusra|doosra|दूसरा/.test(item[1]!)?'second':'third'
    edit=(/^hat|हटा/.test(item[2]!)?'remove ':'add ')+target
  }
  if(/^(?:cart|कार्ट) (?:khali karo|खाली करो)$/.test(original))edit='clear cart'
  const show=/^(?:mera |मेरा )?(?:usual|हमेशा वाला)(?: order| ऑर्डर)? (?:dikhao|दिखाओ)$/.test(original)
  const usual=/^(?:mera usual order karo|मेरा हमेशा वाला ऑर्डर करो)$/.test(original)
  const similar=/^(?:pichli baar jaisa|पिछली बार जैसा)(?: kuch| कुछ)? (?:dikhao|दिखाओ)$/.test(original)
  return {local,hindi,text,edit,show,s:edit??(usual?'order my usual':similar?'something like my last order':text)}
}

const ist=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Kolkata',hour:'2-digit',hourCycle:'h23'})
export function mealTime(now:Date){
  const hour=Number(ist.format(now))
  return hour<5||hour>=23?'late night':hour<11?'breakfast':hour<15?'lunch':hour<18?'snacks':'dinner'
}
// Only rank already eligible menu results. These are taste heuristics, not catalog metadata.
const preferences={
  breakfast:/idli|dosa|upma|poha|paratha|toast|vada/i,
  lunch:/rice|thali|dal|biryani|bowl/i,
  snacks:/chaat|roll|samosa|puff|sandwich|fries/i,
  dinner:/curry|roti|naan|masala|biryani/i,
  'late night':/wrap|roll|sandwich|noodles/i,
}
export function timeRank(name:string,time:keyof typeof preferences){
  return Number(preferences[time].test(name))
}
