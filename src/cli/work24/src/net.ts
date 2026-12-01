// Request policy for the portal CLIs. Each CLI is bundled on its own (build.py copies only
// src/cli/<portal>/), so this file is copied into src/cli/{jobkorea,work24,freehire}/src/net.ts.
// Keep the three copies identical.
//
// The policy, applied to every request a CLI sends (each redirect hop and each retry included):
//  - Spacing: consecutive requests to one portal are at least `minIntervalMs` apart, across
//    processes. The last request time is kept in `${os.tmpdir()}/chwijun-kit-<uid>/ratelimit-<portal>.json`
//    (a 0700 folder owned by this user; a symlinked file is never read or written through).
//    This is best effort: two processes that read the file at the same instant can both go at
//    once, and an unreadable or unwritable file means no spacing for that request (never a failure).
//  - HTTP 429: never retried. RateLimitedError is thrown, and the command exits RATE_LIMITED_EXIT,
//    so the caller stops using that portal for the rest of the run.
//  - HTTP 5xx: retried once after SERVER_RETRY_WAIT_MS (or the server's Retry-After when it is at
//    most MAX_RETRY_AFTER_MS; a longer Retry-After is not waited for).
//  - Network error / timeout: retried at most `networkRetries` times (0 or 1).
//  - User-Agent: every CLI sends USER_AGENT, which names this project and where to read about it.

import { lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "fs"
import { tmpdir, userInfo } from "os"
import { dirname, join } from "path"
import { fileURLToPath } from "url"

/** Exit code for "the portal answered 429": distinct from 1 (any other failure). */
export const RATE_LIMITED_EXIT = 3
export const SERVER_RETRY_WAIT_MS = 2000
export const MAX_RETRY_AFTER_MS = 10_000
/** Redirect hops getText follows before giving up. */
export const MAX_REDIRECTS = 5

/**
 * The plugin version from .claude-plugin/plugin.json, found by walking up from this file (built
 * plugin: skills/<skill>/scripts/portals/<portal>.mjs; source tree: src/cli/<portal>/src/ next to
 * plugin/). "unknown" when it cannot be read.
 */
export function pluginVersion(): string {
  let dir = dirname(fileURLToPath(import.meta.url))
  for (let up = 0; up <= 4; up++, dir = dirname(dir)) {
    for (const manifest of [join(dir, ".claude-plugin", "plugin.json"), join(dir, "plugin", ".claude-plugin", "plugin.json")]) {
      try {
        const data = JSON.parse(readFileSync(manifest, "utf-8")) as { name?: unknown; version?: unknown }
        if (data.name === "chwijun-kit" && typeof data.version === "string" && /^[0-9A-Za-z.+-]{1,32}$/.test(data.version)) {
          return data.version
        }
      } catch {
        // missing or unreadable: keep looking
      }
    }
  }
  return "unknown"
}

/** The only User-Agent the portal CLIs send: no browser string, and a URL where operators can reach the project. */
export const USER_AGENT = `chwijun-kit/${pluginVersion()} (+https://github.com/Moominci/chwijun-kit)`
/** A stored next-slot further ahead than this is treated as garbage and ignored. */
const MAX_SPACING_WAIT_MS = 60_000

export interface RequestPolicy {
  /** File-name key: jobkorea | work24 | freehire */
  portal: string
  /** Name used in the Korean error message, e.g. 잡코리아 */
  label: string
  minIntervalMs: number
  networkRetries: 0 | 1
  timeoutMs: number
}

export class RateLimitedError extends Error {
  readonly retryAfter: string | null

  constructor(label: string, retryAfter: string | null) {
    super(
      `${label} 서버가 요청 속도를 줄여 달라고 응답했습니다(HTTP 429${retryAfter ? `, Retry-After: ${retryAfter}` : ""}). ` +
        `CLI는 다시 시도하지 않았습니다. 이번 실행에서는 ${label}에 더 요청하지 말고 이 포털을 건너뛰세요.`,
    )
    this.name = "RateLimitedError"
    this.retryAfter = retryAfter
  }
}

/**
 * The command-level catch: a 429 becomes `{error, code: "RATE_LIMITED", retryAfter}` on stderr and
 * RATE_LIMITED_EXIT; anything else becomes `{error, code}` and exit 1.
 */
export function reportFailure(e: unknown, code: string): number {
  if (e instanceof RateLimitedError) {
    process.stderr.write(JSON.stringify({ error: e.message, code: "RATE_LIMITED", retryAfter: e.retryAfter }) + "\n")
    return RATE_LIMITED_EXIT
  }
  process.stderr.write(JSON.stringify({ error: e instanceof Error ? e.message : String(e), code }) + "\n")
  return 1
}

/**
 * The wait a 429/503 asks for via `Retry-After`, in ms, or null when absent or
 * unreadable. Accepts both RFC 9110 forms: delta-seconds and an HTTP-date.
 */
export function retryAfterMs(header: string | null, now = Date.now()): number | null {
  if (!header) return null
  const value = header.trim()
  if (/^\d+$/.test(value)) return Number(value) * 1000
  const date = Date.parse(value)
  if (Number.isNaN(date)) return null
  return Math.max(date - now, 0)
}

export function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms))
}

