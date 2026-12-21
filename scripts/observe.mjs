import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { pathToFileURL } from 'node:url'

export const probe = `
const {pathToFileURL}=require('node:url')
const fs=require('node:fs')
const report=(host)=>{
  if(typeof host==='string' && /^[a-z0-9.-]{1,253}$/i.test(host))
    fs.writeSync(1,'OSC_HOST '+host.toLowerCase()+'\\n')
}
const net=require('node:net')
const connect=net.Socket.prototype.connect
net.Socket.prototype.connect=function(...args){
  const first=Array.isArray(args[0])?args[0][0]:args[0]
  report(first?.host??args[1])
  return connect.apply(this,args)
}
const orig=globalThis.fetch
globalThis.fetch=function(url,...args){
  try{report(new URL(url.url??url).hostname)}catch{}
  return orig.call(this,url,...args)
}
import(pathToFileURL(process.argv[1]).href).catch(()=>{process.exitCode=1})
`
export function observe(image, entry) {
  if (
    !/^[a-z0-9][a-z0-9.:_/-]*$/i.test(image ?? '') ||
    !/^\/[\w./-]+\.[cm]?js$/.test(entry ?? '')
  )
    throw Error('Provide a trusted local image and absolute JS entry path')
  const name = 'osc-' + randomUUID()
  const run = spawnSync(
    'docker',
    [
      'run',
      '--rm',
      '--pull=never',
      '--name',
      name,
      '--network=none',
      '--read-only',
      '--cap-drop=ALL',
      '--security-opt=no-new-privileges',
      '--memory=256m',
      '--cpus=1',
      '--pids-limit=64',
      '--user=65534:65534',
      '--entrypoint=node',
      image,
      '-e',
      probe,
      entry,
    ],
    { encoding: 'utf8', timeout: 15000, maxBuffer: 262144, windowsHide: true },
  )
  if (run.error)
    spawnSync('docker', ['rm', '-f', name], {
      timeout: 5000,
      stdio: 'ignore',
      windowsHide: true,
    })
  const hosts = [
    ...new Set(
      [
        ...(run.stdout ?? '').matchAll(/^OSC_HOST ([a-z0-9.-]{1,253})\r?$/gm),
      ].map((m) => m[1]),
    ),
  ]
  return { hosts, exit: run.status, complete: run.status === 0 && !run.error }
}
if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  const result = observe(...process.argv.slice(2))
  console.log(JSON.stringify(result))
  if (!result.complete) process.exitCode = 2
}
