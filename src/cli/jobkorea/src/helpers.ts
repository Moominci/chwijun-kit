// Data source: JobKorea's public pages. No authentication or API key.
//  - Search:  GET /Search/?stext=...&tabType=recruit   (Next.js page; the job list is embedded as JSON
//                                                       in the page's `self.__next_f.push` payload)
//  - Detail:  GET /Recruit/GI_Read/{id}                 (summary block + JSON-LD JobPosting)
//             GET /Recruit/GI_Read_Comt_Ifrm?Gno={id}   (the employer's description, shown in an iframe)
// Everything is parsed with plain string/regex code; no DOM library is needed.

import { LOCATION_ROWS } from "./locations.js"
import { USER_AGENT, getText, type RequestPolicy } from "./net.js"

export const HOST = "www.jobkorea.co.kr"
export const BASE = `https://${HOST}`
export const SEARCH_URL = `${BASE}/Search/`
export const PAGE_SIZE = 20
/** The site clamps Page_No above 500 to 500. */
export const MAX_PAGE = 500
/** The site drops keywords longer than 30 characters (searches with an empty keyword instead). */
export const MAX_QUERY_LENGTH = 30

/** Minimum gap between two requests to JobKorea, enforced across processes (see net.ts). */
export const MIN_INTERVAL_MS = 1500

export function writeError(error: string, code: string): void {
  process.stderr.write(JSON.stringify({ error, code }) + "\n")
}

// ------------------------------------------------------------ access rules

/**
 * Paths disallowed for `User-agent: *` (and for Claude-User) in robots.txt v3.0 (2026-08-21).
 * Checked case-insensitively before every request so a code change cannot drift onto them.
 */
export const DISALLOWED_PATH_PREFIXES = [
  "/login/",
  "/user/",
  "/my/",
  "/account/",
  "/recrtmng/",
  "/corp/",
  "/text_co/",
  "/salary/mylist",
  "/recruit/joblist/spaceclick",
]

/** Throws unless the URL is on www.jobkorea.co.kr and outside the robots.txt disallow list. */
export function assertAllowedUrl(url: string): void {
  const u = new URL(url)
  if (u.protocol !== "https:" || u.hostname !== HOST) {
    throw new Error(`refusing to fetch ${u.origin}: this CLI only requests ${BASE}`)
  }
  const path = u.pathname.toLowerCase()
  const hit = DISALLOWED_PATH_PREFIXES.find((p) => path.startsWith(p))
  if (hit) throw new Error(`refusing to fetch ${u.pathname}: disallowed by jobkorea.co.kr robots.txt (${hit})`)
}

// ------------------------------------------------------------------ fetch

/** Spacing, 429 and retry rules for every request this CLI sends (see net.ts). */
const POLICY: RequestPolicy = { portal: "jobkorea", label: "잡코리아", minIntervalMs: MIN_INTERVAL_MS, networkRetries: 1, timeoutMs: 20000 }

/**
 * GET HTML; returns "" on a 404. Every redirect hop's host and path pass assertAllowedUrl BEFORE
 * it is requested. A 429 throws RateLimitedError (no retry); a 5xx is retried once (see net.ts).
 */
export async function htmlFetch(url: string, init: { cookie?: string } = {}): Promise<string> {
  const headers: Record<string, string> = {
    "User-Agent": USER_AGENT,
    Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language": "ko-KR,ko;q=0.9,en;q=0.5",
  }
  if (init.cookie) headers["Cookie"] = init.cookie // only ever sent to HOST: every hop is checked first
  return getText(url, headers, POLICY, assertAllowedUrl)
}

// ---------------------------------------------------------------- text utils

function numericEntity(cp: number): string {
  return cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : ""
}

// Named entities employers' editors commonly emit (anything else is left as written).
const NAMED_ENTITIES: Record<string, string> = {
  lsquo: "\u2018", rsquo: "\u2019", ldquo: "\u201c", rdquo: "\u201d", middot: "\u00b7", hellip: "\u2026",
  ndash: "\u2013", mdash: "\u2014", bull: "\u2022", rarr: "\u2192", larr: "\u2190", times: "\u00d7",
}

