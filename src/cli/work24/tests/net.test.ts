import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { mkdtempSync, readFileSync, rmSync } from "fs"
import { join } from "path"
import { SEARCH_URL, htmlFetch } from "../src/helpers.ts"
import { MAX_REDIRECTS, RATE_LIMITED_EXIT, RateLimitedError, USER_AGENT } from "../src/net.ts"

// Every case mocks fetch: nothing here reaches work24.go.kr.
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

beforeEach(() => {
  dir = mkdtempSync(join(realTmp ?? "/tmp", "w24-net-"))
  process.env.TMPDIR = dir // os.tmpdir() reads it, so the spacing file lands in a fresh folder
})
afterEach(() => {
  globalThis.fetch = realFetch
  if (realTmp === undefined) delete process.env.TMPDIR
  else process.env.TMPDIR = realTmp
  rmSync(dir, { recursive: true, force: true })
})

describe("request policy", () => {
  test("429 is not retried and carries Retry-After", async () => {
    mockFetch(() => new Response("", { status: 429, headers: { "Retry-After": "30" } }))
    const err = await htmlFetch(SEARCH_URL).catch((e) => e)
    expect(err).toBeInstanceOf(RateLimitedError)
    expect((err as RateLimitedError).retryAfter).toBe("30")
    expect((err as Error).message).toContain("고용24")
    expect(calls.length).toBe(1)
  })

  test("5xx is retried once, then fails", async () => {
    mockFetch(() => new Response("", { status: 500 }))
    await expect(htmlFetch(SEARCH_URL)).rejects.toThrow(/500/)
    expect(calls.length).toBe(2)
  }, 15000)

  test("a network error is retried once", async () => {
    mockFetch(() => {
      throw new TypeError("connection refused")
    })
    await expect(htmlFetch(SEARCH_URL)).rejects.toThrow(/connection refused/)
    expect(calls.length).toBe(2)
  }, 15000)

  test("consecutive requests are at least 1 s apart", async () => {
    mockFetch(() => new Response("ok"))
    await htmlFetch(SEARCH_URL)
    await htmlFetch(SEARCH_URL)
    expect(calls[1] - calls[0]).toBeGreaterThanOrEqual(1000 - 20)
  }, 15000)
})

describe("redirects are checked before each hop is requested", () => {
  function mockUrls(answer: (url: string, n: number) => Response) {
    calls = []
    const urls: string[] = []
    globalThis.fetch = (async (input: string) => {
      calls.push(performance.now())
      urls.push(String(input))
      return answer(String(input), calls.length)
    }) as unknown as typeof fetch
    return urls
  }

  test("an allowed hop is followed", async () => {
    const urls = mockUrls((url) =>
      url === SEARCH_URL ? new Response("", { status: 302, headers: { Location: "/wk/a/b/1500/x.do" } }) : new Response("posting"),
    )
    expect(await htmlFetch(SEARCH_URL)).toBe("posting")
    expect(urls).toEqual([SEARCH_URL, "https://www.work24.go.kr/wk/a/b/1500/x.do"])
  }, 15000)

  test("a hop to another host is refused without requesting it", async () => {
    const urls = mockUrls(() => new Response("", { status: 301, headers: { Location: "https://example.com/" } }))
    await expect(htmlFetch(SEARCH_URL)).rejects.toThrow(/only requests/)
    expect(urls.length).toBe(1)
  })

  test("a hop to plain http is refused without requesting it", async () => {
    const urls = mockUrls(() => new Response("", { status: 302, headers: { Location: "http://www.work24.go.kr/" } }))
    await expect(htmlFetch(SEARCH_URL)).rejects.toThrow(/only requests/)
    expect(urls.length).toBe(1)
  })

  test(`more than ${MAX_REDIRECTS} hops fail`, async () => {
    const urls = mockUrls((_, n) => new Response("", { status: 302, headers: { Location: `/wk/a/b/1200/x.do?n=${n}` } }))
    await expect(htmlFetch(SEARCH_URL)).rejects.toThrow(/redirects/)
    expect(urls.length).toBe(MAX_REDIRECTS + 1)
  }, 20000)
})


describe("User-Agent", () => {
  test("names the project, its URL and the plugin.json version; every request sends it", async () => {
    const manifest = JSON.parse(readFileSync(join(import.meta.dir, "../../../../plugin/.claude-plugin/plugin.json"), "utf-8"))
    expect(USER_AGENT).toBe(`chwijun-kit/${manifest.version} (+https://github.com/Moominci/chwijun-kit)`)
    let sent: Record<string, string> = {}
    globalThis.fetch = (async (_: string, init?: RequestInit) => {
      sent = init?.headers as Record<string, string>
      return new Response("ok")
    }) as unknown as typeof fetch
    await htmlFetch(SEARCH_URL)
    expect(sent["User-Agent"]).toBe(USER_AGENT)
  })
})

async function runCli(args: string[], preload: string) {
  const proc = Bun.spawn(
    ["bun", "run", "--preload", join(import.meta.dir, preload), join(import.meta.dir, "../src/cli.ts"), ...args],
    { stdout: "pipe", stderr: "pipe", env: { ...process.env, TMPDIR: dir } },
  )
  const [stdout, stderr, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited])
  return { stdout, stderr, code }
}

describe("CLI", () => {
  test(`search exits ${RATE_LIMITED_EXIT} with a RATE_LIMITED JSON error on 429`, async () => {
    const { stdout, stderr, code } = await runCli(["search", "-q", "x"], "mock-429.ts")
    expect(code).toBe(RATE_LIMITED_EXIT)
    expect(stdout).toBe("")
    const err = JSON.parse(stderr.trim())
    expect(err.code).toBe("RATE_LIMITED")
    expect(err.retryAfter).toBe("60")
  })

  test("a 300 KB result reaches a pipe complete (stdout is flushed before exit)", async () => {
    const { stdout, code } = await runCli(["detail", "KEC0822610220001", "--format", "json"], "mock-big.ts")
    expect(code).toBe(0)
    expect(stdout.length).toBeGreaterThan(200_000)
    expect(JSON.parse(stdout).description).toContain("x".repeat(300_000))
  }, 15000)
})
