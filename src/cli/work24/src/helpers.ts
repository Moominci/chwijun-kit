// Data source: 고용24 (Work24) public pages under /wk/. No authentication.
// Search: GET /wk/a/b/1200/retriveDtlEmpSrchList.do returns server-rendered HTML
// (a table of postings, 10 per page). Detail: GET /wk/a/b/1500/empDetailAuthView.do.
// Both are parsed with chunked regexes; see ../../url-reference.md for the anchors.

import { USER_AGENT, getText, type RequestPolicy } from "./net.js"

export const BASE = "https://www.work24.go.kr"
export const SEARCH_URL = `${BASE}/wk/a/b/1200/retriveDtlEmpSrchList.do`
export const DETAIL_URL = `${BASE}/wk/a/b/1500/empDetailAuthView.do`

export function writeError(error: string, code: string): void {
  process.stderr.write(JSON.stringify({ error, code }) + "\n")
}

/** Spacing, 429 and retry rules for every request this CLI sends (see net.ts). */
const POLICY: RequestPolicy = { portal: "work24", label: "고용24", minIntervalMs: 1000, networkRetries: 1, timeoutMs: 20000 }

/** Throws unless the URL is https on www.work24.go.kr. Checked before every hop is requested. */
export function assertAllowedUrl(url: string): void {
  const u = new URL(url)
  if (u.protocol !== "https:" || u.hostname !== "www.work24.go.kr") {
    throw new Error(`refusing to fetch ${u.origin}: this CLI only requests ${BASE}`)
  }
}

/**
 * Fetch HTML; returns "" on a 404. Every redirect hop passes assertAllowedUrl BEFORE it is
 * requested. A 429 throws RateLimitedError (no retry); a 5xx is retried once (see net.ts).
 */
export async function htmlFetch(url: string): Promise<string> {
  const headers = {
    "User-Agent": USER_AGENT,
    Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language": "ko-KR,ko;q=0.9",
  }
  return getText(url, headers, POLICY, assertAllowedUrl)
}

// ---------------------------------------------------------------- regions

/** Region codes used by the `region` query parameter (see url-reference.md). */
export const REGIONS: Record<string, string> = {
  전체: "00000",
  서울: "11000",
  부산: "26000",
  대구: "27000",
  인천: "28000",
  대전: "30000",
  울산: "31000",
  세종: "36110",
  경기: "41000",
  충북: "43000",
  충남: "44000",
  전남광주: "12000",
  전북: "52000",
  경북: "47000",
  경남: "48000",
  제주: "50000",
  강원: "51000",
}

const REGION_ALIASES: Record<string, string> = {
  서울특별시: "서울",
  부산광역시: "부산",
  대구광역시: "대구",
  인천광역시: "인천",
  대전광역시: "대전",
  울산광역시: "울산",
  세종특별자치시: "세종",
  경기도: "경기",
  충청북도: "충북",
  충청남도: "충남",
  전라남도: "전남광주",
  전남: "전남광주",
  광주: "전남광주",
  광주광역시: "전남광주",
  전라북도: "전북",
  전북특별자치도: "전북",
  경상북도: "경북",
  경상남도: "경남",
  제주도: "제주",
  제주특별자치도: "제주",
  강원도: "강원",
  강원특별자치도: "강원",
}

/** Korean region name or raw 5-digit code -> region code; null if unknown. */
export function regionCode(input: string): string | null {
  const s = input.trim()
  if (/^\d{5}$/.test(s)) return s
  if (REGIONS[s]) return REGIONS[s]
  const alias = REGION_ALIASES[s]
  return alias ? REGIONS[alias] : null
}

// ---------------------------------------------------------------- text utils

function numericEntity(cp: number): string {
  return cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : ""
}

export function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, d) => numericEntity(parseInt(d, 10)))
    .replace(/&#[xX]([0-9a-fA-F]+);/g, (_, h) => numericEntity(parseInt(h, 16)))
    .replace(/&amp;/g, "&")
}

/** Inline text: tags removed, whitespace collapsed. */
export function clean(html: string): string {
  return decodeHtmlEntities(html.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim()
}

/** Block text: block-level tags and <br> become newlines, runs of blanks collapse. */
export function cleanBlock(html: string): string {
  const withBreaks = html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, "")
    .replace(/<caption[\s\S]*?<\/caption>/gi, "")
    .replace(/<\s*br\s*\/?>/gi, "\n")
    .replace(/<\/(p|li|ul|ol|div|h\d|tr|table|caption|strong|dd|dt)>/gi, "\n")
    .replace(/<\/(th|td)>/gi, "  ")
  return decodeHtmlEntities(withBreaks.replace(/<[^>]+>/g, ""))
    .split("\n")
    .map((l) => l.replace(/[ \t ]+/g, " ").trim())
    .filter((l, i, a) => l !== "" || (i > 0 && a[i - 1] !== ""))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
}