export function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&(lsquo|rsquo|ldquo|rdquo|middot|hellip|ndash|mdash|bull|rarr|larr|times);/g, (_, n: string) => NAMED_ENTITIES[n])
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, dec) => numericEntity(parseInt(dec, 10)))
    .replace(/&#[xX]([0-9a-fA-F]+);/g, (_, hex) => numericEntity(parseInt(hex, 16)))
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
}

function stripTags(html: string): string {
  return html.replace(/<!--[\s\S]*?-->/g, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()
}

function clean(html: string): string {
  return decodeHtmlEntities(stripTags(html)).replace(/\s+/g, " ").trim()
}

function pad2(n: number): string {
  return String(n).padStart(2, "0")
}

// ------------------------------------------------------------- dates (KST)

/** Today's date in Korea (UTC+9) as [year, month(1-12), day]. */
export function todayKST(now: Date = new Date()): [number, number, number] {
  const k = new Date(now.getTime() + 9 * 3600 * 1000)
  return [k.getUTCFullYear(), k.getUTCMonth() + 1, k.getUTCDate()]
}

/** "2026-11-29T23:00:00+09:00" -> "2026-11-29" (the site stores KST timestamps). */
function isoDay(raw: string | null | undefined): string | null {
  const m = raw?.match(/^(\d{4})-(\d{2})-(\d{2})/)
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null
}

/** "2026.11.29(일)" -> "2026-11-29" */
function dottedDate(raw: string | null | undefined): string | null {
  const m = raw?.match(/(\d{4})\.\s*(\d{1,2})\.\s*(\d{1,2})/)
  return m ? `${m[1]}-${pad2(Number(m[2]))}-${pad2(Number(m[3]))}` : null
}

/** The site treats an end date in year 2070 or later as 상시채용 (open-ended). */
export function isOpenEnded(raw: string | null | undefined): boolean {
  const y = Number(raw?.slice(0, 4))
  return Number.isFinite(y) && y >= 2070
}

// --------------------------------------------------------------- locations

const PLACE_ALIASES: Record<string, string> = {
  판교: "B150", // 성남시 분당구
  분당: "B150",
  일산: "B030,B031", // 고양시 일산동구, 일산서구
  강남: "I010",
  여의도: "I200", // 영등포구
  상암: "I130", // 마포구
  송도: "K080", // 인천 연수구
  동탄: "B390", // 화성시 동탄구
  서울시: "I000",
  서울특별시: "I000",
  경기도: "B000",
  제주도: "N000",
  광주: "L000", // 전남광주
  전남: "L000",
}

interface LocationIndex {
  byCode: Map<string, { parent: string; name: string }>
  byName: Map<string, string[]>
}

function buildLocationIndex(): LocationIndex {
  const byCode = new Map<string, { parent: string; name: string }>()
  const byName = new Map<string, string[]>()
  const add = (name: string, code: string) => {
    const list = byName.get(name) ?? []
    if (!list.includes(code)) list.push(code)
    byName.set(name, list)
  }
  for (const [code, parent, name] of LOCATION_ROWS) byCode.set(code, { parent, name })
  const bare = new Map<string, string[]>()
  for (const [code, parent, name] of LOCATION_ROWS) {
    if (code === parent) {
      add(name, code)
      continue
    }
    const metro = byCode.get(parent)?.name ?? ""
    add(`${metro} ${name}`, code) // "서울 강남구", "경기 성남시 분당구"
    bare.set(name, [...(bare.get(name) ?? []), code])
    // "성남시 분당구" also answers to "성남시" / "경기 성남시" (every district of that city)
    const city = name.match(/^(\S+시) \S+구$/)?.[1]
    if (city) {
      add(city, code)
      add(`${metro} ${city}`, code)
    }
  }
  // Bare district names only when unique ("강남구" yes, "중구" no).
  for (const [name, codes] of bare) if (codes.length === 1 && !byName.has(name)) byName.set(name, codes)
  return { byCode, byName }
}

const LOCATION_INDEX = buildLocationIndex()

/** One area code -> "서울 강남구" (top-level codes -> "서울"); unknown codes are returned as-is. */
export function areaLabel(code: string): string {
  const row = LOCATION_INDEX.byCode.get(code)
  if (!row) return code
  if (row.parent === code) return row.name
  const metro = LOCATION_INDEX.byCode.get(row.parent)?.name
  return metro ? `${metro} ${row.name}` : row.name
}

/**
 * Resolve --location: comma-separated Korean place names or JobKorea area codes (I000, B150 ...).
 * Returns the comma-joined code list the site expects. Throws on an unknown/ambiguous name.
 */
export function resolveLocation(input: string): string {
  const parts = input.split(",").map((s) => s.replace(/\s+/g, " ").trim()).filter(Boolean)
  if (parts.length === 0) throw new Error("--location is empty")
  const out: string[] = []
  for (const part of parts) {
    let codes: string[] | undefined
    const upper = part.toUpperCase()
    if (LOCATION_INDEX.byCode.has(upper)) codes = [upper]
    else codes = LOCATION_INDEX.byName.get(part) ?? PLACE_ALIASES[part]?.split(",")
    if (!codes) {
      throw new Error(
        `unknown location "${part}" - use a Korean region/district name (e.g. 서울, 서울 강남구, 성남시 분당구, 판교, 부산 해운대구) or a JobKorea area code (I000 = 서울); ambiguous names like 중구 need the metro prefix (서울 중구); see url-reference.md`,
      )
    }
    for (const c of codes) if (!out.includes(c)) out.push(c)
  }
  return out.join(",")
}

// ---------------------------------------------------------------- codes

/** --career values -> the site's careerType codes. */
export const CAREER_CODES: Record<string, string> = {
  신입: "1",
  경력: "2",
  경력무관: "4",
  무관: "4",
  new: "1",
  experienced: "2",
  any: "4",
}

/** Card label for careerType/careerRange, as the site renders it. */
export function careerLabel(type: string | null | undefined, range: number | null | undefined): string {
  const years = range && range > 0 && range < 100 ? `${range}년↑` : ""
  switch (type) {
    case "1":
      return "신입"
    case "2":
      return `경력${years}`
    case "3":
      return `신입·경력${years}`
    default:
      return "경력무관"
  }
}

export function educationLabel(code: string | number | null | undefined): string {
  switch (String(code ?? "0")) {
    case "3":
      return "고졸↑"
    case "4":
      return "초대졸↑"
    case "5":
      return "대졸↑"
    case "6":
      return "석사↑"
    case "7":
      return "박사↑"
    default:
      return "학력무관"
  }
}

const EMPLOYMENT: Record<string, string> = {
  "1": "정규직",
  "2": "계약직",
  "3": "인턴",
  "4": "파견직",
  "5": "도급",
  "6": "프리랜서",
  "7": "아르바이트",
  "8": "연수생/교육생",
  "9": "병역특례",
  "10": "위촉직/개인사업자",
}

/** ["1/0", "2/1"] -> "정규직, 계약직" (the part after "/" is not documented and is ignored). */
export function employmentLabel(list: string[] | null | undefined): string | null {
  const names = (list ?? []).map((s) => EMPLOYMENT[String(s).split("/")[0]]).filter(Boolean)
  return names.length ? [...new Set(names)].join(", ") : null
}

const PAY_TYPES: Record<string, string> = { "1": "연봉", "2": "월급", "3": "주급", "4": "일급", "5": "시급", "6": "건별" }

/** payTypeCode + payRange -> "연봉 4,500만원~" / "연봉 4,000~6,000만원"; null when not shown. */
export function salaryLabel(payType: number | string | null | undefined, range: { start?: string; end?: string } | null | undefined): string | null {
  const type = PAY_TYPES[String(payType ?? "0")]
  const start = Number(range?.start ?? 0)
  const end = Number(range?.end ?? 0)
  if (!type || (!start && !end)) return null
  // 연봉/월급 amounts are in 만원 (matches the card text "연봉 4,500만원~"); other pay types are
  // assumed to be in 원 (not verified on a live card).
  const unit = type === "연봉" || type === "월급" ? "만원" : "원"
  const fmt = (n: number) => n.toLocaleString("en-US")
  if (start && end) return `${type} ${fmt(start)}~${fmt(end)}${unit}`
  if (start) return `${type} ${fmt(start)}${unit}~`
  return `${type} ~${fmt(end)}${unit}`
}

// --------------------------------------------------------- Next.js payload

/** Concatenate the strings passed to `self.__next_f.push([1, "..."])` (the RSC flight data). */
export function extractFlightData(html: string): string {
  let out = ""
  for (const m of html.matchAll(/self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)/g)) {
    try {
      out += JSON.parse(m[1]) as string
    } catch {
      // a chunk that is not a plain JSON string literal is skipped
    }
  }
  return out
}

