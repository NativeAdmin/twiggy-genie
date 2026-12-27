import { test,expect,type Page } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'

const artifacts=resolve('../../artifacts/phase11b')
const button=(page:Page,name:string|RegExp)=>page.getByRole('button',{name,exact:typeof name==='string'})
async function shot(page:Page,file:string){
  await mkdir(artifacts,{recursive:true})
  await page.screenshot({path:resolve(artifacts,file+'.png'),animations:'disabled'})
}
// The shared local backend accepts ten registrations per IP per minute.
const registrations:number[]=[]
async function signup(page:Page){
  const email=randomUUID()+'@example.invalid',password=randomUUID()+'Ab3'
  await page.goto('/')
  await expect(page).toHaveURL(/\/login/)
  await button(page,'Sign up').click()
  await page.getByLabel('Display name').fill('Asha')
  await page.getByLabel('Email').fill(email)
  await page.locator('input[name=password]').fill(password)
  if(registrations.length===10){
    const remaining=registrations.shift()!+61000-Date.now()
    if(remaining>0)await new Promise(resolve=>setTimeout(resolve,remaining))
  }
  registrations.push(Date.now())
  await button(page,'Create account').click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.getByRole('combobox',{name:'City',exact:true}).selectOption('Pune')
  await page.getByRole('combobox',{name:'Diet',exact:true}).selectOption('veg')
  await page.getByLabel('peanut').check()
  await page.getByLabel('Street and apartment').fill('Demo address')
  await button(page,'Use approximate city center').click()
  await button(page,'Save preferences').click()
  await expect(page.getByRole('dialog')).toBeHidden()
  const cookies=await page.context().cookies()
  expect(cookies.some(c=>c.name.startsWith('twiggy')&&c.httpOnly&&c.sameSite==='Lax')).toBeTruthy()
  return {email,password}
}
async function chat(page:Page,message:string){
  const input=page.getByLabel('Message Genie')
  await input.fill(message)
  const response=page.waitForResponse(r=>r.url().endsWith('/api/genie/chat'))
  await input.press('Enter')
  const r=await response
  expect(r.ok()).toBeTruthy()
  expect(r.headers()['content-type']).toContain('text/event-stream')
  const frames=(await r.text()).split('\n\n').filter(Boolean)
  expect(frames.at(-1)).toContain('event: final')
  expect(frames.join('')).not.toMatch(/confirmationId|Bearer |pendingConfirmationId/)
  const result=JSON.parse(frames.at(-1)!.split('data: ')[1]!)
  expect(frames.filter(x=>x.startsWith('event: tool-start'))).toHaveLength(result.trace.length)
  expect(JSON.stringify(result)).not.toMatch(/confirmationId|Bearer |pendingConfirmationId/)
  await expect(input).toBeEnabled()
  return result
}
async function orders(page:Page){
  const response=await page.request.get('/api/orders')
  expect(response.ok()).toBeTruthy()
  return (await response.json()).results
}
test('voice draft needs review and explicit send, with independent playback controls',async({page})=>{
  await page.addInitScript(()=>{
    class Recognition{
      onresult?: (event:unknown)=>void
      onend?:()=>void
      onstart?:()=>void
      start(){this.onstart?.()}
      abort(){}
      stop(){this.onresult?.({results:[[{transcript:'Recommend a meal'}]]});this.onend?.()}
    }
    Object.defineProperty(window,'SpeechRecognition',{value:Recognition,configurable:true})
    // Native utterances only accept native SpeechSynthesisVoice objects.
    Object.defineProperty(window,'SpeechSynthesisUtterance',{value:class {
      constructor(public text:string){}
    }})
    const synth=Object.assign(new EventTarget(),{
      getVoices:()=>[] as SpeechSynthesisVoice[],cancel(){},
      speak(s:SpeechSynthesisUtterance){document.body.dataset.spoken=s.voice?.name}
    })
    Object.defineProperty(window,'speechSynthesis',{value:synth})
  })
  await signup(page)
  let sent=0
  page.on('request',r=>{if(r.url().endsWith('/api/genie/chat'))sent++})
  await page.getByLabel('Voice language').selectOption('hi-IN')
  await button(page,'Dictate').click()
  await expect(page.getByText('Listening…')).toBeVisible()
  await button(page,'Stop recording').click()
  await expect(page.getByLabel('Message Genie')).toHaveValue('Recommend a meal')
  expect(sent).toBe(0)
  await chat(page,'Recommend dinner')
  expect(sent).toBe(1)
  await expect(page.getByLabel('Voice language')).toHaveValue('hi-IN')
  await page.evaluate(()=>{
    speechSynthesis.getVoices=()=>[{name:'Natural',lang:'hi-IN'} as SpeechSynthesisVoice]
    speechSynthesis.dispatchEvent(new Event('voiceschanged'))
  })
  await button(page,'Read aloud').click()
  await expect(page.locator('body')).toHaveAttribute('data-spoken','Natural')
  await button(page,'Stop playback').click()
  await shot(page,'voice-desktop')
  await page.setViewportSize({width:390,height:844})
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  await shot(page,'voice-mobile')
  // Continue with this isolated voice user. Check re-renders, navigation and stale callbacks.
  await page.evaluate(()=>{
    class Speech{
      continuous=false
      interimResults=false
      onstart?:()=>void
      onresult?:(e:unknown)=>void
      start(){
        if(!this.continuous||!this.interimResults)throw Error()
        this.onstart?.()
        this.onresult?.({results:[Object.assign([{transcript:'Review'}],{isFinal:false})]})
      }
      abort(){setTimeout(()=>this.onresult?.({results:[[{transcript:'confirm'}]]}),50)}
    }
    Object.defineProperty(window,'SpeechRecognition',{value:Speech})
  })
  await page.setViewportSize({width:1440,height:960})
  await button(page,'Dictate').click()
  await page.getByLabel('Message Genie').fill('Draft')
  await expect(page.getByLabel('Interim transcript')).toHaveValue('Review')
  await button(page,'Cancel dictation').click()
  await button(page,'Dictate').click()
  await button(page,'New chat').click()
  await expect(button(page,'Dictate')).toBeEnabled()
  await expect(page.getByLabel('Message Genie')).toHaveValue('')
  expect(await orders(page)).toHaveLength(0)
})
test('voice errors are actionable, sanitized and preserve the draft under served microphone policy',async({page})=>{
  await page.addInitScript(()=>{
    class Recognition{
      onerror?:(event:{error:string,message:string})=>void
      start(){
        const error=document.body.dataset.failure!
        if(error==='NotAllowedError')throw new DOMException('private diagnostic',error)
        this.onerror?.({error,message:'private diagnostic'})
      }
    }
    Object.defineProperty(window,'SpeechRecognition',{value:Recognition})
  })
  await signup(page)
  const response=await page.reload()
  expect(response?.ok()).toBeTruthy()
  expect(response?.headers()['permissions-policy']??'').not.toMatch(/microphone\s*=\s*\(\s*\)/)
  expect(await page.evaluate(()=>window.isSecureContext &&
    (document as Document & {featurePolicy:{allowsFeature:(key:string)=>boolean}}).featurePolicy.allowsFeature('microphone'))).toBe(true)
  let sent=0
  page.on('request',r=>{if(r.url().endsWith('/api/genie/chat'))sent++})
  const draft=page.getByLabel('Message Genie')
  await draft.fill('Review this first')
  for(const [code,label] of Object.entries({
    'not-allowed':'Microphone access denied',NotAllowedError:'Microphone access denied',
    'audio-capture':'No microphone available','no-speech':'No speech detected',
    network:'Speech service network error','service-not-allowed':'Speech service blocked',
    'language-not-supported':'Speech language unavailable','private diagnostic':'Dictation stopped',
  })){
    await page.evaluate(value=>{document.body.dataset.failure=value},code)
    await button(page,'Dictate').click()
    await expect(page.locator('.voice [role=status]')).toContainText(label)
    await expect(page.locator('.voice')).not.toContainText('private diagnostic')
    await expect(draft).toHaveValue('Review this first')
  }
  expect(sent).toBe(0)
})
test('speech recognition unavailable keeps text ordering usable',async({page})=>{
  await page.addInitScript(()=>{
    for(const name of ['SpeechRecognition','webkitSpeechRecognition'])Object.defineProperty(window,name,{value:undefined})
  })
  await signup(page)
  await expect(page.getByText(/Voice input unavailable/)).toBeVisible()
  await expect(page.getByLabel('Message Genie')).toBeEditable()
})
test('signup, onboarding, keyboard, secure cookie, settings, logout and login',async({page})=>{
  const {email,password}=await signup(page)
  expect((await page.request.post('/api/cart/items',{data:{dishId:'D9001'}})).status()).toBe(403)
  expect((await page.request.post('/api/orders',{data:{}})).status()).toBe(404)
  await page.reload()
  await expect(page.getByRole('heading',{name:/craving/})).toBeVisible()
  await shot(page,'desktop')
  await button(page,'Account settings').focus()
  await page.keyboard.press('Enter')
  await expect(page.getByLabel('peanut')).toBeChecked()
  await page.getByLabel('dairy').check()
  await button(page,'Save preferences').click()
  await button(page,'Account settings').click()
  await expect(page.getByLabel('dairy')).toBeChecked()
  await button(page,'Sign out').click()
  await page.waitForURL('**/login')
  expect((await page.request.get('/api/profile')).status()).toBe(401)
  expect((await page.context().cookies()).some(c=>c.name==='twiggy-dev')).toBe(false)
  await page.getByLabel('Email').fill(email)
  await page.locator('input[name=password]').fill(password)
  await button(page,'Sign in').click()
  await expect(page.getByLabel('Message Genie')).toBeVisible()
  await page.context().clearCookies()
  await button(page,'New chat').click()
  await expect(page.locator('main [role=alert]')).toContainText('expired')
})
test('discovery, real menu, mixed cart rejection, ordinary checkout and cancellation',async({page})=>{
  await signup(page)
  await button(page,'New chat').click()
  const r=await chat(page,'Find restaurants')
  expect(r.trace[0].tool).toBe('search_restaurants')
  await page.locator('.food').filter({hasText:'Garden Kitchen'}).getByText('Menu').click()
  await expect(page.getByText('Peanut salad')).toHaveCount(0)
  await page.locator('.food').filter({hasText:'Garden thali'}).getByRole('button').click()
  await expect(button(page,'Increase Garden thali')).toBeEnabled()
  await button(page,'Increase Garden thali').click()
  await expect(page.locator('.basket .total')).toContainText('298')
  await page.locator('.food').filter({hasText:'Saffron Table'}).getByText('Menu').click()
  await page.locator('.food').filter({hasText:'Lemon rice'}).getByRole('button').click()
  await expect(page.locator('main [role=alert]')).toContainText('another restaurant')
  await button(page,'Review order').click()
  const confirm=button(page,/Confirm order/)
  await expect(confirm).toBeEnabled()
  expect(await orders(page)).toHaveLength(0)
  await shot(page,'desktop-checkout')
  await confirm.dblclick()
  await expect(page.locator('.receipt h3')).toHaveText('PLACED')
  expect(await orders(page)).toHaveLength(1)
  await button(page,'My orders').click()
  await expect(page.getByRole('dialog').locator('li').first()).toContainText('PLACED')
  await expect(page.getByRole('dialog').locator('.upcoming')).toHaveCount(4)
  await expect(page.getByRole('dialog').locator('.arrival')).toContainText('Demo')
  await shot(page,'desktop-tracking')
  await page.setViewportSize({width:390,height:844})
  await shot(page,'mobile-tracking')
  await page.setViewportSize({width:1440,height:960})
  page.once('dialog',d=>d.accept())
  await button(page,'Cancel order').click()
  await expect(page.getByRole('dialog').locator('.receipt h3')).toHaveText('CANCELLED')
  await button(page,'Close').click()
  await expect(page.locator('main .receipt h3')).toHaveText('CANCELLED')
})
test('two separate approvals and no automatic high-value purchase',async({page})=>{
  await signup(page)
  await chat(page,'Recommend a meal')
  await page.locator('.food').filter({hasText:'Celebration feast'}).getByRole('button').click()
  await button(page,'Review order').click()
  await button(page,/Continue approval/).dblclick()
  const final=button(page,/Approve high value/)
  await expect(final).toBeEnabled()
  expect(await orders(page)).toHaveLength(0)
  await final.click()
  await expect(page.locator('.receipt h3')).toHaveText('PLACED')
  expect(await orders(page)).toHaveLength(1)
})
test('restores live receipts across refresh, chat changes and a second active order',async({page})=>{
  await signup(page)
  for(let i=0;i<2;i++){
    await button(page,'New chat').click()
    await chat(page,'Recommend dinner')
    await page.locator('.food').first().getByRole('button').click()
    await button(page,'Review order').click()
    await button(page,/Confirm order/).click()
    await expect(page.locator('.receipt h3')).toHaveText('PLACED')
  }
  await page.reload()
  await expect(button(page,'Track orders')).toContainText('2 active')
  await page.locator('.threadList button').first().click()
  await expect(page.locator('main .receipt')).toBeVisible()
  await button(page,'Track orders').click()
  await expect(page.getByRole('dialog').locator('.receipt')).toHaveCount(2)
})
test('mobile suggestions, cart drawer, decline, recovery and history',async({page})=>{
  await page.setViewportSize({width:390,height:844})
  await signup(page)
  await shot(page,'mobile')
  await button(page,/Something spicy/).click()
  await expect(page.getByLabel('Message Genie')).toHaveValue(/spicy/)
  await chat(page,'Recommend dinner')
  await expect(page.locator('.food').first()).toBeVisible()
  await page.locator('.food').filter({hasText:'Garden thali'}).getByRole('button').click()
  await button(page,/Open cart, 1/).click()
  await button(page,'Review order').click()
  await expect(button(page,'Decline')).toBeEnabled()
  await shot(page,'mobile-checkout')
  await button(page,'Decline').click()
  await expect(page.getByText(/Checkout stopped/)).toBeVisible()
  expect(await orders(page)).toHaveLength(0)
  await chat(page,'Unavailable')
  await expect(page.locator('main [role=alert]')).toContainText('Genie could not complete this request.')
  await expect(page.locator('main [role=alert]')).not.toContainText('quota')
  await button(page,'Open chats').click()
  await page.getByRole('dialog').locator('.threadList button').first().click()
  await expect(page.getByRole('dialog')).toBeHidden()
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy()
})

