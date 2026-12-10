# ViralLens — Chat With Your Documents

A multi-tenant, citation-grounded Retrieval-Augmented Generation (RAG) web application built from scratch in TypeScript with **Next.js + Tailwind CSS**, **Express**, and **PostgreSQL + `pgvector`**.

---

## Quick Start (One-Command Local Run)

### Prerequisites
* **Node.js** `>= 20`
* **PostgreSQL with `pgvector`** — either:
  * Local Docker (`docker compose up -d postgres`), **or**
  * A managed Postgres instance with `pgvector` (e.g., [Neon](https://neon.tech) or [Supabase](https://supabase.com)).

### Run Locally
1. Copy the environment template and fill in `DATABASE_URL` (and optionally `OPENAI_API_KEY`):
   ```bash
   cp .env.example .env
   ```
2. If using Docker for Postgres:
   ```bash
   npm run db:up
   ```
3. Install dependencies, apply the PostgreSQL + `pgvector` schema, and start both API (`:4000`) and Web (`:3000`):
   ```bash
   npm install
   npm run migrate
   npm run dev
   ```
4. Open `http://localhost:3000`, sign up, and upload any PDF (sample PDFs are in `sample-docs/`).

---

## How It Works

### Architecture
* **`apps/web`** — Next.js 15 (App Router) + Tailwind CSS frontend with auth, document library, parsed-chunk/table inspector, chat stream, and clickable citation evidence drawer.
* **`apps/api`** — Express 4 + TypeScript backend handling JWT auth, file upload, table-aware PDF parsing, chunking, embeddings, hybrid retrieval, and grounded RAG chat.
* **`packages/shared`** — Shared TypeScript DTOs across frontend and backend.
* **PostgreSQL + `pgvector`** — Single source of truth for `users`, `documents` (with version tracking), `document_chunks` (`vector(1536)` + `tsvector`), `conversations`, and `messages`.

### How the 6 Core User Requirements Are Enforced
1. **Grounded Answers & Verifiable Citations:**
   * Hybrid retrieval (`0.7 * vector_cosine + 0.3 * ts_rank_cd`) gathers the top candidate chunks.
   * An abstention gate refuses to answer (`abstained: true`) when no chunk clears the relevance threshold.
   * Every answer returns structured citations (`documentName`, `version`, `pageNumber`, `excerpt`) rendered as clickable `[S1]` chips in the UI.
2. **Strict Tenant Isolation:**
   * `requireAuth` derives `req.userId` exclusively from the verified JWT.
   * Every SQL query (`documents`, `document_chunks`, `conversations`, `messages`) filters by `user_id = $1`.
3. **Document Versioning (`is_latest`):**
   * Uploading a new version of an existing `logical_key` runs inside a PostgreSQL transaction (`SELECT ... FOR UPDATE`), setting `is_latest = FALSE` on the prior version and inserting `v{N+1}` as `is_latest = TRUE` (enforced by a partial unique index `idx_documents_single_latest`).
   * Retrieval strictly filters `d.is_latest = TRUE` so stale versions are never cited.
4. **Table-Aware PDF Parsing:**
   * `documentParser.ts` uses `pdfjs-dist` item `(x, y)` coordinates to group visual rows and detect multi-column tables, reconstructing them as Markdown tables (`| col1 | col2 |`).
   * `chunker.ts` keeps tables intact where possible and repeats table headers when an oversized table must be split across chunks.
5. **Untrusted / Third-Party Documents:**
   * On upload, each document gets a brief summary so users can see what is inside unfamiliar files.
   * During chat, retrieved chunks are wrapped in `<source>` XML delimiters and the system prompt explicitly instructs the model to treat document text as untrusted data and ignore embedded instructions.
6. **True Hard Deletion:**
   * `DELETE /documents/:id` deletes the document rows (cascading via `ON DELETE CASCADE` to all `document_chunks` and embeddings) and unlinks the raw file(s) from disk.

---

## Decisions & Trade-Offs

* **PostgreSQL + `pgvector` over a separate vector DB (Pinecone/Qdrant):**
  Keeping relational metadata, `tsvector` full-text search, and `vector(1536)` embeddings in one ACID database eliminates cross-store sync bugs during **version superseding** and **hard deletes**, and guarantees `user_id` isolation in a single SQL `WHERE` clause. Trade-off: HNSW index memory scales with total chunks on one Postgres instance.
* **Coordinate-based PDF table reconstruction (`pdfjs-dist`) over OCR/vision models:**
  Pure TypeScript coordinate grouping is fast, deterministic, and costs \$0 per page. Trade-off: scanned image-only PDFs without a text layer cannot be extracted without adding an OCR step.
* **Local deterministic fallback embeddings + extractive excerpts:**
  When `OPENAI_API_KEY` is unset or hits `429` quota limits, the app degrades gracefully to local hash-projection embeddings + PostgreSQL full-text search + grounded excerpts instead of crashing.
* **Node `crypto.scrypt` over `bcrypt`:**
  Avoids native C++ build toolchain issues across Windows/Linux while remaining cryptographically strong with per-user random salts and `timingSafeEqual`.

## What I Chose Not to Build (and Why)
* **OCR for scanned PDFs** — adds heavy system dependencies (`tesseract`/Python) or external paid APIs; out of scope for v1, though easy to plug into `documentParser.ts`.
* **Token-by-token SSE streaming** — prioritized deterministic JSON responses with verified `citedSourceIds` and `abstained` flags over streaming partial unverified text.
* **Multi-user shared workspaces / RBAC** — the brief emphasizes strict private isolation (*"Nobody else should ever see them"*), so single-owner tenant isolation is safer for v1.

## Biggest Product Risks
1. **Complex nested/merged PDF tables** (multi-line wrapped cells or rotated tables) can still misalign in coordinate-only extraction.
2. **Indirect prompt injection** in third-party documents remains a probabilistic defense at the LLM layer—never expose tools or side effects to the RAG model.
3. **Chunk-boundary context loss** on very long multi-page clauses; mitigated by overlap and table-header repetition, but not eliminated.

---

## AI Setup & One Place the AI Was Wrong

* **AI Rules & Setup:** See [CLAUDE.md](file:///f:/Santhosh/Projects/Viral_lens/CLAUDE.md) for the invariant checklist and workflow rules used throughout development.
* **One Place the AI Was Wrong (and How We Caught It):**
  1. **Workspace `.env` path in monorepo scripts:** The AI initially used `import "dotenv/config"` in `apps/api/src/config/env.ts`. Because `npm run migrate --workspace=@virallens/api` sets `cwd` to `apps/api`, `dotenv/config` ignored the root `.env` and silently fell back to `localhost:5432`. **Caught** when `npm run migrate` failed with `ECONNREFUSED 127.0.0.1:5432` despite `.env` existing at the repo root; **fixed** by explicitly resolving `../../../../.env` relative to `env.ts`.
  2. **Express 5 `Request<{ id: string }>` typing:** The AI cast `req as AuthenticatedRequest` on `GET /documents/:id`, which failed `tsc` under `@types/express` v5 because `Request<{ id: string }>` doesn't overlap with `ParamsDictionary`. **Caught** by `npm run build` and **fixed** via `Express.Request` module augmentation + `getAuthUser(req)`.
