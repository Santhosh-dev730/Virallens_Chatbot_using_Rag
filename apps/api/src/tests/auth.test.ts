import assert from "node:assert/strict";
import test from "node:test";
import type { Request, Response } from "express";
import {
  requireAuth,
  type AuthenticatedRequest,
} from "../middleware/auth.js";
import {
  hashPassword,
  signToken,
  verifyPassword,
  verifyToken,
} from "../services/authService.js";

test("hashPassword and verifyPassword validate matching passwords and reject wrong ones", async () => {
  const hash = await hashPassword("correct-horse-battery");
  assert.ok(hash.includes(":"));
  assert.equal(await verifyPassword("correct-horse-battery", hash), true);
  assert.equal(await verifyPassword("wrong-password", hash), false);
});

test("signToken and verifyToken round-trip user identity", () => {
  const token = signToken({ sub: "user-123", email: "user@example.com" });
  const payload = verifyToken(token);
  assert.equal(payload.sub, "user-123");
  assert.equal(payload.email, "user@example.com");
});

test("requireAuth rejects missing authorization header with 401", () => {
  let statusCode = 0;
  let body: unknown = null;
  const req = { headers: {} } as Request;
  const res = {
    status(code: number) {
      statusCode = code;
      return this;
    },
    json(payload: unknown) {
      body = payload;
      return this;
    },
  } as unknown as Response;

  let nextCalled = false;
  requireAuth(req, res, () => {
    nextCalled = true;
  });

  assert.equal(nextCalled, false);
  assert.equal(statusCode, 401);
  assert.deepEqual(body, { error: "Missing or invalid authorization header" });
});

test("requireAuth attaches userId and userEmail for valid bearer token", () => {
  const token = signToken({ sub: "user-abc", email: "alice@example.com" });
  const req = {
    headers: { authorization: `Bearer ${token}` },
  } as Request;
  const res = {} as Response;

  let nextCalled = false;
  requireAuth(req, res, () => {
    nextCalled = true;
  });

  assert.equal(nextCalled, true);
  assert.equal((req as AuthenticatedRequest).userId, "user-abc");
  assert.equal((req as AuthenticatedRequest).userEmail, "alice@example.com");
});