test('rejects a stale tab approval after a newer preview',async({page})=>{
  await signup(page)
  await chat(page,'Recommend a meal')
  await page.locator('.food').filter({hasText:'Garden thali'}).getByRole('button').click()
  const preview=await chat(page,'Checkout')
  const newer=await page.request.post('/api/genie/chat',{headers:{Origin:'http://127.0.0.1:3180','X-Twiggy':'web'},
    data:{conversationId:preview.conversationId,requestId:randomUUID(),message:'Checkout'}})
  expect(newer.status()).toBe(200)
  expect((await newer.json()).pendingStage).toBe('preview')
  await button(page,/Confirm order/).click()
  await expect(page.locator('.notice')).toContainText('preview changed')
  expect(await orders(page)).toHaveLength(0)
})

test('fresh desktop and mobile sessions see login, private data stays protected and results are public',async({browser,baseURL})=>{
  for(const width of [1280,390]){
    const p=await browser.newPage({baseURL:baseURL!,viewport:{width,height:850},isMobile:width===390})
    try{
      const writes:string[]=[]
      p.on('request',r=>{if(r.method()==='POST')writes.push(new URL(r.url()).pathname)})
      await p.goto('/')
      await expect(p).toHaveURL(/\/login$/)
      await expect(p.getByLabel('Email')).toBeVisible()
      await expect(button(p,'Sign up')).toBeVisible()
      expect(writes).toEqual([])
      for(const path of ['profile','cart','addresses','orders','genie/conversations','genie/memory']){
        const response=await p.request.get('/api/'+path)
        expect(response.status()).toBe(401)
        expect(response.headers()['cache-control']).toContain('no-store')
      }
      for(const path of ['auth/demo','eval/token'])expect((await p.request.post('/api/'+path)).status()).toBe(404)
      await p.getByText('Evaluation results').click()
      await expect(p.locator('strong')).toHaveText('95%')
      await expect(p.locator('main')).toContainText('38 / 40')
      await expect(p.locator('main')).toContainText('0.007434')
      expect(await p.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
      await p.context().addCookies([{name:'twiggy-dev',value:'invalid',url:baseURL!}])
      await p.goto('/')
      await expect(p).toHaveURL(/login\?expired/)
    }finally{await p.close()}
  }
})
test('independent accounts retain separate cart and conversation state after refresh',async({page,browser,baseURL})=>{
  const second=await browser.newPage({baseURL:baseURL!})
  try{
    await signup(page)
    await signup(second)
    await chat(page,'Recommend dinner')
    await page.locator('.food').filter({hasText:'Garden thali'}).getByRole('button').click()
    await expect(button(page,'Increase Garden thali')).toBeEnabled()
    await page.reload()
    await expect(button(page,'Increase Garden thali')).toBeEnabled()
    const fetchData=async(p:Page,path:string)=>{
      const response=await p.request.get('/api/'+path)
      expect(response.ok()).toBe(true)
      expect(response.headers()['cache-control']).toContain('private, no-store')
      return response.json()
    }
    expect((await fetchData(second,'cart')).items).toHaveLength(0)
    expect((await fetchData(second,'genie/conversations')).conversations).toHaveLength(0)
    expect((await fetchData(page,'genie/conversations')).conversations).toHaveLength(1)
    expect((await fetchData(second,'addresses'))[0].id).not.toBe((await fetchData(page,'addresses'))[0].id)
    await button(page,'Account settings').click()
    await button(page,'Sign out').click()
    await page.waitForURL('**/login')
    await fetchData(second,'profile')
  }finally{await second.close()}
})
test('coordinate warning, streaming constraints and private memory control',async({page})=>{
  await signup(page)
  await button(page,'Account settings').click()
  await button(page,'Edit Home').click()
  await page.locator('input[name=lat]').fill('0')
  await expect(page.getByText(/Coordinates look far/)).toBeVisible()
  await button(page,'Use approximate city center').click()
  await expect(page.getByText(/Coordinates look far/)).toHaveCount(0)
  await page.getByText('Meal memory',{exact:true}).click()
  await button(page,'Reset and turn off memory').click()
  await expect(page.getByText('Memory off')).toBeVisible()
  await button(page,'Close').click()
  await chat(page,'Vegetarian under ₹300, no soy, within 30 minutes')
  const limits=page.locator('.basket .warning').first()
  for(const v of ['veg','No soy','300','30 min'])await expect(limits).toContainText(v)
  await button(page,'Review or reset limits').click()
  await expect(page.getByLabel('Account password')).toBeVisible()
})
