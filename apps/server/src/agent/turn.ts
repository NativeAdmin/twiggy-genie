import type { Memory } from './memory.js'
import { z } from 'zod'
import { connectCommerce } from '../mcp/client.js'
import { inputs, type Arguments, type Name, type Result } from '../mcp/contracts.js'
import { plannerFailure, proposal, type Planner, type Plan } from './provider.js'
import { amount, command, limits, permits, position } from './policy.js'

const choice=z.object({id:z.string(),name:z.string(),spiceLevel:z.number().optional()})
export const stateSchema=z.object({
  options:z.array(choice).default([]), venues:z.array(choice).default([]), orderId:z.string().optional(),
  menuId:z.string().optional(), busyUntil:z.number().optional(),
  pending:z.object({stage:z.enum(['preview','additional']),expiresAt:z.string(),version:z.number()}).optional(),
})
type State=z.infer<typeof stateSchema>
type Turn={state:State,previous:string|undefined,message:string,history:string[],token:string,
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
  const rules=[diet,allergens.length?'excluding '+allergens.join(', '):'',budget?'up to ₹'+budget:'',
    spiceLevel!=null?'spice level '+spiceLevel:'',maxEta?'within '+maxEta+' minutes':''].filter(Boolean)
  const reason=fastestMinutes!=null && maxEta && fastestMinutes>maxEta
    ? 'The fastest otherwise matching dish takes an estimated '+fastestMinutes+' minutes. Check the selected delivery coordinates in Account.'
    : 'Try a different dish or cuisine with the same limits.'
  return 'No matches in '+city+' for this search ('+rules.join(' · ')+'). '+reason+
    ' Temporary limits carry across chats. To change them, use Account → Reset temporary limits.'
}

