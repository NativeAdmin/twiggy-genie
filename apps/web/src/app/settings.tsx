import {useEffect,useState} from 'react'
import {MapPin, Plus, ShieldCheck, LogOut, Pencil, Trash2} from 'lucide-react'
import {api,type Profile,type Address,type Cart} from './api'

const centres:Record<string,[number,number]>={
  Pune:[18.5204,73.8567],Mumbai:[19.076,72.8777],Bengaluru:[12.9716,77.5946],
  Chennai:[13.0827,80.2707],Hyderabad:[17.385,78.4867],Delhi:[28.6139,77.209],
}
const allergens=['peanut','tree_nut','dairy','gluten','soy','egg','shellfish']
export type Save=(fn:()=>Promise<unknown>,close?:boolean)=>void
export function Settings({openLimits,profile,addresses,cart,save,logout}:{openLimits:boolean,profile:Profile,addresses:Address[],cart:Cart,save:Save,logout:()=>void}){
  const [editor,edit]=useState<Address|'new'|null>(addresses.length?null:'new')
  const current=editor==='new'?null:editor
  const [city,setCity]=useState(profile.city??'')
  const [far,flag]=useState(false)
  function distant(city:string,lat:number,lng:number){
    const point=centres[city]
    return !!point&&(Math.abs(lat-point[0]!)>1||Math.abs(lng-point[1]!)>1)
  }
  function check(form:HTMLFormElement){
    const data=new FormData(form)
    flag(!!(data.get('lat')&&data.get('lng'))&&distant(String(data.get('deliveryCity')),Number(data.get('lat')),Number(data.get('lng'))))
  }
  const cities=<><option value="">Choose city</option>{Object.keys(centres).map(c=><option key={c}>{c}</option>)}</>
  return <div className="stack settings">
    <form onInput={e=>check(e.currentTarget)} method="post" className="stack" onSubmit={e=>{
      e.preventDefault()
      const d=new FormData(e.currentTarget)
      const data={city,displayName:d.get('displayName')||null,diet:d.get('diet'),
        allergens:d.getAll('allergen'),budget:d.get('budget')?Number(d.get('budget')):null}
      const address=editor?{city:d.get('deliveryCity'),label:d.get('label'),addressLine:d.get('addressLine'),
        lat:Number(d.get('lat')),lng:Number(d.get('lng')),...(d.has('default')?{isDefault:true}:{})}:null
      save(async()=>{
        await api('profile','PATCH',data)
        if(address){
          const a=await api<Address>('addresses'+(current?'/'+current.id:''),current?'PATCH':'POST',address)
          await api('cart','PATCH',{addressId:a.id})
        }
      })
    }}>
      <div className="pair">
        <label>Display name<input name="displayName" defaultValue={profile.displayName??''} maxLength={100}/></label>
        <label>City<select required value={city} onChange={e=>setCity(e.target.value)}>{cities}</select></label>
        <label>Diet<select name="diet" required defaultValue={profile.diet??''}><option value="">Choose diet</option>
          <option value="veg">Vegetarian</option><option value="jain">Jain</option><option value="eggetarian">Eggetarian</option><option value="nonveg">Non-vegetarian</option></select></label>
        <label>Usual budget (₹)<input name="budget" type="number" min=".01" step=".01" placeholder="Optional" defaultValue={profile.budget??''}/></label>
      </div>
      <fieldset><legend>Allergens to exclude</legend><div className="flex flex-wrap gap-2 mt-2">{allergens.map(a=>
        <label className="check" key={a}><input type="checkbox" name="allergen" value={a} defaultChecked={profile.allergens.includes(a)}/>{a.replace('_',' ')}</label>)}</div>
        <small>Based on listed ingredients. Cross-contact is still possible.</small></fieldset>
      <h3><MapPin/> Delivery addresses</h3>
      {addresses.map(a=><div key={a.id} className="address"><div><b>{a.label}</b> {a.isDefault?'· Default':''}<p>{a.addressLine}, {a.city}</p>{distant(a.city,a.lat,a.lng)&&<small className="warning">Check coordinates before ordering.</small>}</div>
        <div className="flex gap-2 flex-wrap">
          {cart.address?.id===a.id?<b className="safe">Selected</b>:<button type="button" className="link" onClick={()=>save(()=>api('cart','PATCH',{addressId:a.id}))}>Deliver here</button>}
          <button type="button" aria-label={'Edit '+a.label} onClick={()=>{edit(a);flag(distant(a.city,a.lat,a.lng))}}><Pencil/></button>
          <button type="button" aria-label={'Delete '+a.label} onClick={()=>{if(confirm('Delete this address?'))save(()=>api('addresses/'+a.id,'DELETE'),false)}}><Trash2/></button>
        </div></div>)}
      {!editor&&<button type="button" className="secondary" onClick={()=>{edit('new');flag(false)}}><Plus/>Add address</button>}
      {(editor||!addresses.length)&&<div className="stack" key={current?.id??city}>
        <div className="pair"><label>Address label<input required name="label" defaultValue={current?.label??'Home'} maxLength={80}/></label>
          <label>Delivery city<select name="deliveryCity" defaultValue={current?.city??city} required onChange={e=>{
            const form=e.target.form!
            for(const field of ['lat','lng'])(form.elements.namedItem(field) as HTMLInputElement).value=''
          }}>{cities}</select></label></div>
        <label>Street and apartment<input required name="addressLine" defaultValue={current?.addressLine??''} maxLength={500} autoComplete="street-address"/></label>
        <div className="pair">{['Latitude','Longitude'].map((label,i)=><label key={label}>{label}<input required type="number" name={i?'lng':'lat'} step="any" min={i?-180:-90} max={i?180:90} defaultValue={i?current?.lng:current?.lat}/></label>)}</div>
        {far&&<p role="alert" className="warning">Coordinates look far from the selected city. Check both values or use the approximate center for a demo.</p>}
        <div><button type="button" className="link" onClick={e=>{
          const form=e.currentTarget.form!
          const point=centres[String(new FormData(form).get('deliveryCity'))]
          if(!point){(form.elements.namedItem('deliveryCity') as HTMLSelectElement).reportValidity();return}
          const lat=form.elements.namedItem('lat') as HTMLInputElement
          const lng=form.elements.namedItem('lng') as HTMLInputElement
          flag(false)
          lat.value=String(point[0]);lng.value=String(point[1])
        }}>Use approximate city center</button><small>Demo coordinates for estimated travel time. No GPS is used.</small></div>
        <label className="check"><input type="checkbox" name="default" defaultChecked={!addresses.length||!!current?.isDefault} disabled={!!current?.isDefault}/>Default address</label>
        {addresses.length>0&&<button type="button" onClick={()=>edit(null)}>Cancel address edit</button>}
      </div>}
      <button className="primary">Save preferences</button>
    </form>
    <details open={openLimits} ref={el=>{if(el&&openLimits)el.scrollIntoView()}}><summary><ShieldCheck/> Reset temporary limits</summary>
      <form method="post" className="stack mt-3" onSubmit={e=>{
        e.preventDefault()
        const d=new FormData(e.currentTarget)
        e.currentTarget.reset()
        save(()=>api('cart/constraints/reset','POST',{version:cart.version,password:d.get('password')}))
      }}><p>Only you can relax checkout limits. This resets temporary restrictions and preserves your profile. Never share a password in chat.</p>
        <label>Account password<input type="password" name="password" autoComplete="current-password" required/></label>
        <button className="secondary">Reset checkout limits</button></form>
    </details>
    {addresses.length>0&&<MealMemory/>}
    <button className="link" onClick={logout}><LogOut/>Sign out</button>
  </div>
}

