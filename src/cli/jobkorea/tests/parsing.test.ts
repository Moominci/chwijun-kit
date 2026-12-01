import { describe, expect, test } from "bun:test"
import { readFileSync } from "fs"
import { join } from "path"
import {
  assertAllowedUrl,
  careerLabel,
  educationLabel,
  employmentLabel,
  extractFlightData,
  parseDescription,
  parseDetail,
  parseSearchPage,
  resolveLocation,
  salaryLabel,
} from "../src/helpers.ts"
import { buildRequest, filterByAge, periodFor } from "../src/commands/search.ts"
import { normalizeId } from "../src/commands/detail.ts"

const fx = (name: string) => readFileSync(join(import.meta.dir, "fixtures", name), "utf-8")

describe("parseSearchPage (fixture)", () => {
  const page = parseSearchPage(fx("search-page.html"))!

  test("reads the total and every job in the embedded JOB_LIST (split across two push chunks)", () => {
    expect(page).not.toBeNull()
    expect(page.total).toBe(1000)
    expect(page.cards.map((c) => c.id)).toEqual(["12345678", "12345679", "12345680", "12345681", "12345682", "12345683"])
  })

  test("a card has every contract field", () => {
    const c = page.cards.find((x) => x.id === "12345683")!
    expect(c.title).toBe("가상 직무 F 채용")
    expect(c.company).toBe("가상회사F")
    expect(c.companyUrl).toBe("https://www.jobkorea.co.kr/Recruit/Co_Read/C/90000006")
    expect(c.location).toBe("서울 강남구")
    expect(c.date).toBe("2030-01-01")
    expect(c.dateType).toBe("registered")
    expect(c.deadline).toBe("2030-01-31")
    expect(c.experience).toBe("경력5년↑")
    expect(c.education).toBe("학력무관")
    expect(c.employmentType).toBe("정규직")
    expect(c.salary).toBeNull()
    expect(c.sectors).toEqual(["IT컨설팅", "AI/ML엔지니어"])
    expect(c.url).toBe("https://www.jobkorea.co.kr/Recruit/GI_Read/12345683")
  })

  test("multi-region, salary, 신입·경력 and 상시채용 variants", () => {
    const byId = new Map(page.cards.map((c) => [c.id, c]))
    const first = byId.get("12345678")!
    expect(first.location).toBe("서울 종로구 외 2")
    expect(first.salary).toBe("연봉 4,000만원~")
    expect(first.experience).toBe("신입·경력")
    expect(first.education).toBe("대졸↑")
    expect(first.companyUrl).toBe("https://www.jobkorea.co.kr/Company/90000001")
    const always = byId.get("12345681")!
    expect(always.deadline).toBeNull()
    expect(always.deadlineRaw).toBe("상시채용")
    expect(byId.get("12345680")!.employmentType).toBe("정규직, 계약직, 프리랜서")
    expect(byId.get("12345680")!.experience).toBe("신입·경력1년↑")
    expect(byId.get("12345682")!.location).toBe("인천 영종구")
  })

  test("missing payload -> null (the command turns this into PARSE_FAILED, not an empty list)", () => {
    expect(parseSearchPage("<html><body><a href='/Recruit/GI_Read/1'>x</a></body></html>")).toBeNull()
    const noList = fx("search-page.html").replaceAll("JOB_LIST", "SOMETHING_ELSE")
    expect(parseSearchPage(noList)).toBeNull()
  })

  test("a malformed record does not break the others", () => {
    const html = fx("search-page.html").replace('\\"title\\":\\"가상 직무 C 채용\\"', '\\"title\\":\\"\\"')
    const p = parseSearchPage(html)!
    expect(p.cards.length).toBe(5)
  })

  test("flight data concatenates every push chunk", () => {
    expect(extractFlightData(fx("search-page.html"))).toContain('"title":"가상 직무 F 채용"')
  })
})

