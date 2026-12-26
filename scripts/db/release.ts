// Offline operator command for the first release only. Never run on service startup.
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parseEnv } from 'node:util'
import pg from 'pg'
import { developmentTarget, productionTarget } from '../../apps/server/src/config.js'
import { loadCatalog } from './catalog.js'
import { seed } from './seed.js'

const schema='twiggy_prod'
let stage='authorization'

async function release(){
  if(process.argv.length!==3 || process.argv[2]!=='--authorize-initial-production'
    || process.env.CI || process.env.RAILWAY_ENVIRONMENT_ID || process.env.VERCEL)throw Error()
  for(const file of ['.env','.env.release']){
    if(spawnSync('git',['check-ignore','-q','--',file],{stdio:'ignore'}).status!==0)throw Error()
  }
  stage='local pins'
  const dev=developmentTarget(parseEnv(readFileSync('.env','utf8')))
  const env=parseEnv(readFileSync('.env.release','utf8'))
  const url=env.RELEASE_DATABASE_URL??''
  const target=productionTarget(url,env)
  if(target.host===dev.host || target.user==='twiggy_runtime')throw Error()
  stage='local catalog'
  const catalog=loadCatalog()
  const client=new pg.Client({...target,statement_timeout:30000})
  client.on('error',()=>{process.exitCode=1})
  try{
    stage='TLS and target verification'
    await client.connect()
    const check=await client.query('SELECT current_database() AS db, current_user AS role')
    if(check.rows[0].db!==target.database||check.rows[0].role!==target.user)throw Error()
    stage='empty database and runtime role check'
    const role=await client.query("SELECT 1 FROM pg_roles WHERE rolname='twiggy_runtime' AND rolcanlogin AND NOT rolsuper AND NOT rolcreatedb AND NOT rolcreaterole AND NOT rolbypassrls AND NOT EXISTS (SELECT FROM pg_auth_members WHERE member=pg_roles.oid)")
    if(role.rowCount!==1)throw Error()
    const tables=await client.query("SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE nspname NOT LIKE 'pg_%' AND nspname<>'information_schema' AND relkind IN ('r','p','v','m','f') LIMIT 1")
    if(tables.rowCount)throw Error()
    stage='versioned migration'
    const migration=new URL(url)
    migration.search='schema='+schema+'&sslmode=require&sslaccept=strict'
    const result=spawnSync(process.execPath,[resolve('node_modules/prisma/build/index.js'),'migrate','deploy'],{
      env:{...process.env,TWIGGY_MIGRATION_URL:migration.href},stdio:'ignore',timeout:120000,
    })
    if(result.status!==0)throw Error()
    stage='schema verification'
    await client.query('SET search_path TO twiggy_prod')
    const applied=await client.query('SELECT migration_name FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL ORDER BY migration_name')
    if(applied.rows.map(r=>r.migration_name).join(',')!=='20261222000000_initial,20261223000000_identity')throw Error()
    const personal=['User','UserProfile','Address','Cart','CartItem','Order','OrderItem','OrderConfirmation','OrderStatusEvent','Conversation','Message','UserPreference']
      .map(name=>'"'+name+'"').join(', ')
    const empty=async()=>{
      for(const table of personal.split(', ')){
        if((await client.query('SELECT 1 FROM '+table+' LIMIT 1')).rowCount)throw Error()
      }
    }
    await empty()
    stage='catalog transaction'
    const summary=await seed((sql,params)=>client.query(sql,params),catalog)
    if(summary.inserted.Restaurant!==120||summary.inserted.Dish!==3000)throw Error()
    await empty()
    stage='runtime grants'
    await client.query('BEGIN')
    await client.query('GRANT USAGE ON SCHEMA twiggy_prod TO twiggy_runtime')
    await client.query('GRANT SELECT ON "Restaurant","Dish" TO twiggy_runtime')
    await client.query('GRANT SELECT,INSERT,UPDATE,DELETE ON '+personal+' TO twiggy_runtime')
    await client.query('COMMIT')
    console.log('Initial release verified. Two migrations, 120 restaurants, 3000 dishes, no personal records.')
  }finally{await client.end()}
}
release().catch(()=>{console.error('Release stopped at '+stage+'. Inspect before proceeding.');process.exitCode=1})