type Memory={enabled:boolean,typical:number|null,dishes:{name:string,count:number}[],
  restaurants:{name:string}[],cuisines:{name:string}[],meals:{at:string,total:number,items:{name:string}[]}[]}
function MealMemory(){
  const [info,set]=useState<Memory>(),[error,warn]=useState(false),[busy,lock]=useState(false)
  useEffect(()=>{let live=true;api<Memory>('genie/memory').then(v=>{if(live)set(v)}).catch(()=>warn(true))
    return ()=>{live=false}},[])
  async function change(enabled:boolean){
    lock(true)
    try{
      await api('genie/memory',enabled?'PATCH':'DELETE',enabled?{enabled}:{})
      set(await api<Memory>('genie/memory'))
    }catch{warn(true)}finally{lock(false)}
  }
  return <details><summary>Meal memory</summary>
    <p>Based on up to 30 delivered orders. Turning memory off resets suggestions and keeps receipts.</p>
    {error?<p role="alert">Reopen settings to check memory.</p>:info&&<div className="stack">
      {info.enabled&&info.typical!=null?<><p>Typical spend ₹{info.typical}</p>
        <p>Top dishes · {info.dishes.map(d=>d.name+' × '+d.count).join(', ')}</p>
        <p>Restaurants · {info.restaurants.map(r=>r.name).join(', ')}</p>
        <p>Cuisines · {info.cuisines.map(r=>r.name).join(', ')}</p>
        <b>Recent meals</b>{info.meals.map((m,i)=><p key={i}>{new Date(m.at).toLocaleDateString()} · {m.items.map(d=>d.name).join(', ')} · ₹{m.total}</p>)}
        <small>Try “Something like my last order” or “Order my usual”.</small></>:<p>{info.enabled?'No delivered meals yet.':'Memory off'}</p>}
      <button className="secondary" disabled={busy} onClick={()=>change(!info.enabled)}>{info.enabled?'Reset and turn off memory':'Enable for future orders'}</button>
    </div>}
  </details>
}