describe("labels", () => {
  test("career / education / employment / salary", () => {
    expect(careerLabel("1", 0)).toBe("신입")
    expect(careerLabel("2", 100)).toBe("경력")
    expect(careerLabel("3", 2)).toBe("신입·경력2년↑")
    expect(careerLabel("4", 0)).toBe("경력무관")
    expect(educationLabel("6")).toBe("석사↑")
    expect(educationLabel(0)).toBe("학력무관")
    expect(employmentLabel(["1/0", "1/1"])).toBe("정규직")
    expect(employmentLabel([])).toBeNull()
    expect(salaryLabel(1, { start: "4000", end: "6000" })).toBe("연봉 4,000~6,000만원")
    expect(salaryLabel(0, { start: "0", end: "0" })).toBeNull()
  })
})

describe("parseDetail (fixture)", () => {
  const d = parseDetail(fx("detail-page.html"), fx("detail-body.html"), "12345683")

  test("summary fields", () => {
    expect(d.title).toBe("가상 직무 F 채용")
    expect(d.company).toBe("가상회사F")
    expect(d.companyUrl).toBe("https://www.jobkorea.co.kr/Recruit/Co_Read/C/90000006")
    expect(d.position).toBe("가상 직무 F")
    expect(d.experience).toBe("경력 (5년이상)")
    expect(d.education).toBe("학력무관")
    expect(d.employmentType).toBe("정규직 (가상 조건)")
    expect(d.salary).toBe("회사 내규에 따름 (면접 후 결정)")
    expect(d.workHours).toBe("주5일(월~금) / 09:00 ~ 18:00")
    expect(d.address).toBe("서울 가상구 가상로 1 (가상동, 가상빌딩) 5층")
    expect(d.location).toBe("서울 가상구")
    expect(d.skills).toBe("가상 스킬 1, 가상 스킬 2")
    expect(d.nearestStation).toBeNull()
    expect(d.date).toBe("2030-01-01")
    expect(d.deadline).toBe("2030-01-31")
    expect(d.deadlineRaw).toBe("2030.01.31(목)")
    expect(d.url).toBe("https://www.jobkorea.co.kr/Recruit/GI_Read/12345683")
    expect(d.bodyUrl).toBe("https://www.jobkorea.co.kr/Recruit/GI_Read_Comt_Ifrm?Gno=12345683&isHiringCenter=false&hideMapView=true")
  })

  test("description text keeps line breaks; images are listed", () => {
    expect(d.description).toContain("가상 업무 1: 가상 업무 설명")
    expect(d.description).not.toContain("가상 주석")
    expect(d.description).toContain("\n")
    expect(d.description).not.toContain("<")
    expect(d.descriptionImages.length).toBe(6)
    expect(d.descriptionImages[0]).toStartWith("https://file1.jobkorea.co.kr/")
    expect(d.descriptionFrames).toEqual([])
  })

  test("image-only and iframe bodies are reported, not hidden", () => {
    const body = '<div id="detail-content"><img src="//file1.jobkorea.co.kr/a.png"><iframe src="https://example.com/job"></iframe></div>'
    const p = parseDescription(body)
    expect(p.text).toBeNull()
    expect(p.images).toEqual(["https://file1.jobkorea.co.kr/a.png"])
    expect(p.frames).toEqual(["https://example.com/job"])
  })

  test("lowercase /company/ link, 대한민국 address prefix and named entities (live 2026-11-22 variants)", () => {
    const page =
      '<a href="https://www.jobkorea.co.kr/company/90000007/?C_IDX=1" target="_blank">기업정보 더보기</a>' +
      '<div class="flex gap-[20px]"><span class="min-w-[80px]">근무지주소</span><span>대한민국 서울특별시 서초구 가상로 1</span></div>'
    const j = parseDetail(page, '<div id="detail-content"><p>&lsquo;가상 문구&rsquo; &middot; 샘플</p></div>', "12345684")
    expect(j.companyUrl).toBe("https://www.jobkorea.co.kr/company/90000007/?C_IDX=1")
    expect(j.location).toBe("서울특별시 서초구")
    expect(j.description).toBe("\u2018가상 문구\u2019 \u00b7 샘플")
  })

  test("JSON-LD fills in when the summary block is missing", () => {
    const head = fx("detail-page.html").split("<body>")[0] + "</html>"
    const j = parseDetail(head, "", "12345683")
    expect(j.experience).toBe("경력")
    expect(j.education).toBe("학력무관")
    expect(j.deadline).toBe("2030-01-31")
    expect(j.date).toBe("2030-01-01")
  })
})

