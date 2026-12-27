'use client'
import {useEffect,useRef,useState} from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import {ArrowUp,ArrowUpRight,ChevronDown,Flame,History,Leaf,LoaderCircle,MapPin,Menu as Bars,MessageCircle,Plus,ReceiptText,RefreshCw,Settings2,ShoppingBag,X,Clock,Wallet} from 'lucide-react'
import {Brand,Bowl,Mark} from './brand'
import {Voice} from './voice'
import {api,Problem,explain,when,type Profile,type Address,type Thread,type Turn,type Order,type Cart,type Menu} from './api'
import {Settings,type Save} from './settings'
import {chat,watch} from './streams'
import {Basket,Message,Receipt} from './cards'

const ideas=[
  {title:'Something spicy',note:'Under ₹300, no peanuts',prompt:'Something spicy under ₹300, no peanuts.',Icon:Flame},
  {title:'Jain-friendly dinner',note:'Explore vegetarian picks',prompt:'Find me a Jain-friendly dinner.',Icon:Leaf},
  {title:'Quick bites',note:'Ready in 30 minutes',prompt:'Recommend food delivered within 30 minutes.',Icon:Clock},
  {title:'Budget favourites',note:'Meals under ₹250',prompt:'Recommend dishes under ₹250.',Icon:Wallet},
]
type Panel='Account'|'Your cart'|'Orders'|'Chats'|null
type Data={profile:Profile,addresses:Address[],cart:Cart}
async function snapshot(){
  const [profile,addresses,cart]=await Promise.all([api<Profile>('profile'),api<Address[]>('addresses'),api<Cart>('cart')])
  return {profile,addresses,cart}
}
export default function Home(){
  const [data,set]=useState<Data>(),[panel,show]=useState<Panel>(null),[busy,wait]=useState(false)
  const [error,warn]=useState(''),[draft,write]=useState(''),[pending,review]=useState(false)
  const [threads,list]=useState<Thread[]>([]),[cid,select]=useState(''),[turns,display]=useState<Turn[]>([])
  const [orders,track]=useState<Order[]>([]),[thinking,think]=useState(false)
  const [progress,report]=useState(''),[limits,focusLimits]=useState(false)
  const [offline,disconnect]=useState(false)
  const active=orders.filter(o=>!['DELIVERED','CANCELLED'].includes(o.status))
  const liveIds=active.slice(0,3).map(o=>o.id).join(',')
  const lock=useRef(false), input=useRef<HTMLTextAreaElement>(null),bottom=useRef<HTMLDivElement>(null)
  const history=async()=>list((await api<{conversations:Thread[]}>('genie/conversations')).conversations)
  const refresh=async()=>track((await api<{results:Order[]}>('orders')).results)
  function run(task:()=>Promise<void>){
    if(lock.current)return
    lock.current=true;wait(true);warn('')
    void task().catch(async e=>{
      review(false)
      warn(explain(e))
      try{set(await snapshot());await refresh()}catch{set(undefined)}
    }).finally(()=>{lock.current=false;wait(false);think(false)})
  }
  useEffect(()=>{run(async()=>{const [initial]=await Promise.all([snapshot(),history(),refresh()]);set(initial)})},[])
  useEffect(()=>{bottom.current?.scrollIntoView({block:'end'})},[turns,thinking,progress])
  useEffect(()=>{
    disconnect(false)
    const subscriptions=active.slice(0,3).map(o=>watch(o.id!,o.events.at(-1)?.sequence??0,e=>{
      track(all=>all.map(v=>v.id===o.id&&e.sequence>(v.events.at(-1)?.sequence??0)?
        {...v,status:e.status,events:[...v.events,e]}:v))
    },()=>disconnect(true)))
    return ()=>subscriptions.forEach(close=>close())
  },[liveIds])
  const poll=active.length>3||offline
  useEffect(()=>{
    if(!poll)return
    const timer=setInterval(()=>{void refresh().catch(()=>disconnect(true))},15000)
    return ()=>clearInterval(timer)
  },[poll])
  if(!data)return <main className="loading"><Brand/>{error?<><p role="alert">{error}</p><button className="secondary" onClick={()=>location.reload()}>Reconnect</button></>:<LoaderCircle className="animate-spin"/>}</main>
  const {profile,cart,addresses}=data
  const setup=!profile.city||!profile.diet||!addresses.length
  const modal=setup?'Account':panel
  const address=cart.address
  const count=cart.items.reduce((n,i)=>n+i.quantity,0)
  const save:Save=(fn,close=true)=>run(async()=>{
    review(false)
    await fn()
    set(await snapshot())
    if(close)show(null)
  })
  const logout=()=>run(async()=>{try{await api('auth/logout','POST')}finally{location.replace('/login')}})
  const mutate=(path:string,method:string,body?:object)=>save(()=>api(path,method,body),false)
  const start=()=>run(async()=>{
    const t=await api<Thread>('genie/conversations','POST')
    select(t.id);display([]);review(false);write('');show(null);await history();input.current?.focus()
  })
  const open=(id:string)=>run(async()=>{
    const [m,initial]=await Promise.all([api<{messages:{role:string,content:string}[]}>('genie/conversations/'+id+'/messages'),snapshot(),refresh()])
    select(id);display(m.messages.map(v=>({role:v.role,message:v.content})));write('');review(false);show(null)
    set(initial)
  })
  const send=(raw:string):void=>{
    const message=raw.trim()
    if(!message||setup||lock.current)return
    const approval=/^(yes|confirm|confirm order|i confirm|confirm high value|yes,? place (my |the )?order|place (my |the )?order)[.!]?$/i.test(message)
    if(!pending&&approval&&/^place /i.test(message))return send('Checkout')
    if(!pending&&approval){warn('Review your current cart before confirming.');return}
    run(async()=>{
      report('');show(null);think(true);review(false);write('')
      display(prev=>[...prev,{role:'USER',message}])
      const turn=await chat({conversationId:cid||undefined,message,requestId:crypto.randomUUID(),...(approval&&pending?{previewRequestId:turns.at(-1)?.requestId}:{})},report,
        next=>set(prev=>prev?{...prev,cart:{...next,address:prev.cart.address}}:prev))
      think(false)
      select(turn.conversationId!)
      display(prev=>[...prev,turn])
      if(turn.error)warn(turn.error.startsWith('provider_')?turn.message:explain(new Problem(turn.error)))
      const dirty=turn.preview||turn.receipt||turn.error||turn.trace?.some(e=>e.tool==='add_to_cart')
      const [fresh]=await Promise.all([dirty?api<Cart>('cart'):undefined,
        turn.receipt||turn.error==='outcome_unknown'?refresh():undefined,
        !cid||!turns.length?history():undefined])
      if(fresh){
        set(prev=>prev?{...prev,cart:fresh}:prev)
        review(!!turn.preview&&turn.preview.version===fresh.version)
      }
    })
  }
  const openMenu=(id:string,matchingIds:string[])=>run(async()=>{
    const menu=await api<Menu>('restaurants/'+id+'/menu')
    menu.results=menu.results.filter(d=>matchingIds.includes(d.id))
    review(false);display(prev=>[...prev,{menu,message:menu.results.length?'':'No matching dishes are currently available.'}])
  })
  const seeOrders=()=>run(async()=>{await refresh();show('Orders')})
  const navigation=<nav className="stack">
    <button className="newChat" onClick={start}><Plus/>New chat</button>
    <button onClick={()=>send('Find restaurants')}><MapPin/>Explore restaurants</button>
    <button onClick={seeOrders}><ReceiptText/>My orders</button>
    <h5><History/>Recent chats</h5>
    <div className="threadList">{threads.length?threads.map(t=>
      <button key={t.id} onClick={()=>open(t.id)} aria-current={cid===t.id?'page':undefined}><MessageCircle/><span>{t.title||'New conversation'}<small>{when(t.updatedAt)}</small></span></button>):
      <p>Your conversations will appear here.</p>}</div>
    <button onClick={()=>show('Account')}><Settings2/>Preferences</button>
    <a className="p-2 underline" href="/evaluations.html">Evaluation results</a>
  </nav>
  const basket=<Basket settings={()=>{focusLimits(true);show("Account")}} cart={cart} mutate={mutate} checkout={()=>send('Checkout')}/>
  const alert=error&&<div className="notice" role="alert">{error}<button aria-label="Dismiss" onClick={()=>warn('')}><X/></button></div>
  return <div className="shell">
    <header>
      <button className="hamburger" aria-label="Open chats" onClick={()=>show('Chats')}><Bars/></button>
      <Brand/>
      <button className="location" onClick={()=>show('Account')}><MapPin/><span>{address?.label??'Location'} · {address?.city??profile.city}</span><ChevronDown/></button>
      <button className="trackLink" data-active={active.length>0} aria-label="Track orders" onClick={seeOrders}><ReceiptText/><span>{active.length?active.length+' active':'Orders'}</span></button>
      <button className="mobileCart" onClick={()=>show('Your cart')} aria-label={'Open cart, '+count+' items'}><ShoppingBag/><span className="count">{count}</span></button>
      <button className="avatar" aria-label="Account settings" onClick={()=>show('Account')}>{(profile.displayName||'You').slice(0,1).toUpperCase()}</button>
    </header>
    <fieldset disabled={busy} className="workspace">
      <aside className="sidebar">{navigation}</aside>
      <main className="chat">
        <div className="feed" aria-live="polite">
          {!turns.length?<div className="welcome">
            <Bowl/>
            <h1>What are you <em>craving?</em></h1>
            <p>Tell me what sounds good, or try one of these.</p>
            <div className="ideas">{ideas.map(({Icon,title,note,prompt})=><button key={title} onClick={()=>{write(prompt);input.current?.focus()}}>
              <span className="tile"><Icon/></span><span><b>{title}</b><small>{note}</small></span><ArrowUpRight/></button>)}</div>
          </div>:<div className="conversation">
            {turns.map((t,i)=>{
              const id=t.receipt?.orderId??(t.role==='ASSISTANT'?/^Order ([\w-]+) is /.exec(t.message)?.[1]:undefined)
              const current=id?orders.find(o=>o.id===id):undefined
              return <div key={i} className={t.role==='USER'?'user':'genie'}>
              {t.role!=='USER'&&<Mark/>}
              <Message turn={current?{...t,receipt:current}:t} active={pending&&i===turns.length-1} send={send} mutate={mutate} openMenu={openMenu}/>
            </div>})}
            {thinking&&<p className="flex gap-2 items-center"><LoaderCircle className="animate-spin"/> {progress||"Genie is working…"}</p>}
            <div ref={bottom}/>
          </div>}
        </div>
        <div className="composer">
          {!modal&&alert}
          {busy&&!thinking&&<small role="status">Updating…</small>}
            <Voice disabled={busy||!!modal} reply={turns.slice().reverse().find(t=>t.role!=='USER'&&t.message)?.message??''}
              append={text=>{write(old=>(old+' '+text).trim().slice(0,1200));input.current?.focus()}}/>
            <form onSubmit={e=>{e.preventDefault();send(draft)}}>
            <textarea ref={input} aria-label="Message Genie" value={draft} maxLength={1200} rows={1}
              onChange={e=>write(e.target.value)} placeholder="What sounds good today?"
              onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();send(draft)}}}/>
            <button aria-label="Send message" disabled={!draft.trim()}><ArrowUp/></button>
          </form>
          <small>Review your order before confirming. Delivery is simulated.</small>
        </div>
      </main>
      <aside className="cartPanel">{basket}</aside>
    </fieldset>
    <Dialog.Root open={!!modal} onOpenChange={open=>{if(!open&&!setup&&!busy){focusLimits(false);show(null)}}}>
      <Dialog.Portal>
        <Dialog.Overlay className="overlay"/>
        <Dialog.Content className="drawer" aria-describedby={undefined}>
          <div className="between"><Dialog.Title>{setup?'Set up your profile':modal}</Dialog.Title>
            {!setup&&<Dialog.Close aria-label="Close"><X/></Dialog.Close>}</div>
          {alert}
          <fieldset disabled={busy}>
            {modal==='Account'&&<Settings openLimits={limits} profile={profile} addresses={addresses} cart={cart} save={save} logout={logout}/>}
            {modal==='Your cart'&&basket}
            {modal==='Chats'&&navigation}
            {modal==='Orders'&&<div className="stack">
              <button className="secondary" onClick={seeOrders}><RefreshCw/>Refresh orders</button>
              {offline&&<p role="status">Live connection interrupted. Checking every 15 seconds.</p>}
              {!orders.length?<p>No orders yet. Confirm a checkout to start tracking.</p>:<h4>{active.length} active · {orders.length} recent {orders.length===1?'order':'orders'}</h4>}
              {[...active,...orders.filter(o=>!active.includes(o))].map(o=><Receipt key={o.id} order={o} cancel={id=>run(async()=>{await api('orders/'+id+'/cancel','POST');await refresh()})}/>)}
            </div>}
          </fieldset>
          {busy&&<p role="status">Updating…</p>}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  </div>
}
