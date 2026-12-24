import {Sparkle} from 'lucide-react'

export function Mark(){
  return <svg width="36" height="36" viewBox="0 0 40 40" aria-hidden="true">
    <rect width="40" height="40" rx="13" fill="#f97316"/>
    <path d="M6 19h26q-1 11-13 11T6 19m8 13h10M13 15q4-2 2-6m5 6q5-3 2-9" stroke="white" strokeWidth="2.3" strokeLinecap="round" fill="none"/>
    <path d="M30 4q0 7 6 7-6 0-6 6 0-6-6-6 6 0 6-7" fill="white"/>
  </svg>
}
export function Brand(){
  return <span className="brand"><Mark/>Twiggy<span>Genie</span></span>
}
export function Bowl(){
  return <svg className="bowl" viewBox="0 0 320 212" role="img" aria-label="Smiling Genie bowl with noodles and chopsticks">
    <ellipse cx="159" cy="194" rx="94" ry="8" fill="#f5c187" opacity=".42"/>
    <g stroke="#522e1c" strokeWidth="3.5" strokeLinejoin="round" strokeLinecap="round">
      <path d="M180 105L262 11q5-4 8 3l-84 96M199 102l89-63q7-2 5 6l-89 65" fill="#b56e40"/>
      <path d="M135 100Q120 43 66 53q7 46 69 47ZM127 94Q132 43 92 27q-14 42 35 67Z" fill="#84be60"/>
      <path d="M80 62l40 28M97 44l18 27" fill="none"/>
      <circle cx="193" cy="79" r="32" fill="#fff9e9"/><circle cx="193" cy="79" r="16" fill="#ffb21a" strokeWidth="2"/>
      <path d="M83 105q-4-26 25-31 7-19 33-11 22-11 37 13 21 2 29 24" fill="#ffce64"/>
      <path d="M93 100q5-23 26-18 9-18 27-12m-38 30q8-17 29-9 8-20 27-12m-22 21q15-14 39-6m-7-5q15-3 22 12" fill="none" stroke="#a75b20"/>
      <path d="M122 176v9q0 12 74 4l3-14" fill="#e25612"/>
      <path d="M61 102q10 83 99 83t99-83Z" fill="#ff832d"/>
      <path d="M75 112q16 50 62 58" stroke="#ffac63" strokeWidth="9" fill="none"/>
      <rect x="53" y="96" width="214" height="14" rx="7" fill="#ffac63"/>
      <path d="M121 131v5m78-5v5" strokeWidth="8"/>
      <path d="M146 138q13 22 28 0" fill="none" strokeWidth="5"/>
      <path d="M103 144h10m94 0h10" stroke="#e84f21" strokeWidth="6"/>
      <path d="M139 45q11-8 4-17t5-17m15 34q-5-7 1-14" fill="none" stroke="#ec7628"/>
    </g>
    <g fill="#ff9d21"><Sparkle x="23" y="53" width="31" height="31" stroke="none"/><Sparkle x="247" y="139" width="35" height="35" stroke="none"/><circle cx="294" cy="106" r="5"/><circle cx="58" cy="152" r="4"/></g>
  </svg>
}
