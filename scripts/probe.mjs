const url = process.argv[2]
const res = await fetch(url, { signal: AbortSignal.timeout(10000) })
const text = await res.text()
console.log('status', res.status)
console.log('html bytes', text.length)
console.log('has root div', text.includes('id="root"'))
console.log('has boot script', text.includes('__DSH_BOOT__'))