/** Return the balanced JSON object starting at `start` (which must be "{"), or null. */
function sliceJsonObject(text: string, start: number): string | null {
  let depth = 0
  let inString = false
  for (let i = start; i < text.length; i++) {
    const ch = text[i]
    if (inString) {
      if (ch === "\\") i++
      else if (ch === '"') inString = false
      continue
    }
    if (ch === '"') inString = true
    else if (ch === "{") depth++
    else if (ch === "}") {
      depth--
      if (depth === 0) return text.slice(start, i + 1)
    }
  }
  return null
}

interface DehydratedQuery {
  queryKey?: unknown[]
  state?: { data?: unknown }
}

/** Find a react-query dehydrated entry (`{"dehydratedAt":..., "queryKey":[name, ...]}`) by name. */
export function findDehydratedQuery(flight: string, name: string, accept: (q: DehydratedQuery) => boolean = () => true): DehydratedQuery | null {
  let i = 0
  while ((i = flight.indexOf('{"dehydratedAt"', i)) !== -1) {
    const raw = sliceJsonObject(flight, i)
    i++
    if (!raw || !raw.includes(`"queryKey":["${name}"`)) continue
    try {
      const q = JSON.parse(raw) as DehydratedQuery
      if (Array.isArray(q.queryKey) && q.queryKey[0] === name && accept(q)) return q
    } catch {
      // keep scanning
    }
  }
  return null
}