/**
 * The spacing file for `portal`, inside a per-user folder created 0700. Throws when that folder is
 * not a real directory owned by this user with no group/other access, or when the file is a symlink.
 */
export function spacingFile(portal: string): string {
  const uid = process.getuid?.() // undefined on Windows, where the temp dir is already per user
  const dir = join(tmpdir(), `chwijun-kit-${uid ?? userInfo().username.replace(/[^A-Za-z0-9._-]/g, "_")}`)
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const st = lstatSync(dir)
  if (!st.isDirectory() || (uid !== undefined && (st.uid !== uid || (st.mode & 0o077) !== 0))) {
    throw new Error(`refusing to use ${dir}: not a private directory owned by this user`)
  }
  const file = join(dir, `ratelimit-${portal}.json`)
  if (lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error(`refusing to use ${file}: it is a symlink`)
  return file
}

/**
 * Wait until this process may send the next request to `portal`. The slot is claimed in the file
 * before sleeping, so a second process that starts during the wait queues behind it.
 */
export async function waitTurn(portal: string, minIntervalMs: number): Promise<void> {
  const now = Date.now()
  let slot = now
  try {
    const file = spacingFile(portal)
    let last = 0
    try {
      last = Number((JSON.parse(readFileSync(file, "utf-8")) as { lastRequestAt?: unknown }).lastRequestAt) || 0
    } catch {
      // missing or unreadable: no earlier request known
    }
    if (last - now > MAX_SPACING_WAIT_MS) last = 0
    slot = Math.max(now, last + minIntervalMs)
    const tmp = `${file}.${process.pid}.tmp`
    rmSync(tmp, { force: true }) // a leftover from a crashed run; removing a symlink never touches its target
    writeFileSync(tmp, JSON.stringify({ lastRequestAt: slot }), { flag: "wx", mode: 0o600 }) // wx: never follows a symlink
    renameSync(tmp, file) // atomic replace: a reader never sees a half-written file
  } catch {
    // best effort: an unusable temp dir only loses cross-process spacing
  }
  if (slot > now) await sleep(slot - now)
}

/**
 * Send one request under the policy and return the response for every status except 429
 * (thrown as RateLimitedError). A 5xx is returned only after its one retry also failed.
 */
export async function politeFetch(url: string, init: RequestInit, policy: RequestPolicy): Promise<Response> {
  let serverRetries = 1
  let networkRetries: number = policy.networkRetries
  for (;;) {
    await waitTurn(policy.portal, policy.minIntervalMs)
    let response: Response
    try {
      response = await fetch(url, { ...init, signal: AbortSignal.timeout(policy.timeoutMs) })
    } catch (e) {
      if (networkRetries-- > 0) {
        await sleep(SERVER_RETRY_WAIT_MS)
        continue
      }
      throw e
    }
    if (response.status === 429) throw new RateLimitedError(policy.label, response.headers.get("Retry-After"))
    if (response.status >= 500 && serverRetries-- > 0) {
      const asked = retryAfterMs(response.headers.get("Retry-After"))
      if (asked === null || asked <= MAX_RETRY_AFTER_MS) {
        await sleep(Math.max(SERVER_RETRY_WAIT_MS, asked ?? 0))
        continue
      }
    }
    return response
  }
}

/**
 * GET `url` under the policy and return its body, or "" on a 404. Redirects are followed by hand
 * (at most MAX_REDIRECTS hops) so every hop, the first URL included, passes `assertAllowed`
 * BEFORE it is requested. Any other non-2xx status throws.
 */
export async function getText(
  url: string,
  headers: Record<string, string>,
  policy: RequestPolicy,
  assertAllowed: (url: string) => void,
): Promise<string> {
  let current = url
  for (let hop = 0; ; hop++) {
    assertAllowed(current)
    const response = await politeFetch(current, { headers, redirect: "manual" }, policy)
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("Location")
      if (!location) throw new Error(`Request failed: ${response.status} redirect without a Location header`)
      if (hop >= MAX_REDIRECTS) throw new Error(`Request failed: more than ${MAX_REDIRECTS} redirects`)
      current = new URL(location, current).toString()
      continue
    }
    if (response.status === 404) return ""
    if (!response.ok) throw new Error(`Request failed: ${response.status} ${response.statusText}`)
    return response.text()
  }
}
