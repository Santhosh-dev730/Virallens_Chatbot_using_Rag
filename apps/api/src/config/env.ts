import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { z } from "zod";

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootEnvPath = resolve(__dirname, "../../../../.env");
const apiEnvPath = resolve(__dirname, "../../.env");

if (existsSync(rootEnvPath)) {
  dotenv.config({ path: rootEnvPath });
}
if (existsSync(apiEnvPath)) {
  dotenv.config({ path: apiEnvPath, override: true });
}

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().optional(),
  API_PORT: z.coerce.number().int().positive().optional(),
  CORS_ORIGIN: z.string().default("http://localhost:3000"),
  DATABASE_URL: z
    .string()
    .default("postgresql://virallens:virallens_dev@localhost:5432/virallens"),
  JWT_SECRET: z
    .string()
    .min(16)
    .default("dev-only-jwt-secret-change-me-in-production"),
  JWT_EXPIRES_IN: z.string().default("7d"),
  UPLOAD_DIR: z.string().default("./uploads"),
  MAX_FILE_SIZE_MB: z.coerce.number().int().positive().default(25),
  OPENAI_API_KEY: z.string().optional().default(""),
  LLM_MODEL: z.string().default("gpt-4o-mini"),
  EMBEDDING_MODEL: z.string().default("text-embedding-3-small"),
});

const parsedEnv = envSchema.parse(process.env);
export const env = {
  ...parsedEnv,
  API_PORT: parsedEnv.PORT ?? parsedEnv.API_PORT ?? 4000,
};
