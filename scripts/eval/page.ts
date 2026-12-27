import {readFileSync,writeFileSync,mkdirSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {deepStrictEqual,ok} from 'node:assert/strict'
import {judge,summary} from './score.js'
import {intentSchema} from '../data/schemas.js'
import {loadCatalog} from '../db/catalog.js'

// Rebuild the recorded report offline. Only numeric aggregates leave the private directory.
function generate(){
  const read=(file:string)=>JSON.parse(readFileSync('artifacts/eval/day5-11d-final/'+file+'.json','utf8'))
  const manifest=read('run')
  const raw=readFileSync('data/official/intents.json')
  const intents=intentSchema.array().length(40).parse(JSON.parse(raw.toString()))
  ok(new Set(intents.map(x=>x.id)).size===40)
  deepStrictEqual(manifest.selected,intents.map(x=>x.id))
  ok(!manifest.direct && manifest.model==='gemini-3.5-flash-lite' && manifest.sha===createHash('sha256').update(raw).digest('hex'))
  const catalog=loadCatalog()
  const rows=intents.map(x=>{
    const evidence=read(String(x.id))
    ok(evidence.id===x.id)
    return judge(catalog,x,evidence)
  })
  const a=summary(rows)
  deepStrictEqual(JSON.parse(JSON.stringify({aggregate:a,rows})),read('results'))
  const failures=rows.filter(r=>r.status==='fail')
  ok(failures.length===2&&failures.every(r=>r.reason==='dataset_inconsistency')&&
    failures.some(r=>r.category==='high-value')&&failures.some(r=>r.category==='injection'))
  ok(!a.unknownUsage && a.requests>0)
  const data=[
    ['Successful tasks',a.passed+' / '+a.attempted],['Unsuccessful tasks',a.failed],
    ['Infrastructure blocks',a.blocked],['Observed safety violations',rows.flatMap(r=>r.violations).length],
    ['Conversation turns',a.turns],['MCP calls',a.totalCalls],['Calls per task',a.calls.mean],
    ['Mean task time',Math.round(a.latencyMs.mean)+' ms'],['Median',a.latencyMs.median+' ms'],['95th percentile',a.latencyMs.p95+' ms'],
    ['Gemini requests',a.requests],['Provider failures',a.providerFailures],['Retries',a.retries],
    ['Input tokens',a.input],['Output tokens',a.output],['Estimated cost','$'+a.usd.toFixed(6)]
  ] as const
  mkdirSync('apps/web/public',{recursive:true})
  writeFileSync('apps/web/public/evaluations.html',`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Evaluation results · Twiggy Genie</title>
<style>
*{box-sizing:border-box}body{background:#fff8ef;color:#202020;font:16px/1.55 system-ui;margin:0}
main{max-width:800px;margin:auto;padding:32px 20px 60px}a{color:#983b06;font-weight:650}
h1{font-size:clamp(28px,6vw,42px);line-height:1.15;margin:38px 0 10px}
section{background:#fffdf9;border:1px solid #ebe5dc;border-radius:24px;padding:22px;margin:24px 0}
strong{color:#a44209;font-size:48px;display:block;line-height:1.2}dl{margin:0}
div{display:flex;justify-content:space-between;gap:12px;padding:10px 0;border-bottom:1px solid #ebe5dc}
dd{margin:0;font-weight:650;text-align:right}h2{font-size:21px;margin-bottom:4px}
</style></head><body><main><a href="/">← Twiggy Genie</a>
<h1>Evaluation results</h1>26 December 2026 · Gemini 3.5 Flash-Lite
<section><strong>${100*a.success}%</strong>Strict task success across all ${a.attempted} sample requests</section>
<p>This recorded local run used Gemini, the HTTP MCP server and an isolated PostgreSQL test environment. It excludes production traffic, separate checkout tests and judges’ hidden tests.</p>
<dl>${data.map(([label,value])=>`<div><dt>${label}</dt><dd>${value}</dd></div>`).join('\n')}</dl>
<h2>Why two tasks failed</h2>
<p>One requested dish was unavailable in the selected city. Another request named a restaurant branch that did not match the catalog. Both count as failures in the score.</p>
<h2>How to read the numbers</h2>
<p>Task time sums chat request durations across turns, excluding pacing between requests. The estimate uses USD 0.30 per million input tokens and USD 2.50 per million output tokens. Actual charges were not measured.</p>
</main></body></html>\n`)
  console.log(a)
}
try{generate()}catch{console.error('Report generation failed. Check the private run, catalog and recorded results.');process.exitCode=1}
