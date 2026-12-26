import 'server-only'
import { cookies } from 'next/headers'

function origin(value:string){
  const u=new URL(value)
  if((process.env.VERCEL==='1' && (u.protocol!=='https:'||!u.hostname.includes('.')||u.hostname==='127.0.0.1')) || u.origin!==value || (u.protocol!=='https:' &&
    !(u.protocol==='http:'&&['localhost','127.0.0.1','[::1]'].includes(u.hostname))))
    throw Error('Invalid service origin')
  return u
}
export const web=origin(process.env.WEB_ORIGIN||'http://localhost:3000')
const backend=origin(process.env.BACKEND_ORIGIN||'http://127.0.0.1:3001')
if(web.origin===backend.origin)throw Error('Distinct service origins required')
export const secure=web.protocol==='https:'
export const session=secure?'__Host-twiggy':'twiggy-dev'
export async function upstream(path:string,method='GET',body?:string,stream?:{signal:AbortSignal,cursor:string|null}){
  const jwt=(await cookies()).get(session)?.value
  return fetch(new URL('/api/'+path,backend),{
    method,cache:'no-store',redirect:'error',signal:stream?AbortSignal.any([stream.signal,AbortSignal.timeout(65000)]):AbortSignal.timeout(65000),
    headers:{'Content-Type':'application/json',...(stream?{Accept:'text/event-stream','Last-Event-ID':stream.cursor??'0'}:{}),...(jwt?{Authorization:'Bearer '+jwt}:{})},
    ...(body?{body}:{}),
  })
}
