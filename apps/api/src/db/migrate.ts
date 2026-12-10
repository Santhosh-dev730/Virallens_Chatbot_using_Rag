import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { pool } from "./pool.js";

const __dirname = dirname(fileURLToPath(import.meta.url));

export async function runMigrations(): Promise<void> {
  const schemaPath = join(__dirname, "schema.sql");
  const sql = await readFile(schemaPath, "utf8");
  await pool.query(sql);
}

const isDirectRun =
  process.argv[1] &&
  fileURLToPath(import.meta.url).toLowerCase() === process.argv[1].toLowerCase();

if (isDirectRun) {
  runMigrations()
    .then(() => {
      console.log("[migrate] PostgreSQL + pgvector schema applied successfully.");
      return pool.end();
    })
    .catch((err) => {
      console.error("[migrate] Failed to apply schema:", err);
      process.exit(1);
    });
}
