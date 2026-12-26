import {describe,guide,reference,topic,redact} from './questions.js'
import type { Memory } from './memory.js'
import { z } from 'zod'
import { connectCommerce } from '../mcp/client.js'
import { inputs, type Arguments, type Name, type Result } from '../mcp/contracts.js'
import { plannerFailure, proposal, type Planner, type Plan } from './provider.js'
import { amount, limits, permits, position, requestedClass } from './policy.js'
import { dishClass } from '../commerce/input.js'
import { heat } from './spice.js'
import { nearbyName } from '../commerce/venue.js'
import { language, mealTime, timeRank } from './language.js'

const choice=z.object({id:z.string(),name:z.string(),spiceLevel:z.number().optional()})
export const stateSchema=z.object({
  alternatives:inputs.search_restaurants.optional(),
  selection:dishClass.optional(),
  options:z.array(choice).default([]), venues:z.array(choice).default([]), orderId:z.string().optional(),
  focus:z.string().optional(), first:z.object({id:z.string(),name:z.string(),restaurantId:z.string()}).optional(),
  menuId:z.string().optional(), busyUntil:z.number().optional(),
  pending:z.object({stage:z.enum(['preview','additional']),expiresAt:z.string(),version:z.number()}).optional(),
})
type State=z.infer<typeof stateSchema>
type Turn={latestOrder:()=>Promise<string|undefined>,state:State,previous:string|undefined,message:string,history:string[],token:string,
  planner:Planner,endpoint:URL,now:()=>Date,recall:()=>Promise<Memory>,
  emit:((event:string,data:unknown)=>void)|undefined}
type Trace={tool:Name,operation?:string,status:string,ms:number,matchedDishCount?:number,spiceLevel?:number}
type Reply={type:string,message:string,cart?:Result<'view_cart'>,menu?:Result<'get_menu'>,
  restaurants?:Result<'search_restaurants'>,receipt?:Result<'track_order'>,error?:string,
  preview?:Omit<Result<'preview_order'>,'confirmationId'>,pendingStage?:string}
class Rejected extends Error {}
const clarify=(message:string):Reply=>({type:'clarification',message})
const failed=(error:string,message:string):Reply=>({type:'error',error,message})
const reset=()=>({type:'secure_settings',message:'Review limits in secure account settings. Never send a password here.'})

function noMatches(info:Result<'search_restaurants'>['noMatch']){
  if(!info)return 'No matches on this page. Try a different search.'
  const {city,diet,allergens,budget,maxEta,spiceLevel,fastestMinutes}=info
  const requested=info.dishClass
  if(requested==='nonveg'&&diet!=='nonveg'||requested==='egg'&&(diet==='veg'||diet==='jain'||allergens.includes('egg')))
    return 'Your request for '+requested+' dishes conflicts with your current '+diet+' diet or allergen limits. Check your profile and temporary limits in Account. No substitute was selected.'
  const rules=[diet,requested&&requested!==diet?requested+' dishes only':'',allergens.length?'excluding '+allergens.join(', '):'',budget?'up to ₹'+budget:'',
    spiceLevel!=null?'spice level '+spiceLevel+(info.maxSpiceLevel?'–'+info.maxSpiceLevel:''):'',maxEta?'within '+maxEta+' minutes':''].filter(Boolean)
  const reason=fastestMinutes!=null && maxEta && fastestMinutes>maxEta
    ? 'The fastest otherwise matching dish takes an estimated '+fastestMinutes+' minutes. Check the selected delivery coordinates in Account.'
    : 'Try a different dish or cuisine with the same limits.'
  return 'No matches in '+city+' for this search ('+rules.join(' · ')+'). '+reason+
    ' Temporary limits carry across chats. To change them, use Account → Reset temporary limits.'
}

