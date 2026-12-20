export const escape = (s: string) =>
  s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
export function paint(value: string, code: number) {
  return process.stdout.isTTY && !('NO_COLOR' in process.env)
    ? '\x1b[' + code + 'm' + value + '\x1b[0m'
    : value
}
export const plain = (s: string) =>
  s.replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, '?')
export type Row = {
  changed?: boolean
  blocked?: boolean
  tag: string
  title: string
  detail: string
  location: string
  link?: string
  tone: 'good' | 'warn' | 'neutral'
}
export function page(
  title: string,
  kicker: string,
  note: string,
  metrics: [string, string | number][],
  rows: Row[],
) {
  const tags = Array.from(new Set(rows.map((r) => r.tag)))
  const changes = rows.filter((r) => r.changed).length
  const blocked = rows.filter((r) => r.blocked).length
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>${escape(title)}</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#f4f4ef;color:#192f34;font:16px/1.5 system-ui,sans-serif}
main{max-width:1040px;margin:auto;padding:5vw 24px}header{border-top:5px solid #167662;padding-top:20px}small,code,b,select,input{font:14px/1.5 ui-monospace,Consolas,monospace}
small{color:#116551;letter-spacing:1px;text-transform:uppercase}h1{font-size:clamp(30px,5vw,56px);letter-spacing:-.05em;margin:8px 0}
p{color:#465a60;margin:5px 0 15px}.metrics,nav{display:flex;flex-wrap:wrap;gap:12px;margin:26px 0}
section{flex:1;min-width:125px;background:#193b40;color:#effff9;padding:18px;border-radius:12px}strong{font-size:34px;display:block;font-variant-numeric:tabular-nums}
button{font:inherit;border:1px solid #9cadab;border-radius:8px;color:#183a40;background:white;padding:8px 14px;cursor:pointer}button[aria-pressed=true]{color:white;background:#193b40}button:disabled{opacity:.55;cursor:default}.tabs{display:flex;flex-wrap:wrap;gap:8px}article[data-policy="1"]{border-left:4px solid #bb5117;padding-left:14px}article[data-policy="1"] b:after{content:" · POLICY";font-weight:bold}article{display:grid;grid-template-columns:205px 1fr;border-top:1px solid #bac8c5;padding:20px 0;gap:12px;overflow-wrap:anywhere}
b{border-radius:6px;padding:4px 8px;display:inline-block;background:#dfe6ea}.good{background:#c9ebdc;color:#104c3f}.warn{background:#ffe0b6;color:#713d03}
h2{font-size:18px;margin:0}a{color:#08685a}input,select{border:1px solid #9cadab;border-radius:8px;padding:10px;background:white;max-width:100%;color:inherit}input{flex:1;min-width:145px}output{align-self:center}
[hidden]{display:none}@media(max-width:600px){article{grid-template-columns:1fr}}@media print{nav{display:none}article{break-inside:avoid}}
</style></head><body><main>
<header><small>${escape(kicker)}</small><h1>${escape(title)}</h1><p>${escape(note)}</p></header>
<div class="metrics">${metrics.map(([label, n]) => '<section>' + escape(label) + '<strong>' + escape(String(n)) + '</strong></section>').join('')}</div>
<div class="tabs" role="group" aria-label="Review status"><button data-mode="all" aria-pressed="true">All results</button><button data-mode="changes" aria-pressed="false" ${changes ? '' : 'disabled'}>Changes (${changes})</button><button data-mode="policy" aria-pressed="false" ${blocked ? '' : 'disabled'}>Policy matches (${blocked})</button></div>
<nav><select aria-label="Filter by group"><option value="">All groups</option>${tags.map((t) => '<option>' + escape(t) + '</option>').join('')}</select>
<input type="search" aria-label="Search results" placeholder="Search files or findings"><output aria-live="polite"></output><button type="button" id="reset">Reset</button></nav><p id="empty" hidden>No results match these filters. Try a shorter search or reset the filters.</p>
${rows.map((r) => `<article data-policy="${r.blocked ? 1 : 0}" data-changes="${r.changed ? 1 : 0}" data-group="${escape(r.tag)}"><div><b class="${r.tone}">${escape(r.tag)}</b></div><div><h2>${escape(r.title)}</h2><p>${escape(r.detail)}</p><code>${r.link && /^https:\/\/github\.com\//.test(r.link) ? '<a href="' + escape(r.link) + '" rel="noreferrer">' + escape(r.location) + '</a>' : escape(r.location)}</code></div></article>`).join('')}
</main><script>
const select=document.querySelector('select'),search=document.querySelector('input'),rows=document.querySelectorAll('article');
const tabs=document.querySelectorAll('button[data-mode]')
let mode='all'
function update(){
 const term=search.value.trim().toLowerCase()
 let n=0
 for(const row of rows){
   row.hidden=(mode!=='all'&&row.dataset[mode]!=='1')||!!(select.value&&row.dataset.group!==select.value)||!row.textContent.toLowerCase().includes(term)
   if(!row.hidden)n++
 }
 document.querySelector('output').textContent=n+' / '+rows.length
 document.querySelector('#empty').hidden=n!==0
}
function activate(next){
 mode=next
 for(const tab of tabs)tab.setAttribute('aria-pressed',String(tab.dataset.mode===mode))
 update()
}
for(const tab of tabs)tab.onclick=()=>activate(tab.dataset.mode)
document.querySelector('#reset').onclick=()=>{select.value='';search.value='';activate('all')}
select.onchange=search.oninput=update;update()
</script></body></html>`
}
