import { randomUUID } from "node:crypto";
import { mkdir, unlink, writeFile } from "node:fs/promises";
import { basename, extname, resolve } from "node:path";
import { Router } from "express";
import multer from "multer";
import type {
  DocumentChunkDTO,
  DocumentDTO,
  DocumentStatus,
} from "@virallens/shared";
import { env } from "../config/env.js";
import { pool } from "../db/pool.js";
import { getAuthUser, requireAuth } from "../middleware/auth.js";
import { chunkPages } from "../services/chunker.js";
import { parseDocumentBuffer } from "../services/documentParser.js";
import {
  embedTexts,
  summarizeDocument,
  toPgVector,
} from "../services/embeddingService.js";

export const documentsRouter = Router();

documentsRouter.use(requireAuth);

const ALLOWED_EXTENSIONS = new Set([".pdf", ".txt", ".md", ".csv"]);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: env.MAX_FILE_SIZE_MB * 1024 * 1024,
  },
});

interface DocumentRow {
  id: string;
  user_id: string;
  logical_key: string;
  filename: string;
  mime_type: string;
  size_bytes: string | number;
  storage_path: string;
  version: number;
  is_latest: boolean;
  status: DocumentStatus;
  summary: string | null;
  page_count: number | null;
  created_at: Date;
}

interface ChunkRow {
  id: string;
  document_id: string;
  chunk_index: number;
  page_number: number | null;
  section_title: string | null;
  content: string;
}

function toDocumentDTO(row: Omit<DocumentRow, "storage_path">): DocumentDTO {
  return {
    id: row.id,
    userId: row.user_id,
    logicalKey: row.logical_key,
    filename: row.filename,
    mimeType: row.mime_type,
    sizeBytes: Number(row.size_bytes),
    version: row.version,
    isLatest: row.is_latest,
    status: row.status,
    summary: row.summary,
    pageCount: row.page_count,
    createdAt: row.created_at.toISOString(),
  };
}

function sanitizeFilename(name: string): string {
  const base = basename(name).replace(/[^\w.\-()\s]/g, "_").trim();
  return base || "document";
}

function deriveLogicalKey(filename: string, explicitKey?: unknown): string {
  if (typeof explicitKey === "string" && explicitKey.trim().length > 0) {
    return explicitKey.trim().toLowerCase().slice(0, 120);
  }
  return sanitizeFilename(filename).toLowerCase();
}

async function safeUnlink(filePath: string): Promise<void> {
  try {
    await unlink(filePath);
  } catch (err: unknown) {
    if ((err as { code?: string })?.code !== "ENOENT") {
      console.warn("[documents] Failed to delete file:", filePath, err);
    }
  }
}

documentsRouter.get("/", async (req, res) => {
  const { userId } = getAuthUser(req);
  try {
    const result = await pool.query<DocumentRow>(
      `SELECT id, user_id, logical_key, filename, mime_type, size_bytes,
              version, is_latest, status, summary, page_count, created_at
       FROM documents
       WHERE user_id = $1 AND is_latest = TRUE
       ORDER BY created_at DESC`,
      [userId],
    );
    res.json({ documents: result.rows.map(toDocumentDTO) });
  } catch (err) {
    console.error("[documents/list]", err);
    res.status(500).json({ error: "Failed to list documents" });
  }
});

documentsRouter.post("/", upload.single("file"), async (req, res) => {
  const { userId } = getAuthUser(req);
  const file = req.file;
  if (!file) {
    res.status(400).json({ error: "No file uploaded" });
    return;
  }

  const safeName = sanitizeFilename(file.originalname);
  const ext = extname(safeName).toLowerCase();
  if (!ALLOWED_EXTENSIONS.has(ext)) {
    res.status(400).json({
      error: `Unsupported file type "${ext}". Allowed: ${Array.from(ALLOWED_EXTENSIONS).join(", ")}`,
    });
    return;
  }

  const logicalKey = deriveLogicalKey(safeName, req.body?.logicalKey);
  let storagePath = "";

  try {
    const parsed = await parseDocumentBuffer(
      file.buffer,
      safeName,
      file.mimetype,
    );
    const chunks = chunkPages(parsed.pages);

    if (chunks.length === 0) {
      res.status(400).json({
        error:
          "Could not extract any readable text from this file. Scanned image-only PDFs are not supported without OCR.",
      });
      return;
    }

    const [embeddings, summary] = await Promise.all([
      embedTexts(chunks.map((c) => c.content)),
      summarizeDocument(safeName, chunks),
    ]);

    const userUploadDir = resolve(env.UPLOAD_DIR, userId);
    await mkdir(userUploadDir, { recursive: true });
    storagePath = resolve(userUploadDir, `${randomUUID()}-${safeName}`);
    await writeFile(storagePath, file.buffer);

    const client = await pool.connect();
    try {
      await client.query("BEGIN");

      const prevRes = await client.query<{ id: string; version: number }>(
        `SELECT id, version
         FROM documents
         WHERE user_id = $1 AND logical_key = $2 AND is_latest = TRUE
         FOR UPDATE`,
        [userId, logicalKey],
      );

      let nextVersion = 1;
      if (prevRes.rows[0]) {
        nextVersion = prevRes.rows[0].version + 1;
        await client.query(
          `UPDATE documents SET is_latest = FALSE WHERE id = $1`,
          [prevRes.rows[0].id],
        );
      }

      const docRes = await client.query<DocumentRow>(
        `INSERT INTO documents (
           user_id, logical_key, filename, mime_type, size_bytes,
           storage_path, version, is_latest, status, summary, page_count
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, TRUE, 'ready', $8, $9)
         RETURNING id, user_id, logical_key, filename, mime_type, size_bytes,
                   version, is_latest, status, summary, page_count, created_at`,
        [
          userId,
          logicalKey,
          safeName,
          file.mimetype || "application/octet-stream",
          file.size,
          storagePath,
          nextVersion,
          summary,
          parsed.pageCount,
        ],
      );

      const newDoc = docRes.rows[0];

      for (let i = 0; i < chunks.length; i++) {
        const chunk = chunks[i];
        const vec = toPgVector(embeddings[i]);
        await client.query(
          `INSERT INTO document_chunks (
             document_id, user_id, chunk_index, page_number, section_title, content, embedding
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7::vector)`,
          [
            newDoc.id,
            userId,
            chunk.chunkIndex,
            chunk.pageNumber,
            chunk.sectionTitle,
            chunk.content,
            vec,
          ],
        );
      }

      await client.query("COMMIT");
      res.status(201).json({ document: toDocumentDTO(newDoc) });
    } catch (dbErr) {
      await client.query("ROLLBACK");
      await safeUnlink(storagePath);
      throw dbErr;
    } finally {
      client.release();
    }
  } catch (err) {
    console.error("[documents/upload]", err);
    res.status(500).json({ error: "Failed to process and index document" });
  }
});

