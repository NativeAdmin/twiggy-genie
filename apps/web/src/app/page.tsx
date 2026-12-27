import {cookies} from 'next/headers'
import {redirect} from 'next/navigation'
import {session,upstream} from './gateway'
import Home from './home'

export default async function Page(){
  if(!(await cookies()).get(session)?.value)redirect('/login')
  const identity=await upstream('auth/me').catch(()=>null)
  if(identity?.status===401||identity?.status===403)redirect('/login?expired=1')
  if(!identity?.ok)return <main className="loading">Unable to verify your session. <a href="/">Try again</a></main>
  await identity.body?.cancel()
  return <Home/>
}
