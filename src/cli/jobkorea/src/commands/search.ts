import {
  PAGE_SIZE,
  SEARCH_URL,
  fitCell,
  htmlFetch,
  parseSearchPage,
  resolveLocation,
  todayKST,
  writeError,
  type JobCard,
} from "../helpers.js"
import { reportFailure } from "../net.js"

export interface SearchOpts {
  query: string
  location?: string
  /** careerType codes ("1" 신입, "2" 경력, "4" 경력무관), comma-joined */
  career?: string
  jobage?: number
  sort?: "relevance" | "date" | "deadline"
  page: number
  limit?: number
  format: "json" | "table" | "plain"
}

const ORD: Record<NonNullable<SearchOpts["sort"]>, string> = {
  relevance: "RelevanceDesc",
  date: "RegDtDesc",
  deadline: "ApplyCloseDtAsc",
}

/**
 * The site's own 등록일 filter (`period`): 3 = 최근3일, 4 = 최근1주일, 5 = 최근1개월.
 * Used only to narrow the server-side list; --jobage is still applied exactly on the client.
 */
export function periodFor(jobage: number | undefined): string | null {
  if (!jobage) return null
  if (jobage <= 3) return "3"
  if (jobage <= 7) return "4"
  if (jobage <= 30) return "5"
  return null
}

export interface SearchRequest {
  url: string
  /** The server-rendered list reads the region from this cookie, not from the URL. */
  cookie?: string
}

export function buildRequest(opts: SearchOpts): SearchRequest {
  const params = new URLSearchParams()
  params.set("stext", opts.query)
  params.set("tabType", "recruit")
  let cookie: string | undefined
  if (opts.location) {
    const codes = resolveLocation(opts.location)
    params.set("local", codes) // what the site's own filter puts in the URL
    cookie = `searchBarLocal=${encodeURIComponent(codes)}`
  }
  if (opts.career) params.set("careerType", opts.career)
  const period = periodFor(opts.jobage)
  if (period) params.set("period", period)
  const sort = opts.sort ?? (opts.jobage ? "date" : "relevance")
  if (sort !== "relevance") params.set("ord", ORD[sort])
  if (opts.page > 1) params.set("Page_No", String(opts.page))
  return { url: `${SEARCH_URL}?${params.toString()}`, cookie }
}

function utcDay(y: number, m: number, d: number): number {
  return Date.UTC(y, m - 1, d) / 86400000
}

/** Keep cards registered within the last N days (cards with no parsable date are kept). */
export function filterByAge(cards: JobCard[], days: number, today: [number, number, number] = todayKST()): JobCard[] {
  const cutoff = utcDay(...today) - days
  return cards.filter((c) => {
    if (!c.date) return true
    const [y, m, d] = c.date.split("-").map(Number)
    return utcDay(y, m, d) >= cutoff
  })
}

function renderTable(cards: JobCard[]): string {
  if (cards.length === 0) return "No results."
  const rows = cards.map((c) =>
    [
      c.id.padEnd(9),
      fitCell(c.title, 44),
      fitCell(c.company ?? "—", 22),
      fitCell(c.location ?? "—", 18),
      fitCell(c.experience ?? "—", 12),
      (c.date ?? "—").padEnd(10),
      c.deadline ?? c.deadlineRaw ?? "—",
    ].join(" "),
  )
  const header = [
    "ID".padEnd(9),
    fitCell("TITLE", 44),
    fitCell("COMPANY", 22),
    fitCell("LOCATION", 18),
    fitCell("CAREER", 12),
    "DATE".padEnd(10),
    "DEADLINE",
  ].join(" ")
  return [header, "-".repeat(124), ...rows].join("\n")
}

export async function runSearch(opts: SearchOpts): Promise<number> {
  let req: SearchRequest
  try {
    req = buildRequest(opts)
  } catch (e) {
    writeError(e instanceof Error ? e.message : String(e), "BAD_LOCATION")
    return 1
  }
  try {
    const html = await htmlFetch(req.url, { cookie: req.cookie })
    const page = parseSearchPage(html)
    if (!page) {
      const links = (html.match(/GI_Read\/\d+/g) ?? []).length
      writeError(
        `Could not find the job list data (JOB_LIST) in the JobKorea search page${links ? ` although it links ${links} postings` : ""} - the site markup has probably changed; see url-reference.md`,
        "PARSE_FAILED",
      )
      return 1
    }
    let cards = page.cards
    if (page.total !== null && page.total > 0 && cards.length === 0 && (opts.page - 1) * PAGE_SIZE < page.total) {
      writeError("The job list was found but no posting could be read from it - JobKorea data fields may have changed; see url-reference.md", "PARSE_FAILED")
      return 1
    }
    if (opts.jobage) cards = filterByAge(cards, opts.jobage)
    if (opts.limit !== undefined) cards = cards.slice(0, opts.limit)

    if (opts.format === "table") {
      process.stdout.write(renderTable(cards) + "\n")
    } else if (opts.format === "plain") {
      process.stdout.write(
        cards
          .map(
            (c) =>
              `${c.title}\n  ${c.company ?? "—"} · ${c.location ?? "—"} · ${c.experience ?? "—"} · ${c.date ?? "—"} · 마감 ${c.deadline ?? c.deadlineRaw ?? "—"}\n  id: ${c.id}\n  ${c.url}`,
          )
          .join("\n\n") + "\n",
      )
    } else {
      process.stdout.write(
        JSON.stringify(
          {
            meta: {
              count: cards.length,
              page: opts.page,
              pageSize: PAGE_SIZE,
              total: page.total,
              hasMore: page.total !== null ? opts.page * PAGE_SIZE < page.total : null,
            },
            results: cards,
          },
          null,
          2,
        ) + "\n",
      )
    }
    return 0
  } catch (e) {
    return reportFailure(e, "SEARCH_FAILED")
  }
}
