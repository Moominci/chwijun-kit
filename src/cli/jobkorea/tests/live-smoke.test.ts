import { describe, expect, test } from "bun:test"
import { parseJSON, runCLI } from "./helpers.ts"

// Hits the real site (3 requests), so it only runs when LIVE=1 (CI never sets it).
const live = process.env.LIVE === "1" ? describe : describe.skip

live("live smoke (LIVE=1)", () => {
  test("search returns results and detail works on the first id", async () => {
    const s = parseJSON<{ meta: { count: number }; results: { id: string; title: string; url: string }[] }>(
      await runCLI(["search", "-q", "AI 엔지니어", "-l", "서울", "--limit", "3"]),
    )
    expect(s.results.length).toBeGreaterThan(0)
    for (const r of s.results) {
      expect(r.id).toBeTruthy()
      expect(r.title).toBeTruthy()
      expect(r.url).toContain("jobkorea.co.kr/Recruit/GI_Read/")
    }
    const d = parseJSON<{ title: string; description: string | null; descriptionImages: string[]; descriptionFrames: string[] }>(
      await runCLI(["detail", s.results[0].id]),
    )
    expect(d.title).toBeTruthy()
    expect(d.description !== null || d.descriptionImages.length > 0 || d.descriptionFrames.length > 0).toBe(true)
  })
})
