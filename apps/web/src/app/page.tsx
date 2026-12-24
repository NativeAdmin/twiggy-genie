import {cookies} from 'next/headers'
import {redirect} from 'next/navigation'
import {session} from './gateway'
import Home from './home'

export default async function Page(){
  if(!(await cookies()).has(session))redirect('/login')
  return <Home/>
}