documentsRouter.get("/:id", async (req, res) => {
  const { userId } = getAuthUser(req);
  const documentId = req.params.id;
  try {
    const result = await pool.query<DocumentRow>(
      `SELECT id, user_id, logical_key, filename, mime_type, size_bytes,
              version, is_latest, status, summary, page_count, created_at
       FROM documents
       WHERE id = $1 AND user_id = $2`,
      [documentId, userId],
    );
    const row = result.rows[0];
    if (!row) {
      res.status(404).json({ error: "Document not found" });
      return;
    }
    res.json({ document: toDocumentDTO(row) });
  } catch (err) {
    console.error("[documents/get]", err);
    res.status(500).json({ error: "Failed to fetch document" });
  }
});

documentsRouter.get("/:id/versions", async (req, res) => {
  const { userId } = getAuthUser(req);
  const documentId = req.params.id;
  try {
    const target = await pool.query<{ logical_key: string }>(
      `SELECT logical_key FROM documents WHERE id = $1 AND user_id = $2`,
      [documentId, userId],
    );
    const row = target.rows[0];
    if (!row) {
      res.status(404).json({ error: "Document not found" });
      return;
    }

    const versionsRes = await pool.query<DocumentRow>(
      `SELECT id, user_id, logical_key, filename, mime_type, size_bytes,
              version, is_latest, status, summary, page_count, created_at
       FROM documents
       WHERE user_id = $1 AND logical_key = $2
       ORDER BY version DESC`,
      [userId, row.logical_key],
    );
    res.json({ versions: versionsRes.rows.map(toDocumentDTO) });
  } catch (err) {
    console.error("[documents/versions]", err);
    res.status(500).json({ error: "Failed to fetch document versions" });
  }
});

documentsRouter.get("/:id/chunks", async (req, res) => {
  const { userId } = getAuthUser(req);
  const documentId = req.params.id;
  try {
    const chunksRes = await pool.query<ChunkRow>(
      `SELECT id, document_id, chunk_index, page_number, section_title, content
       FROM document_chunks
       WHERE document_id = $1 AND user_id = $2
       ORDER BY chunk_index ASC`,
      [documentId, userId],
    );

    const chunks: DocumentChunkDTO[] = chunksRes.rows.map((r) => ({
      id: r.id,
      documentId: r.document_id,
      chunkIndex: r.chunk_index,
      pageNumber: r.page_number,
      sectionTitle: r.section_title,
      content: r.content,
    }));

    res.json({ chunks });
  } catch (err) {
    console.error("[documents/chunks]", err);
    res.status(500).json({ error: "Failed to fetch document chunks" });
  }
});

documentsRouter.delete("/:id", async (req, res) => {
  const { userId } = getAuthUser(req);
  const documentId = req.params.id;
  const scope = req.query.scope === "version" ? "version" : "all";

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const targetRes = await client.query<{
      id: string;
      logical_key: string;
      storage_path: string;
      is_latest: boolean;
    }>(
      `SELECT id, logical_key, storage_path, is_latest
       FROM documents
       WHERE id = $1 AND user_id = $2
       FOR UPDATE`,
      [documentId, userId],
    );

    const target = targetRes.rows[0];
    if (!target) {
      await client.query("ROLLBACK");
      res.status(404).json({ error: "Document not found" });
      return;
    }

    let deletedPaths: string[] = [];

    if (scope === "all") {
      const delRes = await client.query<{ storage_path: string }>(
        `DELETE FROM documents
         WHERE user_id = $1 AND logical_key = $2
         RETURNING storage_path`,
        [userId, target.logical_key],
      );
      deletedPaths = delRes.rows.map((r) => r.storage_path);
    } else {
      await client.query(
        `DELETE FROM documents WHERE id = $1 AND user_id = $2`,
        [target.id, userId],
      );
      deletedPaths = [target.storage_path];

      if (target.is_latest) {
        await client.query(
          `UPDATE documents
           SET is_latest = TRUE
           WHERE id = (
             SELECT id FROM documents
             WHERE user_id = $1 AND logical_key = $2
             ORDER BY version DESC
             LIMIT 1
           )`,
          [userId, target.logical_key],
        );
      }
    }

    await client.query("COMMIT");
    await Promise.all(deletedPaths.map(safeUnlink));

    res.json({ deleted: true, filesRemoved: deletedPaths.length });
  } catch (err) {
    await client.query("ROLLBACK");
    console.error("[documents/delete]", err);
    res.status(500).json({ error: "Failed to delete document" });
  } finally {
    client.release();
  }
});
