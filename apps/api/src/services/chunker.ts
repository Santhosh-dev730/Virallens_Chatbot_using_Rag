import type { ParsedPage } from "./documentParser.js";

export interface TextChunk {
  chunkIndex: number;
  pageNumber: number;
  sectionTitle: string | null;
  content: string;
}

function isHeadingLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith("|")) return false;
  if (/^#{1,4}\s+\S/.test(trimmed)) return true;
  if (
    trimmed.length >= 4 &&
    trimmed.length <= 80 &&
    !trimmed.endsWith(".") &&
    trimmed === trimmed.toUpperCase() &&
    /[A-Z]/.test(trimmed)
  ) {
    return true;
  }
  return false;
}

interface Block {
  isTable: boolean;
  text: string;
}

function splitPageIntoBlocks(pageText: string): Block[] {
  const lines = pageText.split(/\r?\n/);
  const blocks: Block[] = [];
  let buffer: string[] = [];
  let inTable = false;

  const flush = () => {
    const joined = buffer.join("\n").trim();
    if (joined) {
      blocks.push({ isTable: inTable, text: joined });
    }
    buffer = [];
  };

  for (const line of lines) {
    const isTableLine = line.trim().startsWith("|");
    if (isTableLine !== inTable) {
      flush();
      inTable = isTableLine;
    } else if (!inTable && line.trim() === "" && buffer.length > 0) {
      flush();
      continue;
    }
    buffer.push(line);
  }
  flush();
  return blocks;
}

function splitOversizedTable(tableText: string, maxChars: number): string[] {
  const lines = tableText.split("\n").filter((l) => l.trim().length > 0);
  if (lines.length <= 3) return [tableText];

  const header = lines.slice(0, 2).join("\n");
  const bodyRows = lines.slice(2);
  const parts: string[] = [];
  let current = header;

  for (const row of bodyRows) {
    if (current.length + row.length + 1 > maxChars && current !== header) {
      parts.push(current);
      current = `${header}\n${row}`;
    } else {
      current += `\n${row}`;
    }
  }
  if (current !== header) {
    parts.push(current);
  }
  return parts;
}

export function chunkPages(
  pages: ParsedPage[],
  maxChars = 1400,
  overlapChars = 150,
): TextChunk[] {
  const chunks: TextChunk[] = [];
  let currentSection: string | null = null;
  let chunkIndex = 0;

  for (const page of pages) {
    const blocks = splitPageIntoBlocks(page.text);
    let currentText = "";

    const pushChunk = (text: string) => {
      const cleaned = text.trim();
      if (!cleaned) return;
      chunks.push({
        chunkIndex: chunkIndex++,
        pageNumber: page.pageNumber,
        sectionTitle: currentSection,
        content: cleaned,
      });
    };

    for (const block of blocks) {
      if (!block.isTable) {
        const firstLine = block.text.split("\n")[0] ?? "";
        if (isHeadingLine(firstLine)) {
          currentSection = firstLine.replace(/^#+\s*/, "").trim();
        }
      }

      if (block.isTable && block.text.length > maxChars) {
        if (currentText) {
          pushChunk(currentText);
          currentText = "";
        }
        for (const tablePart of splitOversizedTable(block.text, maxChars)) {
          pushChunk(tablePart);
        }
        continue;
      }

      if (
        currentText &&
        currentText.length + block.text.length + 2 > maxChars
      ) {
        pushChunk(currentText);
        const tail =
          overlapChars > 0 && !block.isTable
            ? currentText.slice(-overlapChars).trim()
            : "";
        currentText = tail ? `${tail}\n\n${block.text}` : block.text;
      } else {
        currentText = currentText ? `${currentText}\n\n${block.text}` : block.text;
      }
    }

    if (currentText) {
      pushChunk(currentText);
    }
  }

  return chunks;
}
