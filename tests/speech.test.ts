import {expect,it} from 'vitest'
import {chooseVoice,spokenText} from '../apps/web/src/app/speech.js'

it('prefers enhanced voices within the requested language and handles missing voices',()=>{
  const voices=[{name:'Standard',lang:'en-IN',default:true},{name:'Enhanced',lang:'hi_IN',default:false},
    {name:'Natural',lang:'en-IN',default:false}]
  expect(chooseVoice(voices,'en-IN')).toBe(voices[2])
  expect(chooseVoice(voices,'hi-IN')).toBe(voices[1])
  expect(chooseVoice([], 'hi-IN')).toBeUndefined()
  expect(chooseVoice(voices.slice(0,1),'hi-IN')).toBeUndefined()
})
it('speaks rupees and paise, skips markdown and trace lines and retains Hindi and Hinglish',()=>{
  expect(spokenText('**Total** ₹1,200.50\nTool trace: internal\n[Review](https://example.org)','en-IN'))
    .toBe('Total 1200 rupees and 50 paise. Review')
  expect(spokenText('कुल ₹300','hi-IN')).toBe('कुल 300 रुपये')
  expect(spokenText('Veg thali INR 250 hai','en-IN')).toBe('Veg thali 250 rupees hai')
})
