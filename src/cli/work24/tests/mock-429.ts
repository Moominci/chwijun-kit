// Preloaded by net.test.ts into a CLI subprocess: every request answers 429, so no request leaves the machine.
globalThis.fetch = (async () => new Response("", { status: 429, headers: { "Retry-After": "60" } })) as unknown as typeof fetch
