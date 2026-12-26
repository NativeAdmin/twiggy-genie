export class Problem extends Error {}
export async function api<T=unknown>(path:string,method='GET',data:unknown={}):Promise<T>{
  let r:Response
  try{
    r=await fetch('/api/'+path,{method,cache:'no-store',headers:{'Content-Type':'application/json','X-Twiggy':'web'},
      ...(method==='GET'?{}:{body:JSON.stringify(data)}),signal:AbortSignal.timeout(70000)})
  }catch{throw new Problem('connection_lost')}
  if(r.status===401&&!path.startsWith('auth/')){
    location.replace('/login?expired=1')
    throw new Problem('unauthorized')
  }
  const result=await r.json().catch(()=>{throw new Problem('connection_lost')})
  if(!r.ok)throw new Problem(result.error||'connection_lost')
  return result as T
}
const reasons:Record<string,string>={
  internal_error:'The server could not finish this request. Check your chat, cart and orders before trying again.',
  connection_lost:'Connection interrupted. Check your cart and orders before trying again.',
  outcome_unknown:'Check your cart and orders before making another change.',
  invalid_input:'Please check the values you entered.',
  mixed_restaurants:'Your cart already has food from another restaurant. Clear it first to switch.',
  restaurant_closed:'This restaurant is closed.',dish_not_found:'That dish is unavailable.',
  diet_or_allergen_conflict:'This conflicts with your diet or listed allergies.',
  budget_exceeded:'This exceeds your current spending limit.',
  provider_unavailable:'Genie could not complete this request. Please try again.',
  unauthorized:'Your session expired. Sign in again.',
  invalid_credentials:'Check your email and password.',account_unavailable:'Unable to create that account. Try signing in.',
  rate_limited:'Too many requests. Please wait a minute.',
  stale_preview:'Your preview changed. Review your cart and request a fresh preview.',
  duplicate_request:'This request was already received. Check your cart and orders.',
  turn_in_progress:'Another message is still processing.',
  origin_rejected:'This site address is not authorized. Check the configured web origin.',
}
export function explain(e:unknown){
  return e instanceof Problem?reasons[e.message]??e.message.replaceAll('_',' '):'Could not complete that action.'
}
export type Profile={displayName:string|null,city:string|null,diet:string|null,allergens:string[],budget:number|null}
export type Address={id:string,addressLine:string,label:string,city:string,lat:number,lng:number,isDefault:boolean}
export type Item={restaurant?:string,dishId:string,name:string,quantity:number,unitPrice:number,subtotal:number}
export type Cart={items:Item[],total:number,version:number,deliveryFee:number,etaMinutes:number|null,
  address:Address|null,restaurant:{name:string}|null,eligible:boolean,violations:string[],
  warnings:{code:string,preference:number}[],constraints:{diet:string|null,allergens:string[],budget:number|null,maxEta:number|null}}
export type Order={simulation?:{mode:string,arrival:string},id?:string,orderId?:string,items:Item[],total:number,status:string,etaMinutes:number,
  createdAt:string,events:{status:string,at:string,sequence:number}[]}
type Entry={id:string,name:string,price:number,rating:number,isOpen:boolean,etaMinutes:number|null}
export type Menu={restaurant:{name:string,cuisine:string},results:(Entry&{vegType:string,jainFriendly:boolean,
  allergens:string[],spiceLevel:number,prepMinutes:number})[]}
export type Thread={title?:string,id:string,updatedAt:string}
export type Turn={requestId?:string,conversationId?:string,type?:string,role?:string,message:string,error?:string,
  preview?:Cart&{expiresAt:string},pendingStage?:string,receipt?:Order,cart?:Cart,
  menu?:Menu,restaurants?:{results:(Entry&{cuisine:string,matchingDishIds:string[]})[]},
  trace?:{matchedDishCount?:number,tool:string,operation?:string,status:string,ms:number}[]}
export const money=(n:number)=>'₹'+n.toLocaleString('en-IN',{maximumFractionDigits:2})
export const when=(s:string)=>new Date(s).toLocaleString('en-IN',{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'})
