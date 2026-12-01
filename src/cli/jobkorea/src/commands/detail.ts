import { bodyUrlFor, htmlFetch, looksLikePosting, parseDetail, postingUrl, writeError } from "../helpers.js"
import { reportFailure } from "../net.js"

export interface DetailOpts {
  id: string
  format: "json" | "plain"
}

const JOBKOREA_HOST = /(^|\.)jobkorea\.co\.kr$/i

/**
 * Accept a raw posting id or a jobkorea.co.kr posting URL (`/Recruit/GI_Read/{id}` or `?Gno={id}`).
 * URLs on any other host are rejected so a foreign link is never mistaken for a JobKorea id.
 */
export function normalizeId(input: string): string | null {
  const trimmed = input.trim()
  if (/^\d{5,}$/.test(trimmed)) return trimmed
  const hasScheme = /^https?:\/\//i.test(trimmed)
  if (hasScheme || /^[a-z0-9.-]+\.[a-z]{2,}(\/|$)/i.test(trimmed)) {
    let parsed: URL
    try {
      parsed = new URL(hasScheme ? trimmed : `https://${trimmed}`)
    } catch {
      return null
    }
    if (!JOBKOREA_HOST.test(parsed.hostname)) return null
    const fromPath = parsed.pathname.match(/\/Recruit\/GI_Read\/(\d{5,})/i)?.[1]
    if (fromPath) return fromPath
    const gno = parsed.searchParams.get("Gno") ?? parsed.searchParams.get("gno")
    return gno && /^\d{5,}$/.test(gno) ? gno : null
  }
  return null
}

export async function runDetail(opts: DetailOpts): Promise<number> {
  const id = normalizeId(opts.id)
  if (!id) {
    writeError(`Could not parse a JobKorea posting id from "${opts.id}"`, "BAD_ID")
    return 1
  }
  try {
    const page = await htmlFetch(postingUrl(id))
    if (!page) {
      writeError("Posting not found (it may have expired or been removed)", "NOT_FOUND")
      return 1
    }
    if (!looksLikePosting(page)) {
      writeError("The posting page has neither JobPosting data nor the summary block - JobKorea markup may have changed; see url-reference.md", "PARSE_FAILED")
      return 1
    }
    // The description is a separate page the posting shows in an iframe (one more request).
    const body = await htmlFetch(bodyUrlFor(page, id))
    const job = parseDetail(page, body, id)

    if (opts.format === "plain") {
      let bodyText = job.description ?? "(no description text)"
      if (job.descriptionImages.length) {
        bodyText += `\n\n(본문에 이미지 ${job.descriptionImages.length}장이 있습니다${job.description ? "" : " - 본문이 이미지로만 올라온 공고입니다"})\n${job.descriptionImages.join("\n")}`
      }
      if (job.descriptionFrames.length) bodyText += `\n\n(본문 안에 다른 페이지가 iframe으로 들어 있습니다)\n${job.descriptionFrames.join("\n")}`
      const lines = [
        job.title,
        `${job.company ?? "—"} · ${job.location ?? "—"}`,
        "",
        job.position ? `모집분야: ${job.position}` : "",
        job.experience ? `경력: ${job.experience}` : "",
        job.education ? `학력: ${job.education}` : "",
        job.employmentType ? `고용형태: ${job.employmentType}` : "",
        job.salary ? `급여: ${job.salary}` : "",
        job.workHours ? `근무시간: ${job.workHours}` : "",
        job.address ? `근무지: ${job.address}` : "",
        job.skills ? `스킬: ${job.skills}` : "",
        job.deadlineRaw ? `마감일: ${job.deadlineRaw}` : "",
        "",
        bodyText,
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
