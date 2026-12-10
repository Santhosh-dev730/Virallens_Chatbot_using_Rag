import type {
  AuthResponse,
  ChatMessageDTO,
  ChatResponseDTO,
  ConversationDTO,
  DocumentChunkDTO,
  DocumentDTO,
  HealthResponse,
  UserDTO,
} from "@virallens/shared";

const API_URL = (
  process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000"
)
  .trim()
  .replace(/\/+$/, "");
const TOKEN_KEY = "virallens_token";

export function getStoredToken(): string | null {
  if (typeof window === "undefined") return null;
  return window.localStorage.getItem(TOKEN_KEY);
}

export function setStoredToken(token: string): void {
  window.localStorage.setItem(TOKEN_KEY, token);
}

export function clearStoredToken(): void {
  window.localStorage.removeItem(TOKEN_KEY);
}

async function apiFetch<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const token = getStoredToken();
  const headers = new Headers(options.headers);
  if (!headers.has("Content-Type") && !(options.body instanceof FormData)) {
    headers.set("Content-Type", "application/json");
  }
  if (token) {
    headers.set("Authorization", `Bearer ${token}`);
  }

  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, {
      ...options,
      headers,
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Network error";
    throw new Error(`${msg} (API: ${API_URL})`);
  }

  const data = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) {
    throw new Error(data.error ?? `Request failed with status ${res.status}`);
  }
  return data as T;
}

export function fetchHealth() {
  return apiFetch<HealthResponse & { database?: string }>("/health");
}

export function signup(input: { name: string; email: string; password: string }) {
  return apiFetch<AuthResponse>("/auth/signup", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function login(input: { email: string; password: string }) {
  return apiFetch<AuthResponse>("/auth/login", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function fetchMe() {
  return apiFetch<{ user: UserDTO }>("/auth/me");
}

export function fetchDocuments() {
  return apiFetch<{ documents: DocumentDTO[] }>("/documents");
}

export function uploadDocument(file: File, logicalKey?: string) {
  const formData = new FormData();
  formData.append("file", file);
  if (logicalKey) {
    formData.append("logicalKey", logicalKey);
  }
  return apiFetch<{ document: DocumentDTO }>("/documents", {
    method: "POST",
    body: formData,
  });
}

export function fetchDocumentChunks(documentId: string) {
  return apiFetch<{ chunks: DocumentChunkDTO[] }>(
    `/documents/${documentId}/chunks`,
  );
}

export function deleteDocument(documentId: string) {
  return apiFetch<{ deleted: boolean; filesRemoved: number }>(
    `/documents/${documentId}`,
    { method: "DELETE" },
  );
}

export function fetchConversations() {
  return apiFetch<{ conversations: ConversationDTO[] }>("/chat/conversations");
}

export function fetchConversationMessages(conversationId: string) {
  return apiFetch<{ messages: ChatMessageDTO[] }>(
    `/chat/conversations/${conversationId}/messages`,
  );
}

export function sendChatMessage(input: {
  conversationId?: string;
  message: string;
}) {
  return apiFetch<ChatResponseDTO>("/chat", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function deleteConversation(conversationId: string) {
  return apiFetch<{ deleted: boolean }>(
    `/chat/conversations/${conversationId}`,
    { method: "DELETE" },
  );
}