/** First YYYY-MM-DD / YYYY.MM.DD / YYYYMMDD style date in `s`, as ISO; null if none. */
export function lastIsoDate(s: string): string | null {
  const all = [...s.matchAll(/(\d{4})[.\-/](\d{2})[.\-/](\d{2})/g)]
  if (all.length === 0) return null
  const m = all[all.length - 1]
  return `${m[1]}-${m[2]}-${m[3]}`
}

/** `YYYYMMDD` for regDateStdt / regDateEndt. */
export function ymd(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0")
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}`
}

// ---------------------------------------------------------------- types

export interface JobCard {
  id: string
  title: string
  company: string | null
  location: string | null
  date: string | null
  url: string
  deadline: string | null
  deadlineText: string | null
  salary: string | null
  career: string | null
  education: string | null
  workSchedule: string | null
  source: string | null
  infoTypeCd: string | null
  infoTypeGroup: string | null
}

export interface JobDetail {
  id: string
  title: string
  company: string | null
  location: string | null
  date: string | null
  url: string
  deadline: string | null
  deadlineText: string | null
  salary: string | null
  career: string | null
  education: string | null
  employmentType: string | null
  workForm: string | null
  description: string | null
  fields: Record<string, string>
  infoTypeCd: string | null
  infoTypeGroup: string | null
}

export function detailUrl(id: string, infoTypeCd: string | null, infoTypeGroup: string | null): string {
  const p = new URLSearchParams({ wantedAuthNo: id })
  if (infoTypeCd) p.set("infoTypeCd", infoTypeCd)
  if (infoTypeGroup) p.set("infoTypeGroup", infoTypeGroup)
  return `${DETAIL_URL}?${p.toString()}`
}

// ---------------------------------------------------------------- search

/** Total hit count from the inline pagination object (`totalRecordCount : N`). */
export function parseTotal(html: string): number | null {
  const m = html.match(/totalRecordCount\s*:\s*(\d+)/)
  return m ? parseInt(m[1], 10) : null
}

/**
 * Parse the search results page: one <tr id="listN"> per posting. Each row is
 * parsed on its own so one malformed row cannot break the rest.
 */
export function parseJobCards(html: string): JobCard[] {
  const results: JobCard[] = []
  const chunks = html.split(/<tr id="list\d+"[^>]*>/).slice(1)
  for (const raw of chunks) {
    const chunk = raw.split(/<\/tr>/i)[0]
    const link = chunk.match(
      /href="(\/wk\/a\/b\/1500\/empDetailAuthView\.do\?([^"]+))"[^>]*>([\s\S]*?)<\/a>/i,
    )
    if (!link) continue
    const q = new URLSearchParams(decodeHtmlEntities(link[2]))
    const id = q.get("wantedAuthNo")
    const title = clean(link[3])
    if (!id || !title) continue
    const infoTypeCd = q.get("infoTypeCd")
    const infoTypeGroup = q.get("infoTypeGroup")

    const company = chunk.match(/class="cp_name[^"]*"[^>]*>([\s\S]*?)<\/a>/i)?.[1]
    const salary = chunk.match(/<li class="dollar">([\s\S]*?)<\/li>/i)?.[1]
    const member = chunk.match(/<li class="member">([\s\S]*?)<\/li>/i)?.[1]
    const spans = member ? [...member.matchAll(/<span class="item[^"]*"[^>]*>([\s\S]*?)<\/span>/gi)].map((m) => clean(m[1])) : []
    const time = chunk.match(/<li class="time">([\s\S]*?)<\/li>/i)?.[1]
    const site = chunk.match(/<li class="site">([\s\S]*?)<\/li>/i)?.[1]
    const source = chunk.match(/alt="정보제공처\s*([^"]*)"/)?.[1]?.trim()

    const closeDate = chunk.match(/var date\s*=\s*'([^']*)'/)?.[1] ?? null
    const closeTpNm = chunk.match(/var closeTpNm\s*=\s*'([^']*)'/)?.[1] ?? ""
    const wantedYn = chunk.match(/var wantedYn\s*=\s*'([^']*)'/)?.[1] ?? ""
    const closeRaw = chunk.match(/마감일\s*:\s*([^<\s]+)/)?.[1] ?? closeDate
    const regRaw = chunk.match(/등록일\s*:\s*(\d{4}-\d{2}-\d{2})/)?.[1] ?? null

    // 2099-12-31 and "채용시까지" mean open-ended: no real deadline date.
    const openEnded = wantedYn === "Y" || !closeRaw || closeRaw.startsWith("2099")
    const deadlineText = wantedYn === "Y" ? "채용시까지" : closeTpNm || (closeRaw?.startsWith("2099") ? "채용시까지" : closeRaw) || null

    results.push({
      id,
      title,
      company: company ? clean(company) || null : null,
      location: site ? clean(site) || null : null,
      date: regRaw,
      url: detailUrl(id, infoTypeCd, infoTypeGroup),
      deadline: openEnded ? null : lastIsoDate(closeRaw ?? ""),
      deadlineText,
      salary: salary ? clean(salary) || null : null,
      career: spans[0] || null,
      education: spans[1] || null,
      workSchedule: time ? clean(time) || null : null,
      source: source || null,
      infoTypeCd,
      infoTypeGroup,
    })
  }
  return results
}

// ---------------------------------------------------------------- detail

/** Slice `html` from the first match of `startRe` up to the next match of `endRe` (or end). */
function between(html: string, startRe: RegExp, endRe: RegExp): string | null {
  const s = startRe.exec(html)
  if (!s) return null
  const rest = html.slice(s.index + s[0].length)
  const e = endRe.exec(rest)
  return e ? rest.slice(0, e.index) : rest
}

export function parseJobDetail(html: string, id: string, infoTypeCd: string | null, infoTypeGroup: string | null): JobDetail {
  const title = html.match(/<strong class="title">([\s\S]*?)<\/strong>/i)?.[1]
  const company = html.match(/<p class="corp_info">\s*<strong>([\s\S]*?)<\/strong>/i)?.[1]

  // Summary block (regular postings): <em class="tit">label</em> ... <p>value</p>
  const summary: Record<string, string> = {}
  for (const m of html.matchAll(/<em class="tit">([\s\S]*?)<\/em>\s*(?:<[^p][^>]*>\s*)*<p>([\s\S]*?)<\/p>/gi)) {
    const k = clean(m[1])
    if (k && !(k in summary)) summary[k] = clean(m[2])
  }

  // Tables: <th scope="row">label</th><td>value</td>, every section of the page.
  const fields: Record<string, string> = {}
  for (const m of html.matchAll(/<th scope="row">([\s\S]*?)<\/th>\s*<td[^>]*>([\s\S]*?)<\/td>/gi)) {
    const k = clean(m[1])
    const v = cleanBlock(m[2])
    if (k && v && v !== "-" && !(k in fields)) fields[k] = v
  }

  // Deadline: "접수 마감일" (regular) or "접수 기간" (공채, a date range).
  const dlHtml =
    between(html, /접수 마감일<\/strong>/i, /<\/div>/i) ??
    between(html, /<(?:strong|th)[^>]*>\s*접수 기간\s*<\/(?:strong|th)>/i, /<\/(?:div|tr)>/i)
  const deadlineText = dlHtml ? clean(dlHtml).replace(/\(마감시간 : 24시\)/, "").replace(/\s*D-\d+\s*$/, "").trim() || null : null
  const openEnded = !!deadlineText && /채용시까지|상시/.test(deadlineText)
  const deadline = deadlineText && !openEnded ? lastIsoDate(deadlineText) : null

  // Description: the 모집요강 panel (up to the next panel).
  const panel = between(html, /<strong id="tab-panel01"[^>]*>[\s\S]*?<\/strong>/i, /<strong id="tab-panel02"/i)
  const description = panel ? cleanBlock(panel.replace(/더보기|접기/g, "")) || null : null

  const regTs = fields["채용공고 등록일시"]?.match(/(\d{4})\.(\d{2})\.(\d{2})/)
  const salary = summary["임금"] ?? fields["임금 조건"] ?? null

  return {
    id,
    title: title ? clean(title) : "(untitled)",
    company: company ? clean(company) || null : null,
    location: summary["지역"] ?? fields["근무 예정지"] ?? fields["근무지"] ?? null,
    date: regTs ? `${regTs[1]}-${regTs[2]}-${regTs[3]}` : null,
    url: detailUrl(id, infoTypeCd, infoTypeGroup),
    deadline,
    deadlineText,
    salary,
    career: summary["경력"] ?? fields["경력"] ?? null,
    education: summary["학력"] ?? fields["학력"] ?? null,
    employmentType: summary["고용형태"] ?? fields["고용 형태"] ?? null,
    workForm: summary["근무형태"] ?? fields["근무 형태"] ?? null,
    description,
    fields,
    infoTypeCd,
    infoTypeGroup,
  }
}
