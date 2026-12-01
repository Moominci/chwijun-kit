import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { existsSync, lstatSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "fs"
import { tmpdir } from "os"
import { dirname, join } from "path"
import { MIN_INTERVAL_MS, htmlFetch } from "../src/helpers.ts"
import { MAX_REDIRECTS, RATE_LIMITED_EXIT, RateLimitedError, USER_AGENT, spacingFile, waitTurn } from "../src/net.ts"

// Every case mocks fetch: nothing here reaches jobkorea.co.kr.
const realFetch = globalThis.fetch
const realTmp = process.env.TMPDIR
let dir = ""
let calls: string[] = []
let headers: Record<string, string>[] = []

function mockFetch(answer: (url: string, n: number) => Response | Promise<Response>) {
  calls = []
  headers = []
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input)
    calls.push(url)
    headers.push((init?.headers ?? {}) as Record<string, string>)
    return answer(url, calls.length)
  }) as typeof fetch
}

async function runCli(args: string[], preload: string) {
  const proc = Bun.spawn(
    ["bun", "run", "--preload", join(import.meta.dir, preload), join(import.meta.dir, "../src/cli.ts"), ...args],
    { stdout: "pipe", stderr: "pipe", env: { ...process.env, TMPDIR: dir } },
  )
  const [stdout, stderr, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited])
  return { stdout, stderr, code }
}

beforeEach(() => {
  dir = mkdtempSync(join(realTmp ?? "/tmp", "jk-net-"))
  process.env.TMPDIR = dir // os.tmpdir() reads it, so the spacing file lands in a fresh folder
})
afterEach(() => {
  globalThis.fetch = realFetch
  if (realTmp === undefined) delete process.env.TMPDIR
  else process.env.TMPDIR = realTmp
  rmSync(dir, { recursive: true, force: true })
})

const SEARCH = "https://www.jobkorea.co.kr/Search/?stext=x&tabType=recruit"

describe("429 / 5xx / network errors", () => {
  test("429 is not retried and carries Retry-After", async () => {
    mockFetch(() => new Response("", { status: 429, headers: { "Retry-After": "120" } }))
    const err = await htmlFetch(SEARCH).catch((e) => e)
    expect(err).toBeInstanceOf(RateLimitedError)
    expect((err as RateLimitedError).retryAfter).toBe("120")
    expect((err as Error).message).toContain("Retry-After: 120")
    expect((err as Error).message).toContain("잡코리아")
    expect(calls.length).toBe(1)
  })

  test("5xx is retried once, then fails", async () => {
    mockFetch(() => new Response("", { status: 503 }))
    await expect(htmlFetch(SEARCH)).rejects.toThrow(/503/)
    expect(calls.length).toBe(2)
  }, 15000)

  test("5xx then 200 succeeds on the one retry", async () => {
    mockFetch((_, n) => (n === 1 ? new Response("", { status: 502 }) : new Response("ok")))
    expect(await htmlFetch(SEARCH)).toBe("ok")
    expect(calls.length).toBe(2)
  }, 15000)

  test("a network error is retried once", async () => {
    mockFetch(() => {
      throw new TypeError("connection refused")
    })
    await expect(htmlFetch(SEARCH)).rejects.toThrow(/connection refused/)
    expect(calls.length).toBe(2)
  }, 15000)
})

describe("redirects are checked before each hop is requested", () => {
  test("an allowed hop is followed", async () => {
    mockFetch((url) =>
      url === SEARCH
        ? new Response("", { status: 302, headers: { Location: "/Recruit/GI_Read/12345678" } })
        : new Response("posting"),
    )
    expect(await htmlFetch(SEARCH)).toBe("posting")
    expect(calls).toEqual([SEARCH, "https://www.jobkorea.co.kr/Recruit/GI_Read/12345678"])
  }, 15000)

  test("a hop to a robots-disallowed path is refused without requesting it", async () => {
    mockFetch(() => new Response("", { status: 302, headers: { Location: "/Login/Login.asp?re=1" } }))
    await expect(htmlFetch(SEARCH)).rejects.toThrow(/robots/)
    expect(calls.length).toBe(1)
  })

  test("a hop to another host is refused without requesting it", async () => {
    mockFetch(() => new Response("", { status: 301, headers: { Location: "https://example.com/" } }))
    await expect(htmlFetch(SEARCH)).rejects.toThrow(/only requests/)
    expect(calls.length).toBe(1)
  })

  test(`more than ${MAX_REDIRECTS} hops fail`, async () => {
    mockFetch((_, n) => new Response("", { status: 302, headers: { Location: `/Search/?stext=${n}` } }))
    await expect(htmlFetch(SEARCH)).rejects.toThrow(/redirects/)
    expect(calls.length).toBe(MAX_REDIRECTS + 1)
  }, 20000)
})