// ------------------------------------------------------------ search parse

export interface JobCard {
  id: string
  title: string
  company: string | null
  companyUrl: string | null
  location: string | null
  date: string | null
  dateType: "registered" | null
  deadline: string | null
  deadlineRaw: string | null
  experience: string | null
  education: string | null
  employmentType: string | null
  salary: string | null
  sectors: string[]
  url: string
}

export interface SearchPage {
  total: number | null
  cards: JobCard[]
}

export function postingUrl(id: string): string {
  return `${BASE}/Recruit/GI_Read/${id}`
}

interface RawJob {
  id?: string | number
  title?: string
  postingCompanyName?: string
  companyName?: string
  createdAt?: string
  applicationPeriod?: { start?: string; end?: string } | null
  areaCodeList?: string[] | null
  careerType?: string | null
  careerRange?: number | null
  educationCode?: string | number | null
  employmentTypeCodeList?: string[] | null
  payTypeCode?: number | string | null
  payRange?: { start?: string; end?: string } | null
  jobClassificationOrIndustry?: string | null
  userRefType?: string | null
  memberSystemNo?: string | null
  urlName?: string | null
}

function toCard(j: RawJob): JobCard | null {
  const id = j.id !== undefined && j.id !== null ? String(j.id) : ""
  const title = j.title ? decodeHtmlEntities(j.title).trim() : ""
  if (!/^\d+$/.test(id) || !title) return null

  const end = j.applicationPeriod?.end ?? null
  const open = isOpenEnded(end)
  const areas = (j.areaCodeList ?? []).filter(Boolean)
  const location = areas.length ? areaLabel(areas[0]) + (areas.length > 1 ? ` 외 ${areas.length - 1}` : "") : null

  let companyUrl: string | null = null
  if (j.urlName) companyUrl = `${BASE}/Company/${encodeURIComponent(j.urlName)}`
  else if (j.userRefType && j.memberSystemNo) companyUrl = `${BASE}/Recruit/Co_Read/${j.userRefType}/${j.memberSystemNo}`

  return {
    id,
    title,
    company: (j.postingCompanyName || j.companyName || "").trim() || null,
    companyUrl,
    location,
    date: isoDay(j.createdAt),
    dateType: j.createdAt ? "registered" : null,
    deadline: open ? null : isoDay(end),
    deadlineRaw: open ? "상시채용" : end ? end.replace("T", " ").slice(0, 16) : null,
    experience: careerLabel(j.careerType, j.careerRange),
    education: educationLabel(j.educationCode),
    employmentType: employmentLabel(j.employmentTypeCodeList),
    salary: salaryLabel(j.payTypeCode, j.payRange),
    sectors: (j.jobClassificationOrIndustry ?? "").split(",").map((s) => s.trim()).filter(Boolean),
    url: postingUrl(id),
  }
}

