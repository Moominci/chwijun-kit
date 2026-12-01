// Preloaded by net.test.ts into a CLI subprocess: every request answers with one posting whose text is
// 300,000 characters, so `detail` prints far more than a 64 KB pipe buffer. No request leaves the machine.
const text = "x".repeat(300_000)
const html =
  `<title>t</title><div class="min-w-[80px]"></div><strong class="title">t</strong>` +
  `<strong id="tab-panel01">모집요강</strong><div>${text}</div><strong id="tab-panel02">`
const job = { public_slug: "golang-x-2bxu6dxm", title: "t", url: "https://freehire.me/jobs/golang-x-2bxu6dxm", description: text, skills: [], regions: [], countries: [], cities: [], enrichment: {} }
globalThis.fetch = (async (input: string | URL | Request) =>
  String(input).includes("/api/v1/")
    ? new Response(JSON.stringify({ data: job }), { headers: { "Content-Type": "application/json" } })
    : new Response(html)) as unknown as typeof fetch
