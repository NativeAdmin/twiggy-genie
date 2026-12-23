// Opt-in only. Never imported by Vitest or the application.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { Client } from 'pg'
import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from '../../apps/server/src/generated/client.js'
import { developmentTarget } from '../../apps/server/src/config.js'
import { ApiError } from '../../apps/server/src/auth/identity.js'
import { mutateCart, placeOrder, previewOrder, tightenLimits } from '../../apps/server/src/commerce/cart.js'
import { cancelOrder, trackOrder } from '../../apps/server/src/commerce/orders.js'

let stage = 'target'
async function verify() {
  const target = developmentTarget(process.env)
  const schema = 'twiggy_race_' + randomUUID().replaceAll('-','')
  assert.match(schema,/^twiggy_race_[a-f0-9]{32}$/)
  const control = new Client({...target, connectionTimeoutMillis:15000})
  const clients: PrismaClient[] = []
  let created = false
  let time = Date.now()
  try {
    await control.connect()
    const info = (await control.query('SELECT current_database() AS db,current_user AS role')).rows[0]
    assert(info.db === target.database && info.role === target.user)
    stage = 'temporary schema'
    await control.query(`CREATE SCHEMA "${schema}"`)
    created = true
    await control.query(`SET search_path TO "${schema}"`)
    assert.equal((await control.query('SELECT current_schema() AS name')).rows[0].name,schema)
    const path = 'apps/server/prisma/migrations'
    for (const name of readdirSync(path).filter(n=>/^\d+_/.test(n)).sort()) {
      const sql = readFileSync(`${path}/${name}/migration.sql`,'utf8')
      assert(!/twiggy_dev|public\.|search_path|CREATE SCHEMA/i.test(sql))
      await control.query(sql)
    }
    stage = 'independent clients'
    const connect = async () => {
      const adapter = new PrismaPg({...target,max:1,options:'-c search_path='+schema,
        connectionTimeoutMillis:15000, idleTimeoutMillis:120000},{schema})
      const db = new PrismaClient({adapter,log:[]})
      clients.push(db)
      const [row] = await db.$queryRaw<{pid:number,name:string}[]>`SELECT pg_backend_pid() AS pid,current_schema() AS name`
      assert(row?.name === schema)
      return {db,pid:row.pid,speed:20,stepMs:15000,now:()=>new Date(time)}
    }
    const left = await connect(), right = await connect()
    assert.notEqual(left.pid,right.pid)
    const db = left.db
    stage = 'fixtures'
    await db.restaurant.create({data:{id:'R901',name:'Test',description:'Synthetic',cuisine:'Test',
      city:'Pune',isOpen:true,lat:18,lng:73,openHours:'09:00-21:00',rating:4,priceBand:2}})
    await db.dish.create({data:{id:'D9001',restaurantId:'R901',name:'Test',vegType:'veg',
      jainFriendly:true,pricePaise:110000,spiceLevel:0,rating:4,prepMinutes:10}})

    // Both service transactions must demonstrably wait on locks before the gate opens.
    async function race(table:'OrderConfirmation'|'Order', id:string, a:()=>Promise<unknown>, b:()=>Promise<unknown>) {
      await control.query('BEGIN')
      let blocked = false
      const locked = await control.query(`SELECT id FROM "${table}" WHERE id=$1 FOR UPDATE`,[id])
      assert.equal(locked.rowCount,1)
      const work = Promise.allSettled([a(),b()])
      try {
        const until = Date.now()+10000
        while (Date.now()<until) {
          const rows = await control.query(
            'SELECT pid FROM unnest($1::int[]) AS t(pid) WHERE cardinality(pg_blocking_pids(pid))>0',
            [[left.pid,right.pid]])
          if (rows.rowCount === 2) {blocked=true;break}
          await delay(40)
        }
      } finally { await control.query('ROLLBACK') }
      const results = await work
      assert(blocked,'no contention observed')
      for (const r of results) if (r.status==='rejected') {
        if (!(r.reason instanceof ApiError && r.reason.status===409)) throw r.reason
      }
      return results.map(r=>r.status==='fulfilled')
    }

    for (const mode of ['ordinary','cart','policy','additional','cancel']) {
      stage = mode
      const user = await db.user.create({data:{email:randomUUID()+'@eval.invalid',isEvaluation:true,
        profile:{create:{city:'Pune',diet:'veg'}},
        addresses:{create:{label:'Test',addressLine:'Example',city:'Pune',lat:18,lng:73,isDefault:true}}}})
      const where = {userId:user.id}
      const quantity = mode==='additional' ? 2 : 1
      await mutateCart(left,user,{kind:'add',dishId:'D9001',quantity})
      const preview = await previewOrder(left,user)
      let token = preview.confirmationId
      if (mode==='additional') {
        const extra = await placeOrder(left,user,token)
        assert('confirmationId' in extra)
        token = extra.confirmationId
      }
      if (mode==='cancel') {
        const receipt = await placeOrder(left,user,token)
        assert('id' in receipt)
        time+=left.stepMs
        const results = await race('Order',receipt.id,()=>cancelOrder(left,user,receipt.id),
          ()=>trackOrder(right,user,receipt.id))
        assert(results.every(Boolean))
        const actual = await trackOrder(left,user,receipt.id)
        assert.deepEqual(actual.events.map(e=>e.status),['PLACED','ACCEPTED','CANCELLED'])
      } else {
        const conf = await db.orderConfirmation.findFirstOrThrow({where})
        const [placed,other] = await race('OrderConfirmation',conf.id,()=>placeOrder(left,user,token),
          ()=>mode==='cart' ? mutateCart(right,user,{kind:'add',dishId:'D9001',quantity:1})
            : mode==='policy' ? tightenLimits(right,user,{budget:1}) : placeOrder(right,user,token))
        const orders = await db.order.findMany({where})
        const cart = await db.cart.findUniqueOrThrow({where,include:{items:true}})
        if (mode==='cart') {
          assert(other)
          assert.equal(orders.length,placed ? 1 : 0)
          assert.equal(cart.items[0]?.quantity,placed ? 1 : 2)
        } else if (mode==='policy') {
          assert(other)
          assert.equal(orders.length,placed ? 1 : 0)
          assert.deepEqual(cart.constraints,{budget:1})
        } else {
          assert(placed!==other)
          assert.equal(orders.length,1)
          assert.equal(cart.items.length,0)
        }
        if (orders.length) assert.equal(orders[0]?.totalPaise,quantity*110000)
        assert.equal(await db.orderConfirmation.count({where:{...where,consumedAt:null,invalidatedAt:null}}),0)
      }
      console.log(mode,'PASS, both PostgreSQL backends blocked concurrently')
    }
    assert.equal(await db.dish.count(),1)
    assert.equal(await db.restaurant.count(),1)
  } finally {
    await Promise.all(clients.map(c=>c.$disconnect()))
    try {
      if (created) {
        await control.query('ROLLBACK')
        await control.query(`DROP SCHEMA "${schema}" CASCADE`)
        assert.equal((await control.query('SELECT 1 FROM pg_namespace WHERE nspname=$1',[schema])).rowCount,0)
        console.log('Isolated schema removal verified')
      }
    } finally { await control.end() }
  }
}
verify().catch((error:unknown)=>{
  const code = String((error as {code?:string})?.code)
  console.error('Contention verification failed at',stage,/^[A-Z0-9_]{4,20}$/.test(code) ? code : 'check')
  process.exitCode=1
})
