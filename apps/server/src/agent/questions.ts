import type { Result } from '../mcp/contracts.js'

// Planner can select a general topic, never provide catalog facts or transactional text.
export const guide={
  jain:'Jain cooking generally avoids meat, eggs and root vegetables such as onions and garlic. Practices vary. I check both the vegetarian classification and the catalog’s Jain-friendly flag.',
  paneer:'Paneer tikka is generally served as grilled pieces. Paneer butter masala is usually a saucy curry. These are cooking styles, not verified ingredients for a restaurant’s version.',
  pairing:'For a rich rice dish like biryani, a cool cucumber salad or a tangy side can balance the spice. These are general pairing ideas. Check the specific menu and listed allergens before ordering.',
  greeting:'Hi! I can help you find a meal, compare dishes, check your cart or track an order.',
  thanks:'You’re welcome! I’m here if you’d like help with your next meal.',
  spice:'A lower spice level is a useful starting point for milder food. Heat varies between kitchens. I can compare the listed levels for a menu.',
  diet:'Vegetarian options exclude egg and meat here. Eggetarian options include eggs. Jain options also require an explicit Jain-friendly flag. Listed allergens are checked separately.',
  method:'Grilling uses direct heat, while a curry is typically simmered in a sauce. The menu listing is the source for a particular dish’s details.',
  unknown:'I can compare listed dishes or help with cooking styles and pairings. Which food do you mean?',
}
export function topic(s:string){
  if(/^(hi|hello|hey|namaste|नमस्ते)( genie)?$/.test(s))return guide.greeting
  if(/^(thanks|thank you|shukriya|धन्यवाद)( genie)?$/.test(s))return guide.thanks
  if(/^(what is|what's|explain|tell me about) (a |the )?jain( food| diet| cooking| cuisine)?$/.test(s))return guide.jain
  if(/^(क्या है जैन खाना|जैन खाना क्या है)$/.test(s))return 'जैन भोजन में सामान्यतः मांस, अंडे और जड़ वाली सब्ज़ियाँ नहीं होतीं। मेनू में मैं शाकाहारी और जैन-अनुकूल दोनों संकेत जाँचता हूँ।'
  if(/^jain (khana|food) kya hai$/.test(s))return 'Jain khane mein aam taur par meat, anda aur jad wali sabziyan nahi hoti. Main veg aur Jain-friendly dono labels check karta hoon.'
  if(/paneer tikka/.test(s)&&/paneer butter masala/.test(s)&&/difference|compare|versus|\bvs\b/.test(s))return guide.paneer
  if(/(?:goes well|pair|serve|goes best).*biryani/.test(s))return guide.pairing
}
export function reference(s:string){
  if(/^(?:what|which).*(?:earlier|ask before|previous request)/.test(s))return 'history'
  if(/^(?:show|suggest|recommend|something|find|anything|give).*(?:cheaper|less expensive)/.test(s))return 'cheaper'
  if(!/^(?:is|does|do|how|which|what|compare|tell me|and|वो|kya)\b/.test(s))return
  if(/fastest|quickest|arrives first/.test(s))return 'fastest'
  if(/compare (?:these|those|them|the first|both)/.test(s))return 'compare'
  if(/how much|cost|price/.test(s)&&/\b(two|2|those|that|it|first|second|third)\b/.test(s))return 'cost'
  if(/contain|allergen|dairy|spicy|recommended|recommendation|first dish|second one/.test(s)&&
    /\b(that|it|one|first|second|third|those|recommended|recommendation)\b/.test(s))return 'detail'
}

type Entry=Result<'get_menu'>['results'][number]
export function describe(d:Entry){
  return d.name+' · ₹'+d.price+' · '+d.vegType+(d.jainFriendly?' · Jain-friendly':'')+
    ' · spice level '+d.spiceLevel+'/5'+(d.etaMinutes==null?'':' · '+d.etaMinutes+' min')+
    '. Listed allergens: '+(d.allergens.join(', ')||'none')+'.'
}
export function redact(value:string){
  return value.replace(/\S+@\S+|https?:\/\/\S+|[\w-]{16,}|(?:\d[ -]?){7,}/gi,'[private]').slice(0,180)
}
