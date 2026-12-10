import { Router } from "express";
import { z } from "zod";
import type { AuthResponse, UserDTO } from "@virallens/shared";
import { pool } from "../db/pool.js";
import { getAuthUser, requireAuth } from "../middleware/auth.js";
import {
  hashPassword,
  signToken,
  verifyPassword,
} from "../services/authService.js";

export const authRouter = Router();

const signupSchema = z.object({
  name: z.string().trim().min(2, "Name must be at least 2 characters").max(80),
  email: z.string().trim().email("Valid email is required").toLowerCase(),
  password: z
    .string()
    .min(8, "Password must be at least 8 characters")
    .max(128),
});

const loginSchema = z.object({
  email: z.string().trim().email("Valid email is required").toLowerCase(),
  password: z.string().min(1, "Password is required"),
});

interface UserRow {
  id: string;
  email: string;
  name: string;
  password_hash: string;
  created_at: Date;
}

function toUserDTO(row: Pick<UserRow, "id" | "email" | "name" | "created_at">): UserDTO {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    createdAt: row.created_at.toISOString(),
  };
}

authRouter.post("/signup", async (req, res) => {
  const parsed = signupSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: parsed.error.issues[0]?.message ?? "Invalid signup input",
      details: parsed.error.flatten(),
    });
    return;
  }

  const { name, email, password } = parsed.data;
  const passwordHash = await hashPassword(password);

  try {
    const result = await pool.query<UserRow>(
      `INSERT INTO users (name, email, password_hash)
       VALUES ($1, $2, $3)
       RETURNING id, email, name, password_hash, created_at`,
      [name, email, passwordHash],
    );
    const userRow = result.rows[0];
    const token = signToken({ sub: userRow.id, email: userRow.email });
    const response: AuthResponse = { token, user: toUserDTO(userRow) };
    res.status(201).json(response);
  } catch (err: unknown) {
    const pgCode = (err as { code?: string })?.code;
    if (pgCode === "23505") {
      res.status(409).json({ error: "An account with this email already exists" });
      return;
    }
    console.error("[auth/signup]", err);
    res.status(500).json({ error: "Failed to create account" });
  }
});

authRouter.post("/login", async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: parsed.error.issues[0]?.message ?? "Invalid login input",
    });
    return;
  }

  const { email, password } = parsed.data;

  try {
    const result = await pool.query<UserRow>(
      `SELECT id, email, name, password_hash, created_at
       FROM users
       WHERE email = $1`,
      [email],
    );
    const userRow = result.rows[0];
    if (!userRow || !(await verifyPassword(password, userRow.password_hash))) {
      res.status(401).json({ error: "Invalid email or password" });
      return;
    }

    const token = signToken({ sub: userRow.id, email: userRow.email });
    const response: AuthResponse = { token, user: toUserDTO(userRow) };
    res.json(response);
  } catch (err) {
    console.error("[auth/login]", err);
    res.status(500).json({ error: "Failed to sign in" });
  }
});

authRouter.get("/me", requireAuth, async (req, res) => {
  const { userId } = getAuthUser(req);
  try {
    const result = await pool.query<UserRow>(
      `SELECT id, email, name, created_at
       FROM users
       WHERE id = $1`,
      [userId],
    );
    const userRow = result.rows[0];
    if (!userRow) {
      res.status(404).json({ error: "User not found" });
      return;
    }
    res.json({ user: toUserDTO(userRow) });
  } catch (err) {
    console.error("[auth/me]", err);
    res.status(500).json({ error: "Failed to fetch user profile" });
  }
});
