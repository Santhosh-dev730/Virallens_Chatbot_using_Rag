export interface UserDTO {
  id: string;
  email: string;
  name: string;
  createdAt: string;
}

export interface AuthResponse {
  token: string;
  user: UserDTO;
}

export interface ApiErrorResponse {
  error: string;
  details?: unknown;
}

export type DocumentStatus = "processing" | "ready" | "failed";

export interface DocumentDTO {
  id: string;
  userId: string;
  logicalKey: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  version: number;
  isLatest: boolean;
  status: DocumentStatus;
  summary: string | null;
  pageCount: number | null;
  createdAt: string;
}

export interface CitationDTO {
  chunkId: string;
  documentId: string;
  documentName: string;
  version: number;
  pageNumber: number | null;
  excerpt: string;
  score: number;
}

export interface ChatMessageDTO {
  id: string;
  role: "user" | "assistant";
  content: string;
  citations: CitationDTO[];
  abstained?: boolean;
  createdAt: string;
}

export interface ConversationDTO {
  id: string;
  title: string;
  createdAt: string;
}

export interface ChatResponseDTO {
  conversationId: string;
  userMessage: ChatMessageDTO;
  assistantMessage: ChatMessageDTO;
}

export interface DocumentChunkDTO {
  id: string;
  documentId: string;
  chunkIndex: number;
  pageNumber: number | null;
  sectionTitle: string | null;
  content: string;
}

export interface HealthResponse {
  status: "ok";
  service: string;
  timestamp: string;
}
