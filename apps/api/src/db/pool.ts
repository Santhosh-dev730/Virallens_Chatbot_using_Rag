import { Pool } from "pg";
import { env } from "../config/env.js";

const needsSsl =
  env.DATABASE_URL.includes("sslmode=require") ||
  env.DATABASE_URL.includes("neon.tech") ||
  env.DATABASE_URL.includes("supabase.co");

export const pool = new Pool({
  connectionString: env.DATABASE_URL,
  ssl: needsSsl ? { rejectUnauthorized: false } : undefined,
});

export async function checkDbHealth(): Promise<boolean> {
  try {
    await pool.query("SELECT 1");
    return true;
  } catch (err) {
    console.error("[db/health]", err);
    return false;
  }
}
