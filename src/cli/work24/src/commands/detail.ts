import { DETAIL_URL, htmlFetch, parseJobDetail, writeError } from "../helpers.js"
import { reportFailure } from "../net.js"

export interface DetailOpts {
  id: string
  format: "json" | "plain"
}

export interface ParsedId {
  id: string
  infoTypeCd: string
  infoTypeGroup: string
}

const TYPES = {
  // 고용24 own postings (ids like KEC0822610220001)
  VALIDATION: "tb_workinfoworknet",
  // 공채/외부 공개 채용 (ids are plain numbers)
  OEW: "tb_workinfoopen",
} as const

/**
 * Accept a wantedAuthNo (e.g. KEC0822610220001 or 182211) or a work24.go.kr
 * detail URL. A bare id guesses the posting type from its shape (all digits ->
 * 공채 "OEW", otherwise "VALIDATION"); a URL carries its own infoTypeCd.
 * URLs on other hosts are rejected.
 */
export function normalizeId(input: string): ParsedId | null {
  const s = input.trim()
  if (/^[A-Za-z0-9]{4,30}$/.test(s)) {
    const cd = /^\d+$/.test(s) ? "OEW" : "VALIDATION"
    return { id: s, infoTypeCd: cd, infoTypeGroup: TYPES[cd] }
  }
  const hasScheme = /^https?:\/\//i.test(s)
  if (!hasScheme && !/^(www\.)?work24\.go\.kr\//i.test(s)) return null
  let u: URL
  try {
    u = new URL(hasScheme ? s : `https://${s}`)
  } catch {
    return null
  }
  if (!/(^|\.)work24\.go\.kr$/i.test(u.hostname)) return null
  const id = u.searchParams.get("wantedAuthNo")
  if (!id || !/^[A-Za-z0-9]{4,30}$/.test(id)) return null
  const cd = u.searchParams.get("infoTypeCd") || (/^\d+$/.test(id) ? "OEW" : "VALIDATION")
  const group = u.searchParams.get("infoTypeGroup") || (cd === "OEW" ? TYPES.OEW : TYPES.VALIDATION)
  return { id, infoTypeCd: cd, infoTypeGroup: group }
}

export async function runDetail(opts: DetailOpts): Promise<number> {
  const parsed = normalizeId(opts.id)
  if (!parsed) {
    writeError(`Could not parse a 고용24 wantedAuthNo from "${opts.id}"`, "BAD_ID")
    return 1
  }
  try {
    const q = new URLSearchParams({
      wantedAuthNo: parsed.id,
      infoTypeCd: parsed.infoTypeCd,
      infoTypeGroup: parsed.infoTypeGroup,
    })
    const html = await htmlFetch(`${DETAIL_URL}?${q.toString()}`)
    if (!html) {
      writeError("Job not found", "NOT_FOUND")
      return 1
    }
    const job = parseJobDetail(html, parsed.id, parsed.infoTypeCd, parsed.infoTypeGroup)
    if (job.title === "(untitled)" && !job.description) {
      writeError(`No posting found for ${parsed.id} (closed, removed, or wrong type; try the full URL from search results)`, "NOT_FOUND")
      return 1
    }

    if (opts.format === "plain") {
      const lines = [
        job.title,
        `${job.company || "-"} · ${job.location || "-"}`,
        job.salary ? `급여: ${job.salary}` : "",
        job.career ? `경력: ${job.career}` : "",
        job.education ? `학력: ${job.education}` : "",
        job.employmentType ? `고용형태: ${job.employmentType}` : "",
        job.workForm ? `근무형태: ${job.workForm}` : "",
        job.deadlineText ? `마감: ${job.deadline ?? job.deadlineText}` : "",
        job.date ? `등록: ${job.date}` : "",
        "",
        job.description || "(no description)",
        "",
        `URL: ${job.url}`,
      ].filter((l, i, a) => l !== "" || (i > 0 && a[i - 1] !== ""))
      process.stdout.write(lines.join("\n") + "\n")
    } else {
      process.stdout.write(JSON.stringify(job, null, 2) + "\n")
    }
    return 0
  } catch (e) {
    return reportFailure(e, "DETAIL_FAILED")
  }
}
