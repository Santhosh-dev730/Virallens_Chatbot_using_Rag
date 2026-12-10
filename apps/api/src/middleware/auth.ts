import type { NextFunction, Request, Response } from "express";
import { verifyToken } from "../services/authService.js";

declare global {
  namespace Express {
    interface Request {
      userId?: string;
      userEmail?: string;
    }
  }
}

export interface AuthenticatedRequest extends Request {
  userId: string;
  userEmail: string;
}

export function getAuthUser(req: Request): { userId: string; userEmail: string } {
  if (!req.userId || !req.userEmail) {
    throw new Error("Authenticated user context missing on request");
  }
  return { userId: req.userId, userEmail: req.userEmail };
}

export function requireAuth(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  const header = req.headers.authorization;
  if (!header || !header.startsWith("Bearer ")) {
    res.status(401).json({ error: "Missing or invalid authorization header" });
    return;
  }

  const token = header.slice("Bearer ".length).trim();
  if (!token) {
    res.status(401).json({ error: "Missing bearer token" });
    return;
  }

  try {
    const payload = verifyToken(token);
    req.userId = payload.sub;
    req.userEmail = payload.email;
    next();
  } catch {
    res.status(401).json({ error: "Invalid or expired token" });
  }
}
