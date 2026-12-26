// Interpret normalized user text before considering a model-proposed exact value.
export function heat(text:string,previous?:number,proposed?:number){
  const exact=/(?:\b(?:spice(?: level)?|level)|तीखापन|लेवल)\s*(?:of |: *)?(\d+)\b/.exec(text)
  if(exact)return Number(exact[1])<=5?{spiceLevel:Number(exact[1])}:null
  if(/\bless spicy\b/.test(text))return previous&&previous>1?{spiceLevel:previous-1}:null
  if(/\b(?:not|no|non|avoid|without|isn't|isn’t)\s+(?:too |very )?spicy\b/.test(text))return {}
  if(/(?:\b(?:very|extremely|extra|bahut|bohot|bahot|zyada)|बहुत|बेहद|ज़्यादा|ज्यादा)\s+spicy\b/.test(text))return {spiceLevel:5}
  if(/(?:\b(?:moderate(?:ly)?|medium|madhyam)|मध्यम)\s+spicy\b/.test(text))return {spiceLevel:3}
  if(/\b(?:mild(?:ly)?|halka|halki)\b|हल्का|हल्की|(?:slightly|lightly|little|thoda|थोड़ा)\s+spicy\b/.test(text))
    return {spiceLevel:1,maxSpiceLevel:2}
  if(/\bspicy\b/.test(text))return {spiceLevel:4,maxSpiceLevel:5}
  return proposed===undefined?{}:{spiceLevel:proposed}
}