/**
 * Parse a /Search/ page. The job list is the dehydrated "JOB_LIST" react-query entry in the
 * Next.js payload; each job is mapped on its own so one odd record cannot break the rest.
 * Returns null when the payload has no JOB_LIST entry (markup change).
 */
export function parseSearchPage(html: string): SearchPage | null {
  const flight = extractFlightData(html)
  if (!flight) return null
  const q = findDehydratedQuery(flight, "JOB_LIST", (e) => {
    const d = e.state?.data as { content?: unknown } | undefined
    return Array.isArray(d?.content)
  })
  if (!q) return null
  const data = q.state?.data as { totalElements?: number; content: RawJob[] }
  const cards: JobCard[] = []
  for (const raw of data.content) {
    try {
      const card = toCard(raw)
      if (card) cards.push(card)
    } catch {
      // skip a malformed record
    }
  }
  return { total: typeof data.totalElements === "number" ? data.totalElements : null, cards }
}

// ------------------------------------------------------------ detail parse

export interface JobDetail {
  id: string
  title: string
  company: string | null
  companyUrl: string | null
  location: string | null
  address: string | null
  nearestStation: string | null
  date: string | null
  deadline: string | null
  deadlineRaw: string | null
  experience: string | null
  education: string | null
  employmentType: string | null
  salary: string | null
  workHours: string | null
  position: string | null
  skills: string | null
  description: string | null
  descriptionImages: string[]
  descriptionFrames: string[]
  bodyUrl: string
  url: string
}

interface JsonLdJob {
  title?: string
  datePosted?: string
  validThrough?: string
  experienceRequirements?: string
  educationRequirements?: string
  hiringOrganization?: { name?: string }
  jobLocation?: { address?: { streetAddress?: string } }
}

function parseJsonLd(html: string): JsonLdJob | null {
  for (const m of html.matchAll(/<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g)) {
    try {
      const data = JSON.parse(m[1]) as unknown
      const list = Array.isArray(data) ? data : [data]
      for (const item of list) {
        if (item && typeof item === "object" && (item as { "@type"?: string })["@type"] === "JobPosting") return item as JsonLdJob
      }
    } catch {
      // ignore malformed JSON-LD
    }
  }
  return null
}

/**
 * End of a label's value: the `</div>` that closes the label's row. `depth` starts at 1 when the
 * label itself is wrapped in a <div> (whose own `</div>` comes first). Never runs past `limit`.
 */
function rowEnd(html: string, start: number, depth: number, limit: number): number {
  const tag = /<div\b|<\/div>/g
  tag.lastIndex = start
  let m: RegExpExecArray | null
  while ((m = tag.exec(html)) && m.index < limit) {
    if (m[0] === "</div>") {
      if (depth === 0) return m.index
      depth--
    } else depth++
  }
  return limit
}

