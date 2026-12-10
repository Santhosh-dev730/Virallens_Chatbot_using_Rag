import { env } from "../config/env.js";
import { pool } from "../db/pool.js";
import { embedTexts, toPgVector } from "./embeddingService.js";

export interface RetrievedChunk {
  chunkId: string;
  documentId: string;
  documentName: string;
  version: number;
  pageNumber: number | null;
  sectionTitle: string | null;
  content: string;
  vectorScore: number;
  keywordScore: number;
  combinedScore: number;
}

interface RetrievalRow {
  chunk_id: string;
  document_id: string;
  document_name: string;
  version: number;
  page_number: number | null;
  section_title: string | null;
  content: string;
  vector_score: number;
  keyword_score: number;
}

export async function retrieveRelevantChunks(
  userId: string,
  query: string,
  limit = 6,
): Promise<RetrievedChunk[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];

  const [queryVec] = await embedTexts([trimmed]);
  const pgVec = toPgVector(queryVec);

  // Build an OR-joined tsquery from significant words so natural-language
  // questions still match keyword chunks when phrasing differs slightly.
  const orTerms = trimmed
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 2)
    .slice(0, 12)
    .join(" | ");

  // Enforce strict tenant isolation (user_id) and active latest version (is_latest = TRUE).
  const sql = `
    WITH scored AS (
      SELECT
        c.id AS chunk_id,
        d.id AS document_id,
        d.filename AS document_name,
        d.version,
        c.page_number,
        c.section_title,
        c.content,
        GREATEST(0, 1 - (c.embedding <=> $2::vector))::float8 AS vector_score,
        GREATEST(
          COALESCE(
            ts_rank_cd(
              c.tsv,
              COALESCE(
                NULLIF(websearch_to_tsquery('english', $3), ''::tsquery),
                plainto_tsquery('english', $3)
              )
            ),
            0
          ),
          CASE
            WHEN $5 <> '' THEN COALESCE(ts_rank_cd(c.tsv, to_tsquery('english', $5)), 0) * 0.65
            ELSE 0
          END
        )::float8 AS keyword_score
      FROM document_chunks c
      INNER JOIN documents d ON d.id = c.document_id
      WHERE c.user_id = $1
        AND d.user_id = $1
        AND d.is_latest = TRUE
        AND d.status = 'ready'
    )
    SELECT
      chunk_id,
      document_id,
      document_name,
      version,
      page_number,
      section_title,
      content,
      vector_score,
      keyword_score
    FROM scored
    ORDER BY (vector_score * 0.7 + LEAST(keyword_score, 1.0) * 0.3) DESC
    LIMIT $4
  `;

  const res = await pool.query<RetrievalRow>(sql, [
    userId,
    pgVec,
    trimmed,
    limit,
    orTerms,
  ]);

  const hasOpenAi = Boolean(env.OPENAI_API_KEY);

  return res.rows
    .map((r) => {
      const normalizedKw = Math.min(r.keyword_score, 1);
      const combinedScore = hasOpenAi
        ? r.vector_score * 0.7 + normalizedKw * 0.3
        : r.vector_score * 0.45 + normalizedKw * 0.55;
      return {
        chunkId: r.chunk_id,
        documentId: r.document_id,
        documentName: r.document_name,
        version: r.version,
        pageNumber: r.page_number,
        sectionTitle: r.section_title,
        content: r.content,
        vectorScore: Number(r.vector_score.toFixed(4)),
        keywordScore: Number(r.keyword_score.toFixed(4)),
        combinedScore: Number(combinedScore.toFixed(4)),
      };
    })
    .sort((a, b) => b.combinedScore - a.combinedScore);
}