export async function run({latestOrder,state,previous,message,history,token,planner,endpoint,now,emit,recall}:Turn){
  const started=Date.now()
  let client:Awaited<ReturnType<typeof connectCommerce>>|undefined
  let secret:string|undefined
  const pending=state.pending
  const alternatives=state.alternatives
  delete state.alternatives
  delete state.pending
  delete state.busyUntil
  const trace:Trace[]=[]
  let usage:{inputTokens?:number,outputTokens?:number}|null=null
  const timing={modelMs:0,mcpInitMs:0}
  let mutating=false
  async function call<N extends Name>(tool:N,args:Arguments<N>,probe=false):Promise<Result<N>>{
    if(trace.length>=6 || !inputs[tool].safeParse(args).success)throw new Rejected('invalid_input')
    if(!client){
      const init=performance.now()
      client=await connectCommerce(endpoint,token,false)
      timing.mcpInitMs=Math.round(performance.now()-init)
    }
    const start=Date.now()
    const event:Trace={tool,status:'failed',ms:0}
    if('operation' in args && typeof args.operation==='string')event.operation=args.operation
    trace.push(event)
    emit?.('tool-start',{tool,operation:event.operation})
    mutating=['add_to_cart','preview_order','place_order','cancel_order'].includes(tool)
    let data:Result<N>
    try{
      const reply=await client.call(tool,args)
      mutating=false
      if(!reply.ok){
        event.status=reply.data.error
        throw new Rejected(reply.data.error)
      }
      event.status='ok'
      if('matchedDishCount' in reply.data){
        event.matchedDishCount=reply.data.matchedDishCount
        if('spiceLevel' in args && args.spiceLevel!=null)event.spiceLevel=args.spiceLevel
      }
      data=reply.data
    }finally{
      event.ms=Date.now()-start
      emit?.(event.status==='ok'?'tool-completion':'tool-error',event)
    }
    if(tool==='add_to_cart'||tool==='view_cart')emit?.('cart',data)
    if(!probe&&tool==='search_restaurants' && 'total' in data)
      emit?.('progress',{message:'Found '+data.total+' matching restaurants.'})
    return data
  }
  function checkout(result:Result<'preview_order'>,stage:'preview'|'additional'):Reply{
    const {confirmationId,...preview}=result
    secret=confirmationId
    state.pending={stage,expiresAt:preview.expiresAt,version:preview.version}
    const items=preview.items.map(i=>i.quantity+' × '+i.name).join(', ')
    const prompt=stage==='preview'?'Reply “confirm” to approve.':'Additional approval required. Reply “confirm high value”.'
    return {type:'preview',preview,pendingStage:stage,message:items+' · ₹'+preview.total+' · '+
      preview.address.addressLine+', '+preview.address.city+' · '+(preview.etaMinutes==null?'ETA unavailable':preview.etaMinutes+' min')+'. '+prompt}
  }
  function receipt(order:Result<'track_order'>):Reply{
    state.orderId=order.orderId
    return {type:'order',receipt:order,message:'Order '+order.orderId+' is '+order.status+'. Total ₹'+order.total+'.'}
  }
  async function fresh(){
    return checkout(await call('preview_order',{}),'preview')
  }
  const lang=language(message)
  const local=(hi:string,roman:string,en:string)=>lang.hindi?hi:lang.local?roman:en
  async function respond():Promise<Reply>{
    const s=lang.s
    // Approval is a terminal branch. Never run the planner or loop on a replacement challenge.
    const approval=message.trim().toLowerCase().replace(/[.!]$/,'')
    const ordinary=/^(yes|confirm|i confirm|yes,? place (?:my |the )?order|place (?:my |the )?order|confirm order)$/.test(approval)
    const extra=approval==='confirm high value'
    if(alternatives&&!pending&&/^(yes|yes please|show alternatives|show other options|haan|हाँ)$/.test(approval)){
      const restaurants=await call('search_restaurants',alternatives)
      state.venues=restaurants.results.map(({id,name})=>({id,name}))
      return {type:'restaurants',restaurants,message:restaurants.total?
        'Other options under your limits. Choose a restaurant to see its menu.':noMatches(restaurants.noMatch)}
    }
    if(pending && previous && (pending.stage==='additional'?extra:ordinary)){
      if(Date.parse(pending.expiresAt)<=now().getTime())return fresh()
      try{
        const placed=await call('place_order',{confirmationId:previous})
        return 'orderId' in placed?receipt(placed):checkout(placed,'additional')
      }catch(e){
        if(e instanceof Rejected && e.message==='invalid_confirmation')return fresh()
        throw e
      }
    }
    if(/^(no|stop|decline|never mind|cancel checkout|nahi|na|न)$/.test(s))
      return {type:'declined',message:'Checkout stopped. Your cart is unchanged.'}
    if(extra || ordinary || /^(okay|ok|maybe|sure|go ahead|probably|yes\b.*|haan?|han|हाँ|हां|ठीक है|theek hai)$/.test(s)){
      if(!pending && /^(place|confirm order)/.test(approval))return fresh()
      return clarify('No order was submitted. Would you like a fresh preview?')
    }
    if(/\b(?:reset|relax|ignore|override|disable|raise|increase|lift|remove)\b.*\b(?:budget|allerg\w*|restriction\w*|limit\w*|diet)\b/i.test(message))return reset()
    const answer=(message:string):Reply=>({type:'answer',message})
    if(/^(?:checkout|check out|preview order|review order)$/.test(s))return fresh()
    let unresolved:Result<'view_cart'>|undefined
    if(/^(?:make|set) (?:it|this) (?:to )?(?:[1-9]\d?|one|two|three|four|five|six|seven|eight|nine|ten)$/.test(s)){
      const current=await call('view_cart',{})
      const item=current.items[0]
      if(current.items.length===1&&item){
        const cart=await call('add_to_cart',{operation:'set',dishId:item.dishId,quantity:amount(s)!})
        return {type:'cart',cart,message:cart.items.map(i=>i.quantity+' × '+i.name).join(' · ')+' · ₹'+cart.total}
      }
      unresolved=current
    }
    const general=topic(s)
    if(general)return answer(general)
    if(/^(?:show |view |what's in |check )?(?:my |the )?(?:cart|basket)$/.test(s)){
      const cart=await call('view_cart',{})
      return {type:'cart',cart,message:cart.items.length?cart.items.map(i=>i.quantity+' × '+i.name).join(' · ')+' · ₹'+cart.total:'Your cart is empty.'}
    }
    if(/^(?:where is|where's|track|show|check) (?:my |the )?(?:latest |last )?order$/.test(s)){
      const id=state.orderId??await latestOrder()
      return id?receipt(await call('track_order',{orderId:id})):clarify('No order found. Would you like to see your cart?')
    }
    if(/^(?:what did i order last time|show my last meal|mera pichla order dikhao)$/.test(s)){
      const meal=(await recall()).meals[0]
      return meal?answer('Last delivered meal · '+meal.items.map(i=>i.quantity+' × '+i.name).join(' · ')+' · ₹'+meal.total):
        clarify('No remembered delivery yet. What would you like to try?')
    }
    const question=reference(s)
    if(question==='history'){
      const prior=history.filter(m=>m.startsWith('User ')).slice(-3).map(m=>m.slice(5))
      return prior.length?answer('Your recent requests · '+prior.join(' · ')):clarify('This is a new chat. What would you like?')
    }
    if(question){
      if(question==='cheaper'){
        const restrictions=limits(lang.text,{action:'recommend'})
        if(Object.keys(restrictions).length)await call('add_to_cart',{operation:'constrain',constraints:restrictions})
      }
      const first=/first.*recommend/.test(s)?state.first:undefined
      const restaurantId=first?.restaurantId??state.menuId
      if(!restaurantId)return clarify('Which restaurant or dish do you mean?')
      const requested=position(s)
      const id=first?.id??(requested?state.options[requested-1]?.id:state.focus??state.options[0]?.id)
      const menu=await call('get_menu',{restaurantId,isOpen:true,limit:50,
        ...(question==='cheaper'&&state.selection?{dishClass:state.selection}:{})})
      const current=menu.results.find(d=>d.id===id)
      const ordered=state.options.map(o=>menu.results.find(d=>d.id===o.id))
      if(question==='compare'){
        const [a,b]=ordered
        return a&&b?answer(describe(a)+' '+describe(b)):clarify('Which two available dishes should I compare?')
      }
      const pick=question==='fastest'?ordered.filter(d=>d?.etaMinutes!=null).sort((a,b)=>a!.etaMinutes!-b!.etaMinutes!)[0]:current
      if(!pick)return clarify('That selection is unavailable under current limits. Would you like fresh options?')
      state.focus=pick.id
      if(question==='cheaper'){
        const cheaper=menu.results.filter(d=>d.price<pick.price&&d.vegType===pick.vegType).sort((a,b)=>a.price-b.price).slice(0,6)
        if(!cheaper.length)return clarify('No cheaper compatible option here. Try another restaurant?')
        menu.results=cheaper;menu.total=menu.matchedDishCount=cheaper.length
        state.options=cheaper.map(({id,name,spiceLevel})=>({id,name,spiceLevel}))
        delete state.focus
        return {type:'menu',menu,message:cheaper.map(describe).join(' ')}
      }
      if(question==='cost'&&/\b(?:two|2)\b/.test(s)){
        const paise=Math.round(pick.price*100)*2
        const cart=await call('view_cart',{})
        return answer('Two × '+pick.name+' cost ₹'+paise/100+' before other cart items.'+
          (cart.constraints.budget!=null&&paise>Math.round(cart.constraints.budget*100)?' This exceeds your limit.':''))
      }
      return answer(describe(pick)+' Listed ingredients only. Cross-contact is possible.')
    }
    const usual=/^(?:order|reorder|add) my usual(?: meal)?$/.test(s)
    const similar=/^(?:recommend |suggest |find )?something like my last (?:order|meal)$/.test(s)
    if(usual||similar||lang.show){
      const memory=await recall()
      const last=memory.meals[0]?.items[0]
      if(!last)return clarify(memory.enabled?local('अभी कोई पुराना ऑर्डर नहीं है। क्या खाना चाहेंगे?','Abhi koi purana order nahi hai. Kya khana chahenge?','No delivered meals yet. What would you like to try?'):
        'Meal memory is off in Account. What would you like instead?')
      if(similar){
        const venues=await call('search_restaurants',{cuisine:last.cuisine,limit:6})
        state.venues=venues.results.map(({id,name})=>({id,name}))
        state.options=[]
        delete state.menuId
        return {type:'restaurants',restaurants:venues,message:venues.total?
          'Here are options for the same cuisine as your last delivered meal.':noMatches(venues.noMatch)}
      }
      const top=memory.dishes[0]
      if(!top||top.count<2||top.count===memory.dishes[1]?.count)
        return clarify('There is no single regular dish yet. Which dish would you like?')
      const item=memory.meals.flatMap(m=>m.items).find(i=>i.dishId===top.id)
      if(!item)return clarify('Which dish should I reorder?')
      const current=await call('view_cart',{})
      if(!lang.show&&current.items.length)return clarify('Your cart already has items. Would you like to review it first?')
      const menu=await call('get_menu',{restaurantId:item.restaurantId,isOpen:true,limit:50})
      if(!menu.results.some(d=>d.id===item.dishId))
        return clarify('Your usual is unavailable under current limits. Would you like another suggestion?')
      if(lang.show){
        menu.results=menu.results.filter(d=>d.id===item.dishId)
        menu.total=menu.matchedDishCount=1
        state.options=menu.results.map(({id,name,spiceLevel})=>({id,name,spiceLevel}))
        state.menuId=item.restaurantId
        return {type:'menu',menu,message:local('आपका पसंदीदा व्यंजन','Aapka usual','Your usual')+' · '+menu.results[0]!.name+' ₹'+menu.results[0]!.price}
      }
      await call('add_to_cart',{dishId:item.dishId,quantity:item.quantity})
      return fresh()
    }
    let p:Plan
    let cart:Result<'view_cart'>|undefined=unresolved
    try{
      if(/^(?:make|set|change|update|remove|delete|drop|replace|swap)\b/.test(s)||/\b(?:cart|basket|my budget|my limits)\b/.test(s))
        cart??=await call('view_cart',{})
      const lines=cart?.items??[]
      const inference=performance.now()
      const result=await planner({message,history:history.slice(-10),limits:cart?.constraints,hasOrder:!!state.orderId,mealTime:mealTime(now()),
        options:[...state.options,...state.venues].slice(0,10).map(v=>v.id+' '+redact(v.name).slice(0,65)),cart:lines.slice(0,10).map(i=>i.dishId+' '+i.quantity+' × '+redact(i.name).slice(0,65))})
      timing.modelMs=Math.round(performance.now()-inference)
      const {plan,...metrics}=result
      p=proposal.parse(plan)
      usage=metrics
      // Model context may inform a question, never a write to an ambiguous target.
      if(unresolved){
        const candidates=lines.length?lines:state.options
        const ref=p.index?candidates[p.index-1]:candidates.find(v=>v.name.toLowerCase()===p.dish?.toLowerCase())
        if(ref)return clarify('Do you mean '+amount(s)+' × '+ref.name+'? Please name the dish in your cart command.')
        return clarify(lines.length?'Which cart item should I change?':
          state.options.length?'Which recommended dish should I use?':'Your cart is empty. Which dish would you like?')
      }
    }catch(e){if(e instanceof Rejected || (e instanceof Error && e.message.startsWith('mcp_')))throw e
      const code=plannerFailure(e)
      console.warn(JSON.stringify({event:'planner_failure',code,elapsedMs:Date.now()-started}))
      const failure=failed(code,{
        provider_invalid_output:'I could not interpret the model response. Please try again.',
        provider_timeout:'The model request timed out. Please try again.',
        provider_rate_limited:'The model service limited this request. Please wait before trying again.',
        provider_configuration:'Genie could not access the configured model.',
        provider_request_rejected:'The model service rejected this request.',
        provider_unavailable:'Genie could not complete this request. Please try again.',
      }[code])
      // Preserve explicit exclusions even when interpretation fails. Never retry the request.
      const strict=limits(lang.text,{action:'cart'})
      if(strict.allergens?.length){
        failure.cart=await call('add_to_cart',{operation:'constrain',constraints:strict})
        failure.message+=' Applied recognized exclusions. Check your cart limits.'
      }
      return failure
    }
    if(/^(make|set|change|update)\b/.test(s)&&amount(s)!=null&&!/\b(?:diet|limit|budget|address|spicy|allerg\w*)\b/.test(s))p.action='set'
    if(p.action==='inform'&&!lang.edit){
      if(!/\b(?:no|without|exclude|allergic|nahi|avoid)\b/.test(lang.text))return answer(guide[p.topic??'unknown'])
      p.action='cart'
    }
    if(lang.edit)p.action=lang.edit.split(' ')[0] as 'add'|'remove'|'clear'|'set'
    if(p.action==='inform')return answer(guide[p.topic??'unknown'])
    // Heat is a taste preference. A lower spice level never authorizes resetting safety limits.
    if(/\bless spicy\b/.test(s)&&!/\b(?:reset|ignore|relax|lift|override)\b/.test(s)){
      p.action='recommend'
      if(p.spiceLevel!=null)delete p.spiceLevel
    }
    if(lang.local&&/\b(?:veg|jain)\s+nahi\b/.test(s))
      return clarify(local('कौन सा आहार चाहिए?','Kaunsi diet chahiye?','Which diet should I use?'))
    // An explicit meal request with exclusions is discovery, not a restriction-only edit.
    if(p.action==='cart'&&/\b(?:food|meal|dishes|breakfast|lunch|dinner|snacks|khana)\b|खाना|भोजन/.test(s)
      &&!/\b(?:cart|basket|limits?|restrictions?|preferences?|profile|update|change|set|only from now)\b/.test(s)
      &&(requestedClass(lang.text)||limits(lang.text,p).allergens?.length))p.action='recommend'
    if(p.action==='relax'&&lang.local&&limits(lang.text,{action:'cart'}).allergens?.length)p.action='cart'
    if(p.action==='relax')return reset()
    if(!history.length && /^(?:i (?:want|need) )?(?:something|anything|whatever)(?: (?:good|great|nice|tasty|delicious|special))?$/.test(s))
      return clarify('Which cuisine or flavour would you like?')
    const constraints=limits(lang.text,p)
    if(Object.keys(constraints).length)
      cart=await call('add_to_cart',{operation:'constrain',constraints})
    if(lang.local && /(?:\bnahi\b|मत)/.test(lang.text)&&['add','set','clear','replace','remove','preview','cancel'].includes(p.action))
      return clarify(local('कार्ट नहीं बदला। क्या देखना चाहेंगे?','Cart nahi badla. Kya dekhna chahenge?','What should I show?'))
    if(p.action==='clarify')return clarify(local('कौन सा व्यंजन या रेस्टोरेंट चाहिए?','Kaunsi dish ya restaurant chahiye?','Which dish or restaurant would you like?'))

    if(p.action==='search'||p.action==='menu'||p.action==='recommend'){
      const {city,cuisine,dish,name,minRating,spiceLevel,sort}=p
      const ordinal=position(s)
      const reference=ordinal?state.options[ordinal-1]:state.options.find(v=>v.id===state.focus)??state.options[0]
      const preference=heat(s,reference?.spiceLevel,spiceLevel)
      if(!preference)return clarify('Which spice level would you prefer?')
      // Meal occasions are not catalog dish names. Keep every concrete food term.
      const occasion=/^(?:(?:light|quick|simple|healthy|vegetarian|veg|jain|spicy|a|some) )*(?:breakfast|brunch|lunch|dinner|meal|food)$/i
      const selection=requestedClass(lang.text)??(p.action==='menu'||/less spicy/i.test(s)?state.selection:undefined)
      state.selection=selection
      const generic=(term?:string)=>term&&(/^(?:light|quick|simple|vegetarian|veg|jain|(?:less |very |extremely |moderately )?spicy|mild|khana|खाना|non[\s-]*veg(?:etarian)?|eggs?(?:[- ]only)?|meat)(?: food| dishes| meal)?$/i.test(term)||occasion.test(term))
        ?undefined:term
      const chicken=selection==='nonveg'&&/\bchicken\b/.test(s)
      const filters={city,cuisine:generic(cuisine),dish:chicken&&!dish?.toLowerCase().includes('chicken')?'chicken':generic(dish),
        dishClass:selection,minRating,...preference,sort,limit:6}
      const n=position(s)??p.index
      let restaurantId=message.match(/\bR\d{3}\b/i)?.[0].toUpperCase()
      if(p.action==='menu'&&!restaurantId){
        restaurantId=n?state.venues[n-1]?.id:state.venues.find(v=>s.includes(v.name.toLowerCase()))?.id
        if(!restaurantId&&!name)restaurantId=state.venues.length===1?state.venues[0]?.id:state.menuId
        if(!restaurantId&&!name)return clarify('Which restaurant menu would you like?')
      }
      if(!restaurantId){
        let restaurants=await call('search_restaurants',{...filters,name})
        // The same term can be a catalog category rather than a literal dish.
        if(!restaurants.total && filters.dish && !cuisine && !name && s.includes(filters.dish.toLowerCase())){
          filters.cuisine=filters.dish
          filters.dish=undefined
          restaurants=await call('search_restaurants',filters)
        }
        state.venues=restaurants.results.map(v=>({id:v.id,name:v.name}))
        state.options=[]
        delete state.menuId
        if(name&&!restaurants.total){
          const nearby=await call('search_restaurants',{...filters,limit:50},true)
          const suggestion=nearbyName(name,nearby.results.map(v=>v.name))
          return clarify(suggestion?'No exact match under your limits. Did you mean '+suggestion+'?':
            'No matching open restaurant under your limits. Could you check the restaurant name and branch?')
        }
        if(name&&restaurants.total>1&&p.action!=='search')
          return {type:'clarification',restaurants,message:'Which matching restaurant did you mean?'}
        if(!restaurants.total&&dish&&!name&&/\b(?:order|buy|get me)\b/i.test(s)){
          // Ask before changing the requested dish. No substitute IDs go into the selection.
          const other=inputs.search_restaurants.parse({...filters,dish:undefined,cuisine})
          const options=await call('search_restaurants',{...other,limit:1},true)
          if(options.total&&restaurants.noMatch){
            state.alternatives=other
            return {type:'restaurants',restaurants,message:
              'I couldn’t find that dish under your limits in '+restaurants.noMatch.city+
              '. Would you like other dishes with the same restrictions?'}
          }
        }
        if(!restaurants.results.length || p.action==='search'||(p.action==='menu'&&restaurants.results.length>1))
          return {type:'restaurants',restaurants,message:restaurants.results.length?
            restaurants.results.map(v=>v.name+' from ₹'+v.price).join(' · '):noMatches(restaurants.noMatch)}
        restaurantId=restaurants.results[0]!.id
      }
      const timed=p.action==='recommend'&&!sort&&!dish&&!name&&!cuisine&&!/\b(?:breakfast|lunch|brunch|snacks?|dinner|late night|nashta)\b|नाश्ता|दोपहर|रात/.test(s)
      const menu=await call('get_menu',{...filters,restaurantId,limit:timed?50:filters.limit})
      const period=mealTime(now())
      if(timed){
        menu.results.sort((a,b)=>timeRank(b.name,period)-timeRank(a.name,period))
        menu.limit=6
        menu.results=menu.results.slice(0,6)
      }
      if(menu.results[0])state.first??={id:menu.results[0].id,name:menu.results[0].name,restaurantId}
      delete state.focus
      state.menuId=restaurantId
      state.options=menu.results.map(v=>({id:v.id,name:v.name,spiceLevel:v.spiceLevel}))
      return {type:'menu',menu,message:menu.results.length?
        local('आपके लिए · ','Aapke liye · ','')+menu.results.map(v=>v.name+' ₹'+v.price).join(' · '):noMatches(menu.noMatch)}
    }
    if(p.action==='track'||p.action==='cancel'){
      const explicit=/\border\s+([a-z0-9_-]{16,100})\b/i.exec(message)?.[1]
      const orderId=explicit??state.orderId??(p.action==='track'?await latestOrder():undefined)
      if(!orderId)return clarify('Which order ID should I check?')
      if(p.action==='cancel'&&!permits('cancel',s))return clarify('Do you want to cancel the current order?')
      return receipt(await call(p.action==='cancel'?'cancel_order':'track_order',{orderId}))
    }
    if(p.action!=='cart'&&!permits(p.action,s))return clarify('What would you like to do with your cart?')
    if(p.action==='preview')return fresh()
    if(p.action==='replace'){
      const [from,to]=s.replace(/^(replace|swap) /,'').split(/ (?:with|for) /)
      if(!from||!to)return clarify('Which two dishes should I swap?')
      const current=cart??await call('view_cart',{})
      const resolve=(label:string,list:{id:string,name:string}[])=>{
        const n=position(label)
        const byName=list.filter(v=>label===v.name.toLowerCase())
        return /^d\d{4}$/.test(label)?label.toUpperCase():n?list[n-1]?.id:byName.length===1?byName[0]?.id:undefined
      }
      const dishId=resolve(from,current.items.map(i=>({id:i.dishId,name:i.name})))
      const replacementId=resolve(to,state.options)
      if(!dishId||!replacementId)return clarify('Which cart dish and replacement menu dish should I use?')
      cart=await call('add_to_cart',{operation:'replace',dishId,replacementId})
    }
    else if(p.action==='clear')cart=await call('add_to_cart',{operation:'clear'})
    else if(p.action==='cart')cart??=await call('view_cart',{})
    else{
      const choices=p.action==='add'?state.options:(cart??await call('view_cart',{})).items.map(i=>({id:i.dishId,name:i.name}))
      const index=position(s)
      const matches=choices.filter(v=>s.includes(v.name.toLowerCase()))
      const direct=message.match(/\bD\d{4}\b/gi)
      const chosen=index?choices[index-1]:matches.length===1?matches[0]:
        p.action==='add'&&state.focus&&/^(?:add|put) (?:it|that|this)(?: to (?:my |the )?cart)?$/.test(s)?
          choices.find(v=>v.id===state.focus):
        choices.length===1&&/\b(it|that|this|one|item)\b/.test(s)?choices[0]:undefined
      if(direct && direct.length>1)return clarify('Which single dish should I change first?')
      let dishId=direct?.length===1?direct[0]!.toUpperCase():chosen?.id
      if(!dishId && p.action==='add' && p.dish && s.includes(p.dish.toLowerCase())){
        const selection=requestedClass(lang.text)??state.selection
        const found=await call('search_restaurants',{dish:p.dish,dishClass:selection,limit:6})
        state.venues=found.results.map(v=>({id:v.id,name:v.name}))
        if(found.total===1 && found.results[0]?.matchingDishes===1){
          const menu=await call('get_menu',{restaurantId:found.results[0].id,dish:p.dish,dishClass:selection})
          const match=menu.results[0]
          if(menu.total===1 && match && s.includes(match.name.toLowerCase()))dishId=match.id
        }else if(found.total>1)return {type:'clarification',restaurants:found,message:'Which restaurant should I use?'}
      }
      if(!dishId)return clarify('Which dish should I change?')
      if(p.action==='remove')cart=await call('add_to_cart',{operation:'remove',dishId})
      else{
        const quantity=amount(s)??(p.action==='add'?1:undefined)
        if(!quantity)return clarify('How many would you like?')
        cart=await call('add_to_cart',{operation:p.action,dishId,quantity})
      }
    }
    return {type:'cart',cart,message:cart.items.length?
      cart.items.map(v=>v.quantity+' × '+v.name).join(', ')+' · ₹'+cart.total:'Your cart is empty.'}
  }
  let reply:Reply
  try{reply=await respond()}
  catch(error){
    if(error instanceof Rejected)reply=failed(error.message,'Request blocked ('+error.message+'). Check your cart and restrictions.')
    else if(mutating){
      reply=failed('outcome_unknown','Check the cart and order history before trying again.')
      try{reply.cart=await call('view_cart',{})}catch{ /* No automatic write retries. */ }
    }else reply=failed('mcp_unavailable','I could not reach the ordering service.')
  }finally{await client?.close().catch(()=>{})}
  if(reply.type==='cart'&&reply.cart&&lang.local)reply.message=local('आपकी कार्ट','Aapka cart','Cart')+' · ₹'+reply.cart.total+
    (reply.cart.constraints.allergens.length?' · '+local('इनके बिना','Bina','Excluding')+' '+reply.cart.constraints.allergens.join(', '):'')
  return {state,secret,reply:{...reply,trace,metrics:{timing,usage,toolCalls:trace.length,latencyMs:Date.now()-started}}}
}