/**
 * Label/value pairs from the 모집요강 / 지원자격 blocks: each label sits in an element with the
 * `min-w-[80px]` class and its value is the rest of that row.
 */
export function parseSummaryFields(html: string): Record<string, string> {
  const labels = [...html.matchAll(/class="min-w-\[80px\]"[^>]*>\s*(?:<span[^>]*>)?\s*([^<]{1,20}?)\s*<\/span>/g)]
  const fields: Record<string, string> = {}
  labels.forEach((m, idx) => {
    const at = m.index ?? 0
    const start = at + m[0].length
    const limit = idx + 1 < labels.length ? (labels[idx + 1].index ?? html.length) : html.length
    const wrappedInDiv = html.slice(html.lastIndexOf("<", at), at).startsWith("<div")
    let end = rowEnd(html, start, wrappedInDiv ? 1 : 0, limit)
    const lt = html.lastIndexOf("<", end) // do not cut inside a tag
    if (end === limit && lt > start) end = lt
    const value = clean(html.slice(start, end).replace(/<\/li>/g, " / ").replace(/<button[\s\S]*?<\/button>/g, " "))
      .replace(/(\s*\/\s*)+$/, "")
      .replace(/^[,\s]+/, "")
      .trim()
    const label = clean(m[1])
    if (label && !(label in fields)) fields[label] = value
  })
  return fields
}

function periodValue(html: string, label: string): string | null {
  const m = html.match(new RegExp(`>${label}</span>\\s*</div>\\s*<div[^>]*>\\s*<span[^>]*>([\\s\\S]*?)</span>`))
  return m ? clean(m[1]) || null : null
}

function extractById(html: string, id: string): string | null {
  const open = new RegExp(`<div[^>]*\\bid="${id}"[^>]*>`, "i").exec(html)
  if (!open) return null
  let i = open.index + open[0].length
  let depth = 1
  while (depth > 0 && i < html.length) {
    const nextOpen = html.indexOf("<div", i)
    const nextClose = html.indexOf("</div>", i)
    if (nextClose === -1) return html.slice(open.index + open[0].length)
    if (nextOpen !== -1 && nextOpen < nextClose) {
      depth++
      i = nextOpen + 4
    } else {
      depth--
      i = nextClose + 6
    }
  }
  return html.slice(open.index + open[0].length, i - 6)
}

/** Description iframe HTML -> readable text with line breaks, plus image / nested-iframe URLs. */
export function parseDescription(html: string): { text: string | null; images: string[]; frames: string[]; found: boolean } {
  const inner = extractById(html, "detail-content")
  const body = (inner ?? html).replace(/<!--[\s\S]*?-->/g, "")
  const absolute = (s: string) => {
    const v = decodeHtmlEntities(s).trim()
    if (v.startsWith("//")) return `https:${v}`
    return /^https?:/i.test(v) ? v : null
  }
  const images = [...body.matchAll(/<img[^>]*\bsrc="([^"]+)"/gi)].map((m) => absolute(m[1])).filter((s): s is string => !!s)
  const frames = [...body.matchAll(/<iframe[^>]*\bsrc="([^"]+)"/gi)].map((m) => absolute(m[1])).filter((s): s is string => !!s)
  const withBreaks = body
    .replace(/<(script|style|noscript)[^>]*>[\s\S]*?<\/\1>/gi, "")
    .replace(/\s+/g, " ")
    .replace(/<\s*br\s*\/?>/gi, "\n")
    .replace(/<\/(p|li|ul|ol|div|h\d|tr|dt|dd|dl|table)>/gi, "\n")
  const text = withBreaks.split("\n").map(clean).filter(Boolean).join("\n").trim()
  return { text: text || null, images: [...new Set(images)], frames: [...new Set(frames)], found: inner !== null }
}

