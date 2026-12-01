import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { mkdtempSync, readFileSync, rmSync } from "fs"
import { join } from "path"
import { MAX_LIMIT, apiGet } from "../src/helpers.ts"
import { RATE_LIMITED_EXIT, RateLimitedError, USER_AGENT, retryAfterMs } from "../src/net.ts"

// Every case mocks fetch: nothing here reaches freehire.me.
const realFetch = globalThis.fetch
const realTmp = process.env.TMPDIR
let dir = ""
let calls: number[] = []

function mockFetch(answer: (n: number) => Response) {
  calls = []
  globalThis.fetch = (async () => {
    calls.push(performance.now())
    return answer(calls.length)
  }) as unknown as typeof fetch
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } })

beforeEach(() => {
  dir = mkdtempSync(join(realTmp ?? "/tmp", "fh-net-"))
  process.env.TMPDIR = dir // os.tmpdir() reads it, so the spacing file lands in a fresh folder
})
afterEach(() => {
  globalThis.fetch = realFetch
  if (realTmp === undefined) delete process.env.TMPDIR
  else process.env.TMPDIR = realTmp
  rmSync(dir, { recursive: true, force: true })
})

async function runCli(args: string[], preload?: string) {
  const cmd = ["bun", "run", ...(preload ? ["--preload", join(import.meta.dir, preload)] : []), join(import.meta.dir, "../src/cli.ts"), ...args]
  const proc = Bun.spawn(cmd, { stdout: "pipe", stderr: "pipe", env: { ...process.env, TMPDIR: dir } })
  const [stdout, stderr, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited])
  return { stdout, stderr, code }
}

describe("request policy", () => {
  test("429 is not retried, even with a short Retry-After", async () => {
    mockFetch(() => new Response("", { status: 429, headers: { "Retry-After": "1" } }))
    const err = await apiGet("/api/v1/jobs/x").catch((e) => e)
    expect(err).toBeInstanceOf(RateLimitedError)
    expect((err as RateLimitedError).retryAfter).toBe("1")
    expect(calls.length).toBe(1)
  })

  test("5xx is retried once, then fails with the API's error", async () => {
    mockFetch(() => json({ error: "upstream down" }, 502))
    await expect(apiGet("/api/v1/jobs/x")).rejects.toThrow(/upstream down/)
    expect(calls.length).toBe(2)
  }, 15000)

  test("a 503 asking for a long Retry-After is not waited for", async () => {
    mockFetch(() => new Response("", { status: 503, headers: { "Retry-After": "600" } }))
    await expect(apiGet("/api/v1/jobs/x")).rejects.toThrow(/503/)
    expect(calls.length).toBe(1)
  })

  test("a connection failure fails fast (no retry)", async () => {
    mockFetch(() => {
      throw new TypeError("connection refused")
    })
    await expect(apiGet("/api/v1/jobs/x")).rejects.toThrow(/could not reach the freehire API/)
    expect(calls.length).toBe(1)
  })

  test("a redirect is refused, not followed (loopback server)", async () => {
    const hits: string[] = []
    const server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch(req) {
        hits.push(new URL(req.url).pathname)
        return new Response("", { status: 302, headers: { Location: "/elsewhere" } })
      },
    })
    const realBase = process.env.FREEHIRE_API_URL
    process.env.FREEHIRE_API_URL = `http://127.0.0.1:${server.port}`
    try {
      await expect(apiGet("/api/v1/jobs/x")).rejects.toThrow(/could not reach the freehire API/)
      expect(hits).toEqual(["/api/v1/jobs/x"])
    } finally {
      if (realBase === undefined) delete process.env.FREEHIRE_API_URL
      else process.env.FREEHIRE_API_URL = realBase
      server.stop(true)
    }
  })

  test("consecutive requests are at least 1 s apart", async () => {
    mockFetch(() => json({ data: [] }))
    await apiGet("/api/v1/jobs/search")
    await apiGet("/api/v1/jobs/search")
    expect(calls[1] - calls[0]).toBeGreaterThanOrEqual(1000 - 20)
  }, 15000)

  test("retryAfterMs reads both RFC 9110 forms", () => {
    expect(retryAfterMs("120")).toBe(120000)
    expect(retryAfterMs("Wed, 01 Jan 2031 00:00:10 GMT", Date.parse("Wed, 01 Jan 2031 00:00:00 GMT"))).toBe(10000)
    expect(retryAfterMs("soon")).toBeNull()
    expect(retryAfterMs(null)).toBeNull()
  })
})

describe("User-Agent", () => {
  test("names the project, its URL and the plugin.json version; every request sends it", async () => {
    const manifest = JSON.parse(readFileSync(join(import.meta.dir, "../../../../plugin/.claude-plugin/plugin.json"), "utf-8"))
    expect(USER_AGENT).toBe(`chwijun-kit/${manifest.version} (+https://github.com/Moominci/chwijun-kit)`)
    let sent: Record<string, string> = {}
    globalThis.fetch = (async (_: string, init?: RequestInit) => {
      sent = init?.headers as Record<string, string>
      return json({ data: [] })
    }) as unknown as typeof fetch
    await apiGet("/api/v1/jobs/search")
    expect(sent["User-Agent"]).toBe(USER_AGENT)
  })
})

describe("CLI", () => {
  test(`search exits ${RATE_LIMITED_EXIT} with a RATE_LIMITED JSON error on 429`, async () => {
    const r = await runCli(["search", "-q", "x", "--no-description"], "mock-429.ts")
    expect(r.code).toBe(RATE_LIMITED_EXIT)
    expect(r.stdout).toBe("")
    const err = JSON.parse(r.stderr.trim())
    expect(err.code).toBe("RATE_LIMITED")
    expect(err.retryAfter).toBe("60")
    expect(err.error).toContain("freehire")
  })

  test(`--limit above ${MAX_LIMIT} is refused before any request`, async () => {
    const r = await runCli(["search", "-q", "x", "--limit", String(MAX_LIMIT + 1)], "mock-429.ts")
    expect(r.code).toBe(1)
    expect(JSON.parse(r.stderr.trim()).code).toBe("BAD_ARG")
  })

  test("a 300 KB result reaches a pipe complete (stdout is flushed before exit)", async () => {
    const r = await runCli(["detail", "golang-x-2bxu6dxm", "--format", "json"], "mock-big.ts")
    expect(r.code).toBe(0)
    expect(r.stdout.length).toBeGreaterThan(200_000)
    expect(JSON.parse(r.stdout).description).toContain("x".repeat(300_000))
  })
})
