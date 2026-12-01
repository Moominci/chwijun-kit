import { describe, expect, test } from "bun:test"
import { runCLI } from "./helpers.ts"

function expectJsonError(stderr: string, code: string) {
  const err = JSON.parse(stderr)
  expect(err.code).toBe(code)
  expect(typeof err.error).toBe("string")
}

describe("CLI contract (offline: every case fails before any network request)", () => {
  test("bogus flag exits 1 with JSON error on stderr and empty stdout", async () => {
    const r = await runCLI(["search", "-q", "x", "--bogus", "1"])
    expect(r.exitCode).toBe(1)
    expect(r.stdout).toBe("")
    expectJsonError(r.stderr, "UNKNOWN_FLAG")
  })
  test("search without query", async () => {
    const r = await runCLI(["search", "-l", "서울"])
    expect(r.exitCode).toBe(1)
    expectJsonError(r.stderr, "NO_QUERY")
  })
  test("empty or too long --query", async () => {
    expectJsonError((await runCLI(["search", "-q", ""])).stderr, "BAD_ARG")
    expectJsonError((await runCLI(["search", "-q", "가".repeat(31)])).stderr, "BAD_ARG")
  })
  test("bad numeric flags", async () => {
    for (const args of [["--jobage", "0"], ["--page", "0"], ["--page", "501"], ["--limit", "x"]]) {
      const r = await runCLI(["search", "-q", "x", ...args])
      expect(r.exitCode).toBe(1)
      expectJsonError(r.stderr, "BAD_ARG")
    }
  })
  test("bad --format, --sort and --career", async () => {
    expectJsonError((await runCLI(["search", "-q", "x", "--format", "xml"])).stderr, "BAD_ARG")
    expectJsonError((await runCLI(["search", "-q", "x", "--sort", "salary"])).stderr, "BAD_ARG")
    expectJsonError((await runCLI(["search", "-q", "x", "--career", "인턴"])).stderr, "BAD_ARG")
  })
  test("unknown location", async () => {
    const r = await runCLI(["search", "-q", "x", "-l", "아틀란티스"])
    expect(r.exitCode).toBe(1)
    expectJsonError(r.stderr, "BAD_LOCATION")
  })
  test("detail without id / with a foreign URL", async () => {
    const a = await runCLI(["detail"])
    expect(a.exitCode).toBe(1)
    expectJsonError(a.stderr, "NO_ID")
    const b = await runCLI(["detail", "https://example.com/Recruit/GI_Read/12345683"])
    expect(b.exitCode).toBe(1)
    expectJsonError(b.stderr, "BAD_ID")
  })
  test("unknown command", async () => {
    const r = await runCLI(["frobnicate"])
    expect(r.exitCode).toBe(1)
    expectJsonError(r.stderr, "BAD_CMD")
  })
})
