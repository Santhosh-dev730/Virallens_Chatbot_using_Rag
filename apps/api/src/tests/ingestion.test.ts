import assert from "node:assert/strict";
import test from "node:test";
import { chunkPages } from "../services/chunker.js";
import { parseDocumentBuffer } from "../services/documentParser.js";
import { embedTexts } from "../services/embeddingService.js";

test("parseDocumentBuffer converts CSV into a Markdown table", async () => {
  const csv = "Plan,Price,Users\nStarter,$19,5\nPro,$49,25\n";
  const parsed = await parseDocumentBuffer(
    Buffer.from(csv, "utf8"),
    "pricing.csv",
    "text/csv",
  );

  assert.equal(parsed.pageCount, 1);
  assert.equal(parsed.pages.length, 1);
  assert.ok(parsed.pages[0].text.includes("| Plan | Price | Users |"));
  assert.ok(parsed.pages[0].text.includes("| --- | --- | --- |"));
  assert.ok(parsed.pages[0].text.includes("| Pro | $49 | 25 |"));
});

test("chunkPages preserves section titles, page numbers, and splits large tables with repeated headers", () => {
  const bigTableRows = Array.from({ length: 20 }, (_, i) => `| Item ${i + 1} | $${(i + 1) * 10} |`).join("\n");
  const pageText = `# Financial Summary\n\n| Item | Cost |\n| --- | --- |\n${bigTableRows}`;

  const chunks = chunkPages([{ pageNumber: 3, text: pageText }], 350, 50);

  assert.ok(chunks.length >= 2);
  for (const chunk of chunks) {
    assert.equal(chunk.pageNumber, 3);
    assert.equal(chunk.sectionTitle, "Financial Summary");
    if (chunk.content.includes("| Item")) {
      assert.ok(
        chunk.content.includes("| Item | Cost |"),
        "Split table chunk must repeat the table header",
      );
    }
  }
});

test("embedTexts produces 1536-dim vectors", async () => {
  const vectors = await embedTexts(["hello world", "contract termination clause"]);
  assert.equal(vectors.length, 2);
  assert.equal(vectors[0].length, 1536);
  assert.equal(vectors[1].length, 1536);
});
