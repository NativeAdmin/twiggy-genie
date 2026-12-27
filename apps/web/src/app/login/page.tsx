'use client'
import {useEffect,useState} from 'react'
import {ArrowRight,Eye,EyeOff,LoaderCircle} from 'lucide-react'
import {api,explain} from '../api'
import {Brand,Bowl} from '../brand'

export default function Login(){
  const [signup,mode]=useState(false),[error,warn]=useState(''),[busy,wait]=useState(false),[visible,reveal]=useState(false)
  useEffect(()=>{if(location.search.includes('expired'))warn('Your session expired. Please sign in again.')},[])
  return <main className="login">
    <div className="poster"><Brand/><div><Bowl/><h1>Good food is just<br/>a <em>chat</em> away.</h1>
      <p>Find a dish, build your cart and follow your order in one conversation.</p></div></div>
    <section><form method="post" className="stack" key={String(signup)} onSubmit={async e=>{
      e.preventDefault()
      if(busy)return
      const fields=Object.fromEntries(new FormData(e.currentTarget))
      if(new TextEncoder().encode(String(fields.password)).length>72)return warn('Password exceeds 72 bytes.')
      wait(true);warn('')
      try{await api('auth/'+(signup?'signup':'login'),'POST',fields);location.replace('/')}
      catch(err){warn(explain(err));wait(false)}
    }}>
      <div className="mobileLogo"><Brand/></div>
      <div><h1>{signup?'Create your account':'Welcome back'}</h1>
        <p>{signup?'Set up your food preferences after signing up.':'Sign in to continue to Twiggy Genie.'}</p></div>
      {signup&&<label>Display name<input required name="displayName" maxLength={100} autoComplete="name"/></label>}
      <label>Email<input type="email" name="email" required autoComplete="email" placeholder="you@example.com"/></label>
      <label>Password<span className="password"><input type={visible?'text':'password'} name="password" required
        autoComplete={signup?'new-password':'current-password'} minLength={signup?12:1} pattern={signup?'(?=.*[a-zA-Z])(?=.*[^a-zA-Z\\s]).{12,}':undefined}/>
        <button type="button" aria-label={visible?'Hide password':'Show password'} onClick={()=>reveal(!visible)}>{visible?<EyeOff/>:<Eye/>}</button></span>
        {signup&&<small>At least 12 characters including a letter and a number or symbol.</small>}</label>
      {error&&<p role="alert">{error}</p>}
      <button className="primary" disabled={busy}>{signup?'Create account':'Sign in'}{busy?<LoaderCircle className="animate-spin"/>:<ArrowRight/>}</button>
      <div className="text-center">{signup?'Already registered?':'New to Twiggy Genie?'} <button type="button" className="link" onClick={()=>{mode(!signup);warn('');reveal(false)}}>{signup?'Sign in':'Sign up'}</button></div>
      <a className="text-center underline" href="/evaluations.html">Evaluation results</a>
    </form></section>
  </main>
}
