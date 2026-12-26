export function venueKey(name:string){
  return name.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu,' ').trim()
}

// Only suggest a correction. A near match never selects a venue or changes a cart.
export function nearbyName(query:string,names:string[]){
  const a=venueKey(query)
  if(a.length<5)return
  const candidates=names.filter(name=>{
    const b=venueKey(name)
    if(a.match(/\d+/g)?.join(',')!==b.match(/\d+/g)?.join(',')||Math.abs(a.length-b.length)>1)return false
    let i=0
    while(i<a.length&&a[i]===b[i])i++
    return a.slice(i+Number(a.length>=b.length))===b.slice(i+Number(b.length>=a.length))
  })
  return candidates.length===1?candidates[0]:undefined
}
