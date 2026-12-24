import type { PrismaClient } from '../generated/client.js'
import { z } from 'zod'

const key='meal-history'
const policy=z.object({enabled:z.boolean(),since:z.iso.datetime().optional()})
export async function changeMemory(db:PrismaClient,userId:string,enabled:boolean,now:Date){
  // Starting again must not resurrect prior history.
  const value={enabled,since:now.toISOString()}
  await db.userPreference.upsert({where:{userId_key:{userId,key}},create:{userId,key,value},update:{value}})
}

export async function memory(db:PrismaClient,userId:string){
  const pref=await db.userPreference.findUnique({where:{userId_key:{userId,key}}})
  const {enabled,since}=policy.parse(pref?.value??{enabled:true})
  const orders=enabled?await db.order.findMany({
    where:{userId,status:'DELIVERED',...(since?{createdAt:{gt:new Date(since)}}:{})},
    orderBy:[{createdAt:'desc'},{id:'desc'}],take:30,
    select:{createdAt:true,totalPaise:true,items:{orderBy:{dishId:'asc'},select:{
      dishId:true,dishName:true,restaurantName:true,quantity:true,
      dish:{select:{restaurant:{select:{id:true,cuisine:true}}}},
    }}},
  }):[]
  const meals=orders.map(o=>({at:o.createdAt,total:o.totalPaise/100,items:o.items.map(i=>({
    dishId:i.dishId,name:i.dishName,quantity:i.quantity,restaurant:i.restaurantName,
    restaurantId:i.dish.restaurant.id,cuisine:i.dish.restaurant.cuisine,
  }))}))
  function rank(field:'dishId'|'restaurantId'|'cuisine'){
    const counts=new Map<string,{name:string,count:number}>()
    for(const m of meals)for(const i of m.items){
      if(field!=='dishId'&&i!==m.items[0])continue
      const name=field==='dishId'?i.name:field==='restaurantId'?i.restaurant:i.cuisine
      const entry=counts.get(i[field])??{name,count:0}
      entry.count++
      counts.set(i[field],entry)
    }
    return [...counts].map(([id,v])=>({id,...v})).sort((a,b)=>b.count-a.count).slice(0,5)
  }
  const totals=orders.map(o=>o.totalPaise).sort((a,b)=>a-b)
  const mid=Math.floor(totals.length/2)
  return {enabled,meals,dishes:rank('dishId'),restaurants:rank('restaurantId'),
    cuisines:rank('cuisine'),typical:totals.length?Math.round((totals[mid]!+totals[Math.floor((totals.length-1)/2)]!)/2)/100:null}
}
export type Memory=Awaited<ReturnType<typeof memory>>
