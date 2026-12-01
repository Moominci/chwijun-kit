import {
  SEARCH_URL,
  htmlFetch,
  parseJobCards,
  parseTotal,
  regionCode,
  ymd,
  type JobCard,
} from "../helpers.js"
import { reportFailure } from "../net.js"

export interface SearchOpts {
  query?: string
  location?: string
  jobage: number // days; 9999 = no filter
  page: number
  limit?: number
  format: "json" | "table" | "plain"
}

export function buildUrl(opts: SearchOpts): string {
  const p = new URLSearchParams()
  p.set("siteClcd", "all")
  p.set("resultCnt", "10")
  p.set("sortField", "DATE")
  p.set("sortOrderBy", "DESC")
  p.set("pageIndex", String(opts.page))
  if (opts.query) p.set("srcKeyword", opts.query)
  if (opts.location) {
    const code = regionCode(opts.location)
    if (code && code !== "00000") p.set("region", code)
  }
  if (opts.jobage > 0 && opts.jobage < 9999) {
    const end = new Date()
    const start = new Date(end.getTime() - opts.jobage * 86400000)
    p.set("regDateStdt", ymd(start))
    p.set("regDateEndt", ymd(end))
  }
  return `${SEARCH_URL}?${p.toString()}`
}

/** Terminal display width: Hangul/CJK count as 2 columns. */
function width(s: string): number {
  let w = 0
  for (const ch of s) w += /[ᄀ-ᅟ⺀-꓏가-힣豈-﫿＀-｠]/.test(ch) ? 2 : 1
  return w
}

function fit(s: string, cols: number): string {
  let out = ""
  let w = 0
  for (const ch of s) {
    const cw = width(ch)
    if (w + cw > cols) break
    out += ch
    w += cw
  }
  return out + " ".repeat(Math.max(0, cols - w))
}

function renderTable(cards: JobCard[]): string {
  if (cards.length === 0) return "No results."
  const row = (a: string[]) => [fit(a[0], 18), fit(a[1], 40), fit(a[2], 24), fit(a[3], 18), fit(a[4], 11), a[5]].join(" ")
  const header = row(["ID", "TITLE", "COMPANY", "LOCATION", "DATE", "DEADLINE"])
  const rows = cards.map((c) =>
    row([c.id, c.title, c.company || "-", c.location || "-", c.date || "-", c.deadline || c.deadlineText || "-"]),
  )
  return [header, "-".repeat(width(header)), ...rows].join("\n")
}

export async function runSearch(opts: SearchOpts): Promise<number> {
  try {
    const html = await htmlFetch(buildUrl(opts))
    const total = parseTotal(html)
    let cards = parseJobCards(html)
    if (opts.limit !== undefined && opts.limit >= 0) cards = cards.slice(0, opts.limit)

    if (opts.format === "table") {
      process.stdout.write(renderTable(cards) + "\n")
    } else if (opts.format === "plain") {
      process.stdout.write(
        cards
          .map(
            (c) =>
              `${c.title}\n  ${c.company || "-"} · ${c.location || "-"} · 등록 ${c.date || "-"} · 마감 ${c.deadline || c.deadlineText || "-"}\n  ${c.salary || "-"} · ${c.career || "-"} · ${c.education || "-"}\n  id: ${c.id}\n  ${c.url}`,
          )
          .join("\n\n") + "\n",
      )
    } else {
      process.stdout.write(
        JSON.stringify({ meta: { count: cards.length, total, page: opts.page }, results: cards }, null, 2) + "\n",
      )
    }
    return 0
  } catch (e) {
    return reportFailure(e, "SEARCH_FAILED")
  }
}
