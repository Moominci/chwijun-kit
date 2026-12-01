# JobKorea fixtures (synthetic)

Synthetic data that only imitates the structure of real JobKorea pages (observed 2026-11-22). They contain no real posting,
company, contact or personal data: companies are "가상회사A~F", ids are `12345678`..`12345683`, the contact is
`recruit@example.com`, titles are "가상 직무 A~F 채용", addresses, salaries, counts and dates (2030-01-xx) are made up,
and no value was copied from a live posting (no real titles, view counts, scores, benefit lists, editor-template
comments or image-map coordinates). Public code values (area codes such as `I010`, employment/career codes) are kept
because the parsers read them. They exist only so tests never touch the network.

- `search-page.html` - mimics `/Search/?stext=LLM&tabType=recruit`: the page `<title>`, the visible `총 1,000건` count, and a
  `JOB_LIST` react-query entry in the Next.js payload with 6 jobs, wrapped in two `self.__next_f.push([1, "..."])` chunks
  split mid-object, as the live page splits them.
- `detail-page.html` - mimics `/Recruit/GI_Read/{id}`: `<title>`, description/writer/og:url meta, the JSON-LD `JobPosting`,
  the 모집요강/지원자격 block, the 시작일/마감일 block and the company link.
- `detail-body.html` - mimics `/Recruit/GI_Read_Comt_Ifrm?Gno={id}&isHiringCenter=false&hideMapView=true`: an image-heavy
  description body (6 images, an `mailto:` link, an embed) with placeholder text.

Do not paste real pages into this directory (JobKorea's terms forbid copying and redistributing its content).
When JobKorea changes its markup, observe the new structure, update these files by hand with fake values, and update the parsers.
