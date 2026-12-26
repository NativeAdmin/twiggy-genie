import { APICallError } from 'ai'
import { expect,it,vi } from 'vitest'
import { inferOnceMore } from '../apps/server/src/agent/provider.js'
import { nearbyName,venueKey } from '../apps/server/src/commerce/venue.js'

it('normalizes venue punctuation and limits suggestions to one close, branch-preserving match',()=>{
  expect(venueKey('Cafe–Bowl  9')).toBe('cafe bowl 9')
  expect(nearbyName('cafe bowl 9',['Cafe Bowl 90','Cafe Bowl 8'])).toBeUndefined()
  expect(nearbyName('cafe bowl',['Cafe Bowls','Cafe Owl'])).toBeUndefined()
  expect(nearbyName('cafe boll',['Cafe Bowl','Bowl'])).toBe('Cafe Bowl')
  expect(nearbyName('rice',['Dice'])).toBeUndefined()
})
function api(statusCode:number,delay='0'){
  return new APICallError({statusCode,url:'https://example.invalid',message:'unavailable',
    requestBodyValues:{},responseHeaders:{'retry-after':delay}})
}
it('honors Retry-After on temporary failure then stops after one inference retry',async()=>{
  vi.useFakeTimers()
  try{
    const infer=vi.fn().mockRejectedValueOnce(api(503,'7')).mockResolvedValueOnce('proposal')
    const observe=vi.fn()
    const result=inferOnceMore(infer,observe)
    await vi.advanceTimersByTimeAsync(6999)
    expect(infer).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(await result).toBe('proposal')
    expect(observe).toHaveBeenCalledWith({status:503,error:'provider_unavailable',ms:0,retry:true})
    const failed=vi.fn().mockRejectedValue(Object.assign(new Error(),{code:'ECONNRESET'}))
    const rejection=expect(inferOnceMore(failed)).rejects.toMatchObject({code:'ECONNRESET'})
    await vi.advanceTimersByTimeAsync(5000)
    await rejection
    expect(failed).toHaveBeenCalledTimes(2)
  }finally{vi.useRealTimers()}
})
it('does not replay quota, permanent, malformed or over-deadline errors',async()=>{
  for(const error of [api(429),api(400),api(403),api(503,'30'),new SyntaxError()]){
    const infer=vi.fn().mockRejectedValue(error)
    await expect(inferOnceMore(infer)).rejects.toBe(error)
    expect(infer).toHaveBeenCalledTimes(1)
  }
})