export function bodyUrlFor(pageHtml: string, id: string): string {
  const m = pageHtml.match(/\/Recruit\/GI_Read_Comt_Ifrm\?Gno=(\d+)((?:\\u0026|&amp;|&)[A-Za-z]+=[A-Za-z0-9]+)*/)
  if (m && m[1] === id) return BASE + decodeHtmlEntities(m[0].replace(/\\u0026/g, "&"))
  return `${BASE}/Recruit/GI_Read_Comt_Ifrm?Gno=${id}&isHiringCenter=false&hideMapView=true`
}

/** True when the page carries a posting (JSON-LD JobPosting or the summary block). */
export function looksLikePosting(pageHtml: string): boolean {
  return parseJsonLd(pageHtml) !== null || /class="min-w-\[80px\]"/.test(pageHtml)
}

/** Parse the posting page (summary) and the description iframe. */
export function parseDetail(pageHtml: string, bodyHtml: string, id: string): JobDetail {
  const ld = parseJsonLd(pageHtml)
  const f = parseSummaryFields(pageHtml)
  const titleTag = pageHtml.match(/<title>([^<]*)<\/title>/)?.[1]
  const titleFromTag = titleTag ? clean(titleTag).replace(/\s*\|\s*잡코리아\s*$/, "").replace(/^.*? 채용 - /, "") : ""
  // "기업정보 더보기" points at /Recruit/Co_Read/C/{no} or /company/{id}/?C_IDX=... depending on the company.
  const companyHref = pageHtml.match(/href="(https:\/\/www\.jobkorea\.co\.kr\/(?:Recruit\/Co_Read\/[A-Za-z]+\/\d+|[Cc]ompany\/\d+)[^"]*)"/)?.[1]

  const startRaw = periodValue(pageHtml, "시작일")
  const endRaw = periodValue(pageHtml, "마감일") ?? (ld?.validThrough ? ld.validThrough.replace("T", " ") : null)
  const deadline = dottedDate(endRaw) ?? (endRaw && !isOpenEnded(endRaw) ? isoDay(endRaw) : null)

  const address = f["근무지주소"]?.replace(/\s*지도보기\s*$/, "") || ld?.jobLocation?.address?.streetAddress || null
  const location = address ? address.replace(/^대한민국\s+/, "").split(/\s+/).slice(0, 2).join(" ") : null

  const desc = parseDescription(bodyHtml)

  return {
    id,
    title: ld?.title?.trim() || titleFromTag || "(untitled)",
    company: ld?.hiringOrganization?.name?.trim() || pageHtml.match(/<meta name="writer" content="([^"]*)"/)?.[1] || null,
    companyUrl: companyHref ? decodeHtmlEntities(companyHref) : null,
    location,
    address,
    nearestStation: f["인근지하철"] || null,
    date: dottedDate(startRaw) ?? isoDay(ld?.datePosted),
    deadline,
    deadlineRaw: endRaw,
    experience: f["경력"] || ld?.experienceRequirements || null,
    education: f["학력"] || ld?.educationRequirements || null,
    employmentType: f["고용형태"] || null,
    salary: f["급여"] || null,
    workHours: f["근무시간"] || null,
    position: f["모집분야"] || null,
    skills: f["스킬"] || null,
    description: desc.text,
    descriptionImages: desc.images,
    descriptionFrames: desc.frames,
    bodyUrl: bodyUrlFor(pageHtml, id),
    url: postingUrl(id),
  }
}

// ---------------------------------------------------------------- display

/** Terminal display width: Hangul/CJK characters take two columns. */
export function displayWidth(s: string): number {
  let w = 0
  for (const ch of s) {
    const cp = ch.codePointAt(0) ?? 0
    w += (cp >= 0x1100 && cp <= 0x115f) || (cp >= 0x2e80 && cp <= 0xd7a3) || (cp >= 0xf900 && cp <= 0xfaff) || (cp >= 0xff00 && cp <= 0xff60) ? 2 : 1
  }
  return w
}

export function fitCell(s: string, width: number): string {
  let out = ""
  let w = 0
  for (const ch of s) {
    const cw = displayWidth(ch)
    if (w + cw > width) break
    out += ch
    w += cw
  }
  return out + " ".repeat(width - w)
}