describe("spacing across processes", () => {
  test("consecutive requests are at least MIN_INTERVAL_MS apart and the slot is stored in the temp dir", async () => {
    const times: number[] = []
    mockFetch(() => {
      times.push(performance.now())
      return new Response("ok")
    })
    await htmlFetch(SEARCH)
    await htmlFetch(SEARCH)
    expect(times[1] - times[0]).toBeGreaterThanOrEqual(MIN_INTERVAL_MS - 20)
    const file = spacingFile("jobkorea")
    expect(file.startsWith(tmpdir())).toBe(true)
    expect(existsSync(file)).toBe(true)
    expect(Number(JSON.parse(readFileSync(file, "utf-8")).lastRequestAt)).toBeGreaterThan(0)
  }, 15000)

  test("a garbage or far-future stamp does not block", async () => {
    writeFileSync(spacingFile("jobkorea"), JSON.stringify({ lastRequestAt: Date.now() + 3_600_000 }))
    const t = performance.now()
    await waitTurn("jobkorea", 200)
    expect(performance.now() - t).toBeLessThan(150)
    writeFileSync(spacingFile("jobkorea"), "{not json")
    await waitTurn("jobkorea", 200)
  })

  test("the spacing file sits in a private per-user folder", () => {
    const folder = dirname(spacingFile("jobkorea"))
    expect(folder.startsWith(join(tmpdir(), "chwijun-kit-"))).toBe(true)
    if (process.platform !== "win32") expect(statSync(folder).mode & 0o777).toBe(0o700)
  })

  test("a symlinked spacing file is neither read nor written through", async () => {
    const file = spacingFile("jobkorea")
    const target = join(dir, "victim.txt")
    writeFileSync(target, "keep")
    symlinkSync(target, file)
    expect(() => spacingFile("jobkorea")).toThrow(/symlink/)
    await waitTurn("jobkorea", 200)
    expect(readFileSync(target, "utf-8")).toBe("keep")
    expect(lstatSync(file).isSymbolicLink()).toBe(true)
  })
})

describe("User-Agent", () => {
  test("names the project, its URL and the plugin.json version; every request sends it, with no Referer", async () => {
    const manifest = JSON.parse(readFileSync(join(import.meta.dir, "../../../../plugin/.claude-plugin/plugin.json"), "utf-8"))
    expect(USER_AGENT).toBe(`chwijun-kit/${manifest.version} (+https://github.com/Moominci/chwijun-kit)`)
    mockFetch(() => new Response("ok"))
    await htmlFetch(SEARCH)
    expect(headers[0]["User-Agent"]).toBe(USER_AGENT)
    expect(Object.keys(headers[0]).map((k) => k.toLowerCase())).not.toContain("referer")
  })
})

describe("CLI", () => {
  test(`search exits ${RATE_LIMITED_EXIT} with a RATE_LIMITED JSON error on 429`, async () => {
    const { stdout, stderr, code } = await runCli(["search", "-q", "x"], "mock-429.ts")
    expect(code).toBe(RATE_LIMITED_EXIT)
    expect(stdout).toBe("")
    const err = JSON.parse(stderr.trim())
    expect(err.code).toBe("RATE_LIMITED")
    expect(err.retryAfter).toBe("60")
    expect(err.error).toContain("건너뛰세요")
  })

  test("a 300 KB result reaches a pipe complete (stdout is flushed before exit)", async () => {
    const { stdout, code } = await runCli(["detail", "12345678", "--format", "json"], "mock-big.ts")
    expect(code).toBe(0)
    expect(stdout.length).toBeGreaterThan(200_000)
    expect(JSON.parse(stdout).description).toContain("x".repeat(300_000))
  }, 15000)
})
