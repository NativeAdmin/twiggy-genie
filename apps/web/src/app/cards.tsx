import {useEffect,useState} from 'react'
import {ShoppingBag,Minus,Plus,ArrowRight,Clock,ShieldCheck,Star,Utensils,Store,Check,ChevronDown,Activity,Trash2,MapPin} from 'lucide-react'
import {money,when,type Cart,type Order,type Turn,type Item} from './api'

type Mutate=(path:string,method:string,data?:object)=>void
function Lines({items,mutate}:{items:Item[],mutate?:Mutate}){
  return <div className="lines">{items.map(i=><div key={i.dishId} className="line">
    <div className="flex-1"><b>{i.name}</b><p>{i.quantity} × {money(i.unitPrice)}</p></div>
    {mutate&&<div className="stepper">
      <button aria-label={'Decrease '+i.name} onClick={()=>i.quantity===1?mutate('cart/items/'+i.dishId,'DELETE'):mutate('cart/items/'+i.dishId,'PATCH',{quantity:i.quantity-1})}>{i.quantity===1?<Trash2/>:<Minus/>}</button>
      {i.quantity}<button aria-label={'Increase '+i.name} disabled={i.quantity>=99} onClick={()=>mutate('cart/items/'+i.dishId,'PATCH',{quantity:i.quantity+1})}><Plus/></button>
    </div>}<b>{money(i.subtotal)}</b>
  </div>)}</div>
}
export function Totals({cart}:{cart:Cart}){
  return <><div className="between"><span>Delivery fee</span>{money(cart.deliveryFee)}</div>
    {cart.etaMinutes!=null&&<div className="between"><span>Estimated delivery</span>{cart.etaMinutes} min</div>}
    <div className="between total"><strong>Total</strong><strong>{money(cart.total)}</strong></div>
    {cart.warnings.map(w=><p className="warning" key={w.code}>Above your usual {money(w.preference)} budget.</p>)}
    {cart.violations.map(v=><p className="warning" key={v}>{v.replaceAll('_',' ')}</p>)}</>
}
export function Basket({cart,mutate,checkout,settings}:{settings:()=>void,cart:Cart,mutate:Mutate,checkout:()=>void}){
  const c=cart.constraints
  const rules=[c.diet,...c.allergens.map(v=>'No '+v.replace('_',' ')),c.budget&&money(c.budget)+' limit',c.maxEta&&c.maxEta+' min max'].filter(Boolean)
  return <section className="basket stack" aria-label="Shopping cart">
    <div className="between"><h3><ShoppingBag/>Your cart <span className="count">{cart.items.reduce((a,i)=>a+i.quantity,0)}</span></h3>
    {!!cart.items.length&&<button className="link" onClick={()=>{if(confirm('Clear every item?'))mutate('cart','DELETE')}}>Clear</button>}</div>
    {rules.length>0&&<p className="warning">Temporary limits · {rules.join(' · ')}<br/><button className="link" onClick={settings}>Review or reset limits</button></p>}
    {cart.items.length?<><b>{cart.restaurant?.name}</b><Lines items={cart.items} mutate={mutate}/>
      <Totals cart={cart}/>{cart.eligible&&<small className="safe"><ShieldCheck/> Passes current catalog checks</small>}
      <button className="primary" disabled={!cart.eligible||!cart.address} onClick={checkout}>Review order <ArrowRight/></button>
      {!cart.address&&<p>Choose a delivery address in settings.</p>}
    </>:<div className="empty"><div><ShoppingBag size={34}/></div><h4>Your cart is empty</h4><p>Ask Genie for ideas and add a dish to get started.</p></div>}
  </section>
}
export function Receipt({order,cancel}:{order:Order,cancel?:(id:string)=>void}){
  const {events,status,simulation}=order
  const terminal=status==='DELIVERED'||status==='CANCELLED'
  const [now,setNow]=useState(()=>Date.now())
  useEffect(()=>{
    if(terminal||!simulation)return
    let timer:ReturnType<typeof setTimeout>
    const deadline=Date.parse(simulation.arrival)
    function update(){
      const current=Date.now()
      setNow(current)
      if(current<deadline)timer=setTimeout(update,(deadline-current)%1000+1)
    }
    update()
    return ()=>clearTimeout(timer)
  },[terminal,simulation])
  const left=simulation?Math.max(0,Math.ceil((Date.parse(simulation.arrival)-now)/1000)):0
  const steps=['PLACED','ACCEPTED','PREPARING','OUT_FOR_DELIVERY','DELIVERED']
  return <article className="card stack receipt">
    <b>{order.items[0]?.restaurant}</b>
    <div className="between"><h3 aria-live="polite">{status.replaceAll('_',' ')}</h3><b>{money(order.total)}</b></div>
    <small>Order #{order.id??order.orderId}</small>
    <Lines items={order.items}/>
    <p>Simulated delivery · Original estimate {order.etaMinutes} min</p>
    {!terminal&&simulation&&<div className="arrival">
      <strong>{simulation.mode==='demo'?'Demo':'Real-time simulation'} · {left?Math.floor(left/60)+':'+String(left%60).padStart(2,'0')+' remaining':'Awaiting delivery update'}</strong>
      <small>Scheduled arrival {new Date(simulation.arrival).toLocaleTimeString('en-IN')}</small>
    </div>}
    <ol>{events.map(event=><li key={event.sequence} className="between"><span><Check/>{event.status.replaceAll('_',' ')}</span>{new Date(event.at).toLocaleString('en-IN')}</li>)}
      {!terminal&&steps.slice(steps.indexOf(status)+1).map(step=><li key={step} className="upcoming">{step.replaceAll('_',' ')}</li>)}</ol>
    {cancel&&order.id&&['PLACED','ACCEPTED'].includes(status)&&<button className="secondary" onClick={()=>{if(confirm('Cancel this order?'))cancel(order.id!)}}>Cancel order</button>}
  </article>
}
function Approval({turn,active,send}:{turn:Turn,active:boolean,send:(s:string)=>void}){
  const p=turn.preview!
  const additional=turn.pendingStage==='additional'
  const [expired,expire]=useState(false)
  const [ready,enable]=useState(false)
  useEffect(()=>{
    const timer=setTimeout(()=>expire(true),Math.max(0,Date.parse(p.expiresAt)-Date.now()))
    const guard=setTimeout(()=>enable(true),700)
    return ()=>{clearTimeout(timer);clearTimeout(guard)}
  },[p.expiresAt])
  return <article className="card stack preview">
    <h3>{additional?'Additional approval required':'Review your order'}</h3>
    <strong>{p.restaurant?.name}</strong><Lines items={p.items}/>
    <p><MapPin/>{p.address?.label} · {p.address?.addressLine}{p.address?.city!==p.address?.addressLine?', '+p.address?.city:''}</p>
    <Totals cart={p}/>
    {active&&!expired?<><small>Expires {when(p.expiresAt)}</small>
      {p.total>2000&&<p className="warning">{additional?'This final approval places your order.':'Above ₹2,000. Another approval will be required.'}</p>}
      <button className="primary" disabled={!ready} onClick={()=>send(additional?'confirm high value':'confirm')}>
        {additional?'Approve high value':p.total>2000?'Continue approval':'Confirm order'} · {money(p.total)}</button>
      <button onClick={()=>send('decline')}>Decline</button></>:<small>{expired?'Expired. Request a fresh preview.':'Previous preview'}</small>}
  </article>
}
export function Message({turn,active,send,mutate,openMenu}:{turn:Turn,active:boolean,send:(s:string)=>void,mutate:Mutate,openMenu:(id:string,ids:string[])=>void}){
  if(turn.role==='USER')return <p className="bubble">{turn.message}</p>
  return <article className="answer">
    {!turn.preview&&!turn.receipt&&!turn.menu?.results.length&&!turn.restaurants?.results.length&&<p>{turn.message}</p>}
    {turn.menu&&<h3>{turn.menu.restaurant.name} · {turn.menu.restaurant.cuisine}</h3>}
    {(turn.restaurants||turn.menu)&&<div className="results">{(turn.restaurants?.results??turn.menu?.results??[]).map(v=>
      <div className="card food" key={v.id}>
        <div className="between"><span className="tile">{'cuisine' in v?<Store/>:<Utensils/>}</span><span className="rating"><Star/>{v.rating}</span></div>
        <h4>{v.name}</h4>
        {'cuisine' in v?<p>{v.cuisine}</p>:<>
          <p>{v.vegType}{v.jainFriendly?' · Jain friendly':''} · Spice {v.spiceLevel}/5</p>
          <small>Listed allergens · {v.allergens.map(a=>a.replace('_',' ')).join(', ')||'None listed'}</small></>}
        <small><Clock/> {v.isOpen?v.etaMinutes==null?'Open · ETA unavailable':v.etaMinutes+' min':'Closed'}</small>
        <div className="between"><b>{'cuisine' in v?'From ':''}{money(v.price)}</b>
          {'cuisine' in v?<button className="secondary" onClick={()=>openMenu(v.id,v.matchingDishIds)}>Menu</button>:
            <button className="secondary" disabled={!v.isOpen} onClick={()=>mutate('cart/items','POST',{dishId:v.id,quantity:1})}><Plus/>Add</button>}</div>
      </div>)}</div>}
    {turn.menu&&<small>Listed ingredients only. Cross-contact is possible.</small>}
    {turn.preview&&<Approval turn={turn} active={active} send={send}/>}
    {turn.receipt&&<Receipt order={turn.receipt}/>}
    {turn.cart&&!turn.receipt&&turn.cart.items.length>0&&<div className="card stack"><Lines items={turn.cart.items}/><Totals cart={turn.cart}/></div>}
    {!!turn.trace?.length&&<details className="trace"><summary><Activity/>{turn.trace.length} tool {turn.trace.length===1?'call':'calls'}<ChevronDown/></summary>
      {turn.trace.map((e,i)=><div className="between" key={i}><span>{e.tool.replaceAll('_',' ')} {e.operation}</span><span>{e.matchedDishCount!=null?e.matchedDishCount+" matches · ":""}{e.status} · {e.ms} ms</span></div>)}</details>}
  </article>
}
