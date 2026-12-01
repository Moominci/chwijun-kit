#!/usr/bin/env bun
// Self-contained CLI for searching jobs on JobKorea (잡코리아) using its public pages.
// No external CLI framework and no runtime dependencies, so it runs anywhere `bun` is available.
//
// Personal job search only. Keep volume low and never redistribute the results (see SKILL.md).

import { runSearch, type SearchOpts } from "./commands/search.js"
import { runDetail, type DetailOpts } from "./commands/detail.js"
import { CAREER_CODES, MAX_PAGE, MAX_QUERY_LENGTH } from "./helpers.js"

interface Flags {
  _: string[]
  [k: string]: string | boolean | string[]
}

function parseFlags(argv: string[]): Flags {
  const flags: Flags = { _: [] }
  const alias: Record<string, string> = { q: "query", l: "location", n: "limit" }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a.startsWith("-")) {
      const key = alias[a.replace(/^-+/, "")] ?? a.replace(/^-+/, "")
      const next = argv[i + 1]
      if (next === undefined || next.startsWith("-")) {
        flags[key] = true
      } else {
        flags[key] = next
        i++
      }
    } else {
      ;(flags._ as string[]).push(a)
    }
  }
  return flags
}

const HELP = `jobkorea-cli — search jobs on JobKorea (잡코리아) for your own job search

USAGE
  bun run src/cli.ts search -q "<keywords>" [-l "<place>"] [flags]
  bun run src/cli.ts detail <id|url> [--format json|plain]

SEARCH FLAGS
  --query, -q <text>      Keywords (직무, 기술, 회사명). Required, at most ${MAX_QUERY_LENGTH} characters.
  --location, -l <text>   Korean place name(s) or JobKorea area code(s), comma-separated.
                          e.g. 서울 | "서울 강남구" | 판교 | "성남시 분당구" | "서울,경기" | I000
  --career <type>         신입 | 경력 | 경력무관 (comma-separated for several). 신입 also matches 신입·경력 postings.
  --jobage <days>         Only postings registered within N days. Filtered client-side on the
                          registration date (the site's 등록일 filter narrows the list first when N <= 30);
                          switches sorting to newest-first unless --sort is given.
  --sort <order>          relevance (default) | date (newest first) | deadline (closing soonest)
  --page <n>              1-indexed page (20 results/page, max ${MAX_PAGE}). Default 1.
  --limit, -n <n>         Cap results emitted (client-side).
  --format <fmt>          json (default) | table | plain.

EXAMPLES
  bun run src/cli.ts search -q "AI 엔지니어" -l 서울 --limit 5 --format table
  bun run src/cli.ts search -q "LLM" -l 판교 --career 경력 --jobage 7 --format table
  bun run src/cli.ts detail 12345678 --format plain

Personal use only — uses JobKorea's public pages; keep volume low, do not redistribute results.
`

const KNOWN_FLAGS: Record<string, Set<string>> = {
  search: new Set(["query", "location", "career", "jobage", "sort", "page", "limit", "format", "help", "h"]),
  detail: new Set(["format", "help", "h"]),
}

function fail(error: string, code: string): number {
  process.stderr.write(JSON.stringify({ error, code }) + "\n")
  return 1
}

async function main(): Promise<number> {
  const flags = parseFlags(process.argv.slice(2))
  const cmd = (flags._ as string[])[0]

  if (!cmd || flags.help || flags.h) {
    process.stdout.write(HELP)
    return cmd ? 0 : 1
  }

  // Unknown flags are rejected, never ignored: a discarded filter silently changes the results.
  const knownFlags = KNOWN_FLAGS[cmd]
  if (knownFlags) {
    for (const key of Object.keys(flags)) {
      if (key === "_" || knownFlags.has(key)) continue
      return fail(
        `unknown flag --${key} for '${cmd}' - flags are never silently ignored; see --help for the supported flags`,
        "UNKNOWN_FLAG",
      )
    }
  }

  if (cmd === "search") {
    for (const name of ["query", "location", "career"] as const) {
      if (flags[name] !== undefined && (typeof flags[name] !== "string" || !(flags[name] as string).trim())) {
        return fail(`--${name} requires a non-empty value`, "BAD_ARG")
      }
    }
    if (flags.query === undefined) {
      return fail('search needs --query/-q (e.g. -q "AI 엔지니어" -l 서울)', "NO_QUERY")
    }
    const query = (flags.query as string).trim()
    if ([...query].length > MAX_QUERY_LENGTH) {
      return fail(
        `--query must be at most ${MAX_QUERY_LENGTH} characters (JobKorea ignores longer keywords), got ${[...query].length}`,
        "BAD_ARG",
      )
    }
    const fmt = flags.format !== undefined ? String(flags.format) : "json"
    if (!["json", "table", "plain"].includes(fmt)) {
      return fail(`--format must be one of json|table|plain, got "${fmt}"`, "BAD_ARG")
    }
    if (flags.sort !== undefined && (typeof flags.sort !== "string" || !["relevance", "date", "deadline"].includes(flags.sort))) {
      return fail(`--sort must be one of relevance|date|deadline, got "${String(flags.sort)}"`, "BAD_ARG")
    }

    let career: string | undefined
    if (typeof flags.career === "string") {
      const codes: string[] = []
      for (const part of flags.career.split(",").map((s) => s.trim()).filter(Boolean)) {
        const code = CAREER_CODES[part] ?? CAREER_CODES[part.toLowerCase()]
        if (!code) return fail(`--career must be 신입, 경력 or 경력무관 (comma-separated), got "${part}"`, "BAD_ARG")
        if (!codes.includes(code)) codes.push(code)
      }
      career = codes.join(",")
    }

    const parseIntFlag = (name: string, max?: number): number | null | undefined => {
      if (flags[name] === undefined) return undefined
      const raw = flags[name]
      const val = typeof raw === "string" ? Number(raw.trim()) : NaN
      if (!Number.isInteger(val) || val < 1 || (max !== undefined && val > max)) {
        fail(`--${name} must be a whole number from 1${max !== undefined ? ` to ${max}` : ""}, got "${String(raw)}"`, "BAD_ARG")
        return null
      }
      return val
    }
    const jobage = parseIntFlag("jobage")
    const page = parseIntFlag("page", MAX_PAGE)
    const limit = parseIntFlag("limit")
    if (jobage === null || page === null || limit === null) return 1

    const opts: SearchOpts = {
      query,
      location: typeof flags.location === "string" ? flags.location : undefined,
      career,
      jobage,
      sort: flags.sort as SearchOpts["sort"],
      page: page ?? 1,
      limit,
      format: fmt as SearchOpts["format"],
    }
    return runSearch(opts)
  }

  if (cmd === "detail") {
    const id = (flags._ as string[])[1]
    if (!id) return fail("detail requires an <id|url>", "NO_ID")
    const fmt = flags.format !== undefined ? String(flags.format) : "json"
    if (!["json", "plain"].includes(fmt)) {
      return fail(`--format must be one of json|plain, got "${fmt}"`, "BAD_ARG")
    }
    const opts: DetailOpts = { id, format: fmt as DetailOpts["format"] }
    return runDetail(opts)
  }

  return fail(`Unknown command "${cmd}"`, "BAD_CMD")
}

main()
  .then((code) => {
    process.exitCode = code // not process.exit(): that drops stdout still queued for a pipe (output over 64 KB)
  })
  .catch((e) => {
    process.stderr.write(
      JSON.stringify({ error: e instanceof Error ? e.message : String(e), code: "INTERNAL_ERROR" }) + "\n",
    )
    process.exitCode = 1
  })
