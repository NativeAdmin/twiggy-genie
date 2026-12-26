import { NextResponse } from 'next/server'
import { upstream,session,secure,web } from '../../gateway'

export const maxDuration=75
const routes=[
  /^POST auth\/(login|logout|signup)$/,
  /^(GET|PATCH) profile$/,
  /^(GET|POST) addresses$/, /^(DELETE|PATCH) addresses\/[\w-]+$/,
  /^GET restaurants\/R\d{3}\/menu$/,
  /^(GET|PATCH|DELETE) cart$/, /^POST cart\/(items|constraints\/reset)$/,
  /^(PATCH|DELETE) cart\/items\/D\d{4}$/,
  /^POST genie\/chat$/, /^(GET|POST) genie\/conversations$/,
  /^GET genie\/conversations\/[\w-]+\/messages$/,
  /^(GET|PATCH|DELETE) genie\/memory$/, /^GET orders\/[\w-]+\/events$/,
  /^GET orders$/, /^POST orders\/[\w-]+\/cancel$/,
]
const error=(status:number,code:string)=>NextResponse.json({error:code},{status})
async function handler(req:Request,{params}:{params:Promise<{path:string[]}>}){
  const {method}=req
  const path=(await params).path.join('/')
  if(!routes.some(re=>re.test(method+' '+path)))return error(404,'not_found')
  if(method!=='GET'&&(req.headers.get('origin')!==web.origin||
    req.headers.get('x-twiggy')!=='web'||!/^application\/json\b/i.test(req.headers.get('content-type')??'')))
    return error(403,'origin_rejected')
  if(Number(req.headers.get('content-length'))>32768)return error(413,'invalid_input')
  const logout=path==='auth/logout'
  let result:NextResponse
  try{
    const payload=method==='GET'?undefined:await req.text()
    if(payload && payload.length>32768)return error(413,'invalid_input')
    const streaming=path.endsWith('/events')||(path==='genie/chat'&&req.headers.get('accept')==='text/event-stream')
    // Fetch every dish before intersecting with the restaurant search's matching IDs.
    const r=await upstream(path+(path==='orders'||path.endsWith('/menu')?'?limit=50':''),method,payload,streaming?
      {signal:req.signal,cursor:req.headers.get('last-event-id')}:undefined)
    if(streaming&&r.ok&&r.headers.get('content-type')?.startsWith('text/event-stream'))
      return new NextResponse(r.body,{headers:{'Content-Type':'text/event-stream','Cache-Control':'private, no-store, no-transform','X-Accel-Buffering':'no'}})
    const data=r.status===204?{}:await r.json()
    const login=path==='auth/login'||path==='auth/signup'
    result=NextResponse.json(login&&r.ok?{user:data.user}:data,{status:r.status===204?200:r.status})
    if(login&&r.ok)result.cookies.set(session,data.token,{httpOnly:true,secure,sameSite:'lax',path:'/',maxAge:3600})
  }catch{result=error(502,'connection_lost')}
  if(logout||result.status===401)result.cookies.set(session,'',{httpOnly:true,secure,sameSite:'lax',path:'/',maxAge:0})
  result.headers.set('Cache-Control','private, no-store')
  return result
}
export {handler as GET,handler as POST,handler as DELETE,handler as PATCH}