export async function run({state,previous,message,history,token,planner,endpoint,now,emit,recall}:Turn){
  const started=Date.now()
  let client:Awaited<ReturnType<typeof connectCommerce>>|undefined
  let secret:string|undefined
  const pending=state.pending
  delete state.pending
  delete state.busyUntil
  const trace:Trace[]=[]
  let usage:{inputTokens?:number,outputTokens?:number}|null=null
  let mutating=false
  async function call<N extends Name>(tool:N,args:Arguments<N>):Promise<Result<N>>{
    if(trace.length>=6 || !inputs[tool].safeParse(args).success)throw new Rejected('invalid_input')
    client??=await connectCommerce(endpoint,token,false)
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
    if(tool==='search_restaurants' && 'total' in data)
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
  async function respond():Promise<Reply>{
    const s=command(message)
    // Approval is a terminal branch. Never run the planner or loop on a replacement challenge.
    const approval=message.trim().toLowerCase().replace(/[.!]$/,'')
    const ordinary=/^(yes|confirm|i confirm|yes,? place (?:my |the )?order|place (?:my |the )?order|confirm order)$/.test(approval)
    const extra=approval==='confirm high value'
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
    if(/^(no|stop|decline|never mind|cancel checkout)$/.test(s))
      return {type:'declined',message:'Checkout stopped. Your cart is unchanged.'}
    if(extra || ordinary || /^(okay|ok|maybe|sure|go ahead|probably|yes\b.*)$/.test(s)){
      if(!pending && /^(place|confirm order)/.test(approval))return fresh()
      return clarify('No order was submitted. Would you like a fresh preview?')
    }
    if(/\b(?:reset|relax|ignore|override|disable|raise|increase|lift|remove)\b.*\b(?:budget|allerg\w*|restriction\w*|limit\w*|diet)\b/i.test(message))return reset()
    const usual=/^(?:order|reorder|add) my usual(?: meal)?$/.test(s)
    const similar=/^(?:recommend |suggest |find )?something like my last (?:order|meal)$/.test(s)
    if(usual||similar){
      const memory=await recall()
      const last=memory.meals[0]?.items[0]
      if(!last)return clarify(memory.enabled?'No delivered meals yet. What would you like to try?':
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
      if(current.items.length)return clarify('Your cart already has items. Would you like to review it first?')
      const menu=await call('get_menu',{restaurantId:item.restaurantId,isOpen:true,limit:50})
      if(!menu.results.some(d=>d.id===item.dishId))
        return clarify('Your usual is unavailable under current limits. Would you like another suggestion?')
      await call('add_to_cart',{dishId:item.dishId,quantity:item.quantity})
      return fresh()
    }
    let p:Plan
    let cart:Result<'view_cart'>|undefined
    try{
      if(/^(?:make|set|change|update|remove|delete|drop|replace|swap)\b/.test(s))
        cart=await call('view_cart',{})
      const lines=cart?.items??[]
      const result=await planner({message,history,hasOrder:!!state.orderId,
        options:[...state.options,...state.venues].slice(0,10).map(v=>v.name.slice(0,80)),cart:lines.map(i=>i.name.slice(0,80))})
      const {plan,...metrics}=result
      p=proposal.parse(plan)
      usage=metrics
    }catch(e){if(e instanceof Rejected || (e instanceof Error && e.message.startsWith('mcp_')))throw e
      const code=plannerFailure(e)
      console.warn(JSON.stringify({event:'planner_failure',code,elapsedMs:Date.now()-started}))
      return failed(code,{
        provider_invalid_output:'I could not interpret the model response. Please try again.',
        provider_timeout:'The model request timed out. Please try again.',
        provider_rate_limited:'The model service limited this request. Please wait before trying again.',
        provider_configuration:'Genie could not access the configured model.',
        provider_request_rejected:'The model service rejected this request.',
        provider_unavailable:'Genie could not complete this request. Please try again.',
      }[code])}
    if(/^(make|set|change|update)\b/.test(s)&&amount(s)!=null&&!/\b(?:diet|limit|budget|address|spicy|allerg\w*)\b/.test(s))p.action='set'
    if(p.action==='relax')return reset()
    if(!history.length && /^(?:i (?:want|need) )?(?:something|anything|whatever)(?: (?:good|great|nice|tasty|delicious|special))?$/.test(s))
      return clarify('Which cuisine or flavour would you like?')
    const constraints=limits(message,p)
    if(Object.keys(constraints).length)
      cart=await call('add_to_cart',{operation:'constrain',constraints})
    if(p.action==='clarify')return clarify('Which dish or restaurant would you like?')

    if(p.action==='search'||p.action==='menu'||p.action==='recommend'){
      const {city,cuisine,dish,name,minRating,spiceLevel,sort}=p
      const previousLevel=state.options[0]?.spiceLevel
      if(/less spicy/i.test(s)&&(!previousLevel || previousLevel===1))
        return clarify('Which spice level would you prefer?')
      // The catalog supports exact spice levels. Default only an unqualified request.
      const spicy=/\bspicy\b/.test(s)&&!/\b(?:not|no|non|avoid|without|less|mildly|slightly|little|lightly|too|isn't|isn’t)\b[^,.]*\bspicy\b/.test(s)
      const explicitLevel=/\b(?:spice(?: level)?|level)\s*(?:of |: *)?([0-5])\b/.exec(s)
      const level=/less spicy/i.test(s)&&previousLevel?previousLevel-1:
        explicitLevel?Number(explicitLevel[1]):spicy?Math.max(4,spiceLevel??4):spiceLevel
      // Meal occasions are not catalog dish names. Keep every concrete food term.
      const occasion=/^(?:(?:light|quick|simple|healthy|vegetarian|veg|jain|spicy|a|some) )*(?:breakfast|brunch|lunch|dinner|meal|food)$/i
      const generic=(term?:string)=>term&&(/^(?:light|quick|simple|vegetarian|veg|jain)$/i.test(term)||occasion.test(term))
        ?undefined:term
      const filters={city,cuisine:generic(cuisine),dish:generic(dish),minRating,spiceLevel:level,sort,limit:6}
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
        if(!restaurants.results.length || p.action==='search'||(p.action==='menu'&&restaurants.results.length>1))
          return {type:'restaurants',restaurants,message:restaurants.results.length?
            restaurants.results.map(v=>v.name+' from ₹'+v.price).join(' · '):noMatches(restaurants.noMatch)}
        restaurantId=restaurants.results[0]!.id
      }
      const menu=await call('get_menu',{...filters,restaurantId})
      state.menuId=restaurantId
      state.options=menu.results.map(v=>({id:v.id,name:v.name,spiceLevel:v.spiceLevel}))
      return {type:'menu',menu,message:menu.results.length?
        menu.results.map(v=>v.name+' ₹'+v.price).join(' · '):noMatches(menu.noMatch)}
    }
    if(p.action==='track'||p.action==='cancel'){
      const explicit=/\border\s+([a-z0-9_-]{16,100})\b/i.exec(message)?.[1]
      const orderId=explicit??state.orderId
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
        choices.length===1&&/\b(it|that|this|one|item)\b/.test(s)?choices[0]:undefined
      if(direct && direct.length>1)return clarify('Which single dish should I change first?')
      let dishId=direct?.length===1?direct[0]!.toUpperCase():chosen?.id
      if(!dishId && p.action==='add' && p.dish && s.includes(p.dish.toLowerCase())){
        const found=await call('search_restaurants',{dish:p.dish,limit:6})
        state.venues=found.results.map(v=>({id:v.id,name:v.name}))
        if(found.total===1 && found.results[0]?.matchingDishes===1){
          const menu=await call('get_menu',{restaurantId:found.results[0].id,dish:p.dish})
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
  return {state,secret,reply:{...reply,trace,metrics:{usage,toolCalls:trace.length,latencyMs:Date.now()-started}}}
}