describe("request building", () => {
  test("location goes to the URL and the searchBarLocal cookie", () => {
    const r = buildRequest({ query: "AI 엔지니어", location: "서울,판교", career: "1", page: 2, format: "json" })
    const u = new URL(r.url)
    expect(u.pathname).toBe("/Search/")
    expect(u.searchParams.get("stext")).toBe("AI 엔지니어")
    expect(u.searchParams.get("tabType")).toBe("recruit")
    expect(u.searchParams.get("local")).toBe("I000,B150")
    expect(u.searchParams.get("careerType")).toBe("1")
    expect(u.searchParams.get("Page_No")).toBe("2")
    expect(u.searchParams.get("ord")).toBeNull()
    expect(r.cookie).toBe("searchBarLocal=I000%2CB150")
  })
  test("--jobage sorts by date and narrows with the site's period filter", () => {
    const u = new URL(buildRequest({ query: "LLM", jobage: 7, page: 1, format: "json" }).url)
    expect(u.searchParams.get("ord")).toBe("RegDtDesc")
    expect(u.searchParams.get("period")).toBe("4")
    expect(periodFor(1)).toBe("3")
    expect(periodFor(30)).toBe("5")
    expect(periodFor(90)).toBeNull()
  })
  test("filterByAge keeps recent cards", () => {
    const page = parseSearchPage(fx("search-page.html"))!
    const kept = filterByAge(page.cards, 3, [2030, 1, 10]).map((c) => c.id)
    expect(kept).toEqual(["12345678", "12345679"])
  })
})

describe("resolveLocation", () => {
  test("names, districts, aliases and codes", () => {
    expect(resolveLocation("서울")).toBe("I000")
    expect(resolveLocation("서울 강남구")).toBe("I010")
    expect(resolveLocation("강남구")).toBe("I010")
    expect(resolveLocation("성남시 분당구")).toBe("B150")
    expect(resolveLocation("판교")).toBe("B150")
    expect(resolveLocation("성남시")).toBe("B150,B160,B170")
    expect(resolveLocation("부산 해운대구")).toBe("H160")
    expect(resolveLocation("i000,B150")).toBe("I000,B150")
  })
  test("unknown and ambiguous names throw", () => {
    expect(() => resolveLocation("아틀란티스")).toThrow(/unknown location/)
    expect(() => resolveLocation("중구")).toThrow(/unknown location/)
  })
})

describe("access rules", () => {
  test("robots.txt disallowed paths and foreign hosts are refused", () => {
    expect(() => assertAllowedUrl("https://www.jobkorea.co.kr/Search/?stext=x")).not.toThrow()
    expect(() => assertAllowedUrl("https://www.jobkorea.co.kr/Recruit/GI_Read/12345683")).not.toThrow()
    expect(() => assertAllowedUrl("https://www.jobkorea.co.kr/Recruit/GI_Read_Comt_Ifrm?Gno=1")).not.toThrow()
    for (const p of ["/Login/Login.asp", "/User/Mng", "/my/", "/Corp/x", "/RecrtMng/x", "/Text_Co/x", "/Salary/mylist", "/Recruit/JobList/SpaceClick"]) {
      expect(() => assertAllowedUrl(`https://www.jobkorea.co.kr${p}`)).toThrow(/robots/)
    }
    expect(() => assertAllowedUrl("https://example.com/Search/")).toThrow(/only requests/)
  })
})

describe("normalizeId", () => {
  test("ids and jobkorea URLs", () => {
    expect(normalizeId("12345683")).toBe("12345683")
    expect(normalizeId("https://www.jobkorea.co.kr/Recruit/GI_Read/12345683?Oem_Code=C1&logpath=1")).toBe("12345683")
    expect(normalizeId("www.jobkorea.co.kr/Recruit/GI_Read/12345683")).toBe("12345683")
    expect(normalizeId("https://www.jobkorea.co.kr/Recruit/GI_Read_Comt_Ifrm?Gno=12345683")).toBe("12345683")
    expect(normalizeId("https://example.com/Recruit/GI_Read/12345683")).toBeNull()
    expect(normalizeId("abc")).toBeNull()
  })
})
