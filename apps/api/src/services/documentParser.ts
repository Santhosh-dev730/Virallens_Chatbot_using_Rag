import { extname } from "node:path";

export interface ParsedPage {
  pageNumber: number;
  text: string;
}

export interface ParsedDocument {
  pages: ParsedPage[];
  pageCount: number;
}

interface PositionedItem {
  str: string;
  x: number;
  y: number;
  width: number;
}

interface VisualRow {
  y: number;
  cells: string[];
}

function groupItemsIntoRows(items: PositionedItem[]): VisualRow[] {
  const nonEmpty = items.filter((item) => item.str.trim().length > 0);
  if (nonEmpty.length === 0) return [];

  // Sort top-to-bottom (higher Y first in PDF coordinates), then left-to-right.
  const sorted = [...nonEmpty].sort((a, b) => {
    if (Math.abs(b.y - a.y) > 3) return b.y - a.y;
    return a.x - b.x;
  });

  const rows: { y: number; items: PositionedItem[] }[] = [];
  for (const item of sorted) {
    const lastRow = rows[rows.length - 1];
    if (lastRow && Math.abs(lastRow.y - item.y) <= 3.5) {
      lastRow.items.push(item);
    } else {
      rows.push({ y: item.y, items: [item] });
    }
  }

  return rows.map((row) => {
    row.items.sort((a, b) => a.x - b.x);
    const cells: string[] = [];
    let currentCell = "";
    let prevRight = -Infinity;

    for (const item of row.items) {
      const gap = item.x - prevRight;
      if (prevRight === -Infinity) {
        currentCell = item.str;
      } else if (gap > 16) {
        // Wide horizontal gap indicates a new table column.
        cells.push(currentCell.trim());
        currentCell = item.str;
      } else {
        const needsSpace =
          gap > 2 &&
          !currentCell.endsWith(" ") &&
          !item.str.startsWith(" ");
        currentCell += (needsSpace ? " " : "") + item.str;
      }
      prevRight = item.x + Math.max(item.width, item.str.length * 3);
    }

    if (currentCell.trim()) {
      cells.push(currentCell.trim());
    }

    return { y: row.y, cells };
  });
}

function formatRowsWithTables(rows: VisualRow[]): string {
  const lines: string[] = [];
  let i = 0;

  while (i < rows.length) {
    // Detect contiguous multi-column rows (2+ cells) as a table block.
    if (rows[i].cells.length >= 2) {
      let j = i;
      while (j < rows.length && rows[j].cells.length >= 2) {
        j++;
      }
      if (j - i >= 2) {
        const tableRows = rows.slice(i, j);
        const colCount = Math.max(...tableRows.map((r) => r.cells.length));
        const padRow = (cells: string[]) => {
          const padded = [...cells];
          while (padded.length < colCount) padded.push("");
          return `| ${padded.map((c) => c.replace(/\|/g, "\\|")).join(" | ")} |`;
        };

        lines.push(padRow(tableRows[0].cells));
        lines.push(`| ${Array(colCount).fill("---").join(" | ")} |`);
        for (let k = 1; k < tableRows.length; k++) {
          lines.push(padRow(tableRows[k].cells));
        }
        lines.push("");
        i = j;
        continue;
      }
    }

    lines.push(rows[i].cells.join(" "));
    i++;
  }

  return lines.join("\n").trim();
}

async function parsePdf(buffer: Buffer): Promise<ParsedDocument> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const loadingTask = pdfjs.getDocument({
    data: new Uint8Array(buffer),
    useSystemFonts: true,
    isEvalSupported: false,
    verbosity: 0,
  });
  const pdf = await loadingTask.promise;
  const pages: ParsedPage[] = [];

  for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
    const page = await pdf.getPage(pageNum);
    const content = await page.getTextContent();
    const positioned: PositionedItem[] = [];

    for (const raw of content.items) {
      if ("str" in raw && typeof raw.str === "string") {
        const transform = raw.transform as number[];
        positioned.push({
          str: raw.str,
          x: transform[4] ?? 0,
          y: transform[5] ?? 0,
          width: typeof raw.width === "number" ? raw.width : 0,
        });
      }
    }

    const rows = groupItemsIntoRows(positioned);
    const pageText = formatRowsWithTables(rows);
    if (pageText.length > 0) {
      pages.push({ pageNumber: pageNum, text: pageText });
    }
  }

  return {
    pages,
    pageCount: pdf.numPages,
  };
}

function parseCsvToMarkdown(text: string): string {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return "";

  const parseLine = (line: string): string[] => {
    const cells: string[] = [];
    let current = "";
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        inQuotes = !inQuotes;
      } else if (ch === "," && !inQuotes) {
        cells.push(current.trim());
        current = "";
      } else {
        current += ch;
      }
    }
    cells.push(current.trim());
    return cells;
  };

  const rows = lines.map(parseLine);
  const colCount = Math.max(...rows.map((r) => r.length));
  const formatRow = (cells: string[]) => {
    const padded = [...cells];
    while (padded.length < colCount) padded.push("");
    return `| ${padded.map((c) => c.replace(/\|/g, "\\|")).join(" | ")} |`;
  };

  const md: string[] = [
    formatRow(rows[0]),
    `| ${Array(colCount).fill("---").join(" | ")} |`,
    ...rows.slice(1).map(formatRow),
  ];
  return md.join("\n");
}

export async function parseDocumentBuffer(
  buffer: Buffer,
  filename: string,
  mimeType: string,
): Promise<ParsedDocument> {
  const ext = extname(filename).toLowerCase();

  if (ext === ".pdf" || mimeType === "application/pdf") {
    return parsePdf(buffer);
  }

  const rawText = buffer.toString("utf8").trim();
  if (ext === ".csv" || mimeType === "text/csv") {
    const md = parseCsvToMarkdown(rawText);
    return {
      pages: md ? [{ pageNumber: 1, text: md }] : [],
      pageCount: 1,
    };
  }

  // Plain text / Markdown: split on form-feed if present, otherwise 1 page.
  const rawPages = rawText.split("\f").map((p) => p.trim()).filter(Boolean);
  const pages: ParsedPage[] = rawPages.map((text, idx) => ({
    pageNumber: idx + 1,
    text,
  }));

  return {
    pages,
    pageCount: Math.max(pages.length, 1),
  };
}
