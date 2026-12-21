// No network request. The signal is already aborted.
await fetch('https://example.invalid/path?secret=hidden',{signal:AbortSignal.abort()}).catch(()=>{})
