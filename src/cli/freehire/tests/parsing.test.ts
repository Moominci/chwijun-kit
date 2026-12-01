import { expect, test } from "bun:test"
import { cleanHtml } from "../src/helpers.ts"

test("HTML entities are decoded once: an escaped entity stays an entity", () => {
  expect(cleanHtml("<p>a &amp;lt;b&amp;gt; &amp;amp; c &lt;d&gt;</p>")).toBe("a &lt;b&gt; &amp; c <d>")
})
