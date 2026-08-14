// Verify a running packaged desktop app: HTTP, boot graph picker row, browse listing.
const port = process.argv[2] ?? '61046'
const base = `http://127.0.0.1:${port}`
const res = await fetch(base + '/')
const html = await res.text()
console.log('HTTP', res.status, 'root:', html.includes('id="root"'), 'boot:', html.includes('__DSH_BOOT__'))
const m = html.match(/window\.__DSH_BOOT__ = (\{.*?\})<\/script>/s)
if (!m) { console.log('NO BOOT MANIFEST'); process.exit(1) }
const g = JSON.parse(m[1])
console.log('graph rows:', g.entries.length)
const pickers = g.entries.filter((e) => e.id.includes('picker'))
console.log('picker rows:', pickers.map((e) => e.id).join(', ') || 'NONE')
const list = await (await fetch(base + '/api/host.listDirectory', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ type: 'client-request', rpcId: crypto.randomUUID(), method: 'host.listDirectory', payload: { path: 'C:/Users/Administrator' } }),
  signal: AbortSignal.timeout(8000),
})).json()
console.log('listDirectory:', list.result.ok ? `ok ${list.result.value.entries.length} entries` : list.result.error.code)
