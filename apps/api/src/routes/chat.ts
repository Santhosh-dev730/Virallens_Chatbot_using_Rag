import { Router } from "express";
import { z } from "zod";
import type {
  ChatMessageDTO,
  ChatResponseDTO,
  CitationDTO,
  ConversationDTO,
} from "@virallens/shared";
import { pool } from "../db/pool.js";
import { getAuthUser, requireAuth } from "../middleware/auth.js";
import { generateGroundedAnswer } from "../services/ragService.js";
import { retrieveRelevantChunks } from "../services/retrievalService.js";

export const chatRouter = Router();

chatRouter.use(requireAuth);

const chatInputSchema = z.object({
  conversationId: z.string().uuid().optional(),
  message: z.string().trim().min(1, "Question cannot be empty").max(4000),
});

interface ConversationRow {
  id: string;
  title: string;
  created_at: Date;
}

interface MessageRow {
  id: string;
  role: "user" | "assistant";
  content: string;
  citations: CitationDTO[];
  abstained: boolean;
  created_at: Date;
}

function toConversationDTO(row: ConversationRow): ConversationDTO {
  return {
    id: row.id,
    title: row.title,
    createdAt: row.created_at.toISOString(),
  };
}

function toMessageDTO(row: MessageRow): ChatMessageDTO {
  return {
    id: row.id,
    role: row.role,
    content: row.content,
    citations: Array.isArray(row.citations) ? row.citations : [],
    abstained: row.abstained,
    createdAt: row.created_at.toISOString(),
  };
}

chatRouter.get("/conversations", async (req, res) => {
  const { userId } = getAuthUser(req);
  try {
    const result = await pool.query<ConversationRow>(
      `SELECT id, title, created_at
       FROM conversations
       WHERE user_id = $1
       ORDER BY created_at DESC`,
      [userId],
    );
    res.json({ conversations: result.rows.map(toConversationDTO) });
  } catch (err) {
    console.error("[chat/conversations]", err);
    res.status(500).json({ error: "Failed to list conversations" });
  }
});

chatRouter.get("/conversations/:id/messages", async (req, res) => {
  const { userId } = getAuthUser(req);
  const conversationId = req.params.id;
  try {
    const convRes = await pool.query<{ id: string }>(
      `SELECT id FROM conversations WHERE id = $1 AND user_id = $2`,
      [conversationId, userId],
    );
    if (!convRes.rows[0]) {
      res.status(404).json({ error: "Conversation not found" });
      return;
    }

    const msgRes = await pool.query<MessageRow>(
      `SELECT id, role, content, citations, abstained, created_at
       FROM messages
       WHERE conversation_id = $1 AND user_id = $2
       ORDER BY created_at ASC`,
      [conversationId, userId],
    );
    res.json({ messages: msgRes.rows.map(toMessageDTO) });
  } catch (err) {
    console.error("[chat/messages]", err);
    res.status(500).json({ error: "Failed to load messages" });
  }
});

chatRouter.delete("/conversations/:id", async (req, res) => {
  const { userId } = getAuthUser(req);
  const conversationId = req.params.id;
  try {
    const delRes = await pool.query(
      `DELETE FROM conversations WHERE id = $1 AND user_id = $2`,
      [conversationId, userId],
    );
    if (delRes.rowCount === 0) {
      res.status(404).json({ error: "Conversation not found" });
      return;
    }
    res.json({ deleted: true });
  } catch (err) {
    console.error("[chat/delete]", err);
    res.status(500).json({ error: "Failed to delete conversation" });
  }
});

chatRouter.post("/", async (req, res) => {
  const { userId } = getAuthUser(req);
  const parsed = chatInputSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: parsed.error.issues[0]?.message ?? "Invalid chat request",
    });
    return;
  }

  const { message } = parsed.data;
  let conversationId = parsed.data.conversationId;

  try {
    if (conversationId) {
      const check = await pool.query<{ id: string }>(
        `SELECT id FROM conversations WHERE id = $1 AND user_id = $2`,
        [conversationId, userId],
      );
      if (!check.rows[0]) {
        res.status(404).json({ error: "Conversation not found" });
        return;
      }
    } else {
      const title =
        message.length > 52 ? `${message.slice(0, 52).trim()}…` : message;
      const created = await pool.query<{ id: string }>(
        `INSERT INTO conversations (user_id, title)
         VALUES ($1, $2)
         RETURNING id`,
        [userId, title],
      );
      conversationId = created.rows[0].id;
    }

    const userMsgRes = await pool.query<MessageRow>(
      `INSERT INTO messages (conversation_id, user_id, role, content, citations, abstained)
       VALUES ($1, $2, 'user', $3, '[]'::jsonb, FALSE)
       RETURNING id, role, content, citations, abstained, created_at`,
      [conversationId, userId, message],
    );

    const retrieved = await retrieveRelevantChunks(userId, message, 6);
    const rag = await generateGroundedAnswer(message, retrieved);

    const assistantMsgRes = await pool.query<MessageRow>(
      `INSERT INTO messages (conversation_id, user_id, role, content, citations, abstained)
       VALUES ($1, $2, 'assistant', $3, $4::jsonb, $5)
       RETURNING id, role, content, citations, abstained, created_at`,
      [
        conversationId,
        userId,
        rag.answer,
        JSON.stringify(rag.citations),
        rag.abstained,
      ],
    );

    const payload: ChatResponseDTO = {
      conversationId,
      userMessage: toMessageDTO(userMsgRes.rows[0]),
      assistantMessage: toMessageDTO(assistantMsgRes.rows[0]),
    };
    res.json(payload);
  } catch (err) {
    console.error("[chat/post]", err);
    res.status(500).json({ error: "Failed to process chat message" });
  }
});
