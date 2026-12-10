"use client";

import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from "react";
import type {
  ChatMessageDTO,
  CitationDTO,
  ConversationDTO,
  DocumentChunkDTO,
  DocumentDTO,
  UserDTO,
} from "@virallens/shared";
import { AuthForm } from "@/components/AuthForm";
import {
  clearStoredToken,
  deleteConversation,
  deleteDocument,
  fetchConversationMessages,
  fetchConversations,
  fetchDocumentChunks,
  fetchDocuments,
  fetchHealth,
  fetchMe,
  getStoredToken,
  sendChatMessage,
  uploadDocument,
} from "@/lib/api";

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export default function HomePage() {
  const [user, setUser] = useState<UserDTO | null>(null);
  const [documents, setDocuments] = useState<DocumentDTO[]>([]);
  const [conversations, setConversations] = useState<ConversationDTO[]>([]);
  const [activeConvId, setActiveConvId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessageDTO[]>([]);
  const [activeCitation, setActiveCitation] = useState<CitationDTO | null>(
    null,
  );
  const [question, setQuestion] = useState("");
  const [sending, setSending] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);

  const [dbStatus, setDbStatus] = useState<string>("checking");
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [docError, setDocError] = useState<string | null>(null);

  const [viewMode, setViewMode] = useState<"chat" | "inspector">("chat");
  const [selectedDoc, setSelectedDoc] = useState<DocumentDTO | null>(null);
  const [chunks, setChunks] = useState<DocumentChunkDTO[]>([]);
  const [loadingChunks, setLoadingChunks] = useState(false);

  const newFileInputRef = useRef<HTMLInputElement | null>(null);
  const versionInputRef = useRef<HTMLInputElement | null>(null);
  const [versionTargetKey, setVersionTargetKey] = useState<string | null>(null);

  async function loadWorkspaceData() {
    const [docsRes, convsRes] = await Promise.all([
      fetchDocuments(),
      fetchConversations(),
    ]);
    setDocuments(docsRes.documents);
    setConversations(convsRes.conversations);
  }

  useEffect(() => {
    let active = true;

    fetchHealth()
      .then((h) => {
        if (active) setDbStatus(h.database ?? "connected");
      })
      .catch(() => {
        if (active) setDbStatus("api-offline");
      });

    const token = getStoredToken();
    if (!token) {
      setLoading(false);
      return;
    }

    fetchMe()
      .then(async ({ user: me }) => {
        if (!active) return;
        setUser(me);
        const [docsRes, convsRes] = await Promise.all([
          fetchDocuments(),
          fetchConversations(),
        ]);
        if (active) {
          setDocuments(docsRes.documents);
          setConversations(convsRes.conversations);
        }
      })
      .catch(() => {
        clearStoredToken();
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  function handleSignOut() {
    clearStoredToken();
    setUser(null);
    setDocuments([]);
    setConversations([]);
    setActiveConvId(null);
    setMessages([]);
    setActiveCitation(null);
    setSelectedDoc(null);
    setChunks([]);
  }

  async function handleFileChange(
    e: ChangeEvent<HTMLInputElement>,
    logicalKey?: string,
  ) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    setDocError(null);
    setUploading(true);
    try {
      await uploadDocument(file, logicalKey);
      const docsRes = await fetchDocuments();
      setDocuments(docsRes.documents);
    } catch (err: unknown) {
      setDocError(err instanceof Error ? err.message : "Upload failed");
    } finally {
      setUploading(false);
      setVersionTargetKey(null);
    }
  }

  async function handleInspect(doc: DocumentDTO) {
    setSelectedDoc(doc);
    setViewMode("inspector");
    setLoadingChunks(true);
    try {
      const res = await fetchDocumentChunks(doc.id);
      setChunks(res.chunks);
    } catch {
      setChunks([]);
    } finally {
      setLoadingChunks(false);
    }
  }

  async function handleDeleteDoc(doc: DocumentDTO) {
    const confirmed = window.confirm(
      `Permanently delete "${doc.filename}" and all its versions, chunks, and embeddings?`,
    );
    if (!confirmed) return;

    setDocError(null);
    try {
      await deleteDocument(doc.id);
      if (selectedDoc?.logicalKey === doc.logicalKey) {
        setSelectedDoc(null);
        setChunks([]);
        setViewMode("chat");
      }
      const docsRes = await fetchDocuments();
      setDocuments(docsRes.documents);
    } catch (err: unknown) {
      setDocError(err instanceof Error ? err.message : "Delete failed");
    }
  }

  async function handleSelectConversation(convId: string) {
    setActiveConvId(convId);
    setActiveCitation(null);
    setViewMode("chat");
    setChatError(null);
    try {
      const res = await fetchConversationMessages(convId);
      setMessages(res.messages);
    } catch (err: unknown) {
      setChatError(
        err instanceof Error ? err.message : "Failed to load conversation",
      );
    }
  }

  async function handleDeleteConversation(convId: string) {
    try {
      await deleteConversation(convId);
      if (activeConvId === convId) {
        setActiveConvId(null);
        setMessages([]);
        setActiveCitation(null);
      }
      const convsRes = await fetchConversations();
      setConversations(convsRes.conversations);
    } catch {
      // ignore
    }
  }

  async function handleSendChat(e: FormEvent) {
    e.preventDefault();
    const trimmed = question.trim();
    if (!trimmed || sending) return;

    setChatError(null);
    setSending(true);
    setQuestion("");

    try {
      const res = await sendChatMessage({
        conversationId: activeConvId ?? undefined,
        message: trimmed,
      });

      if (!activeConvId) {
        setActiveConvId(res.conversationId);
        const convsRes = await fetchConversations();
        setConversations(convsRes.conversations);
      }

      setMessages((prev) => [...prev, res.userMessage, res.assistantMessage]);
      if (res.assistantMessage.citations.length > 0) {
        setActiveCitation(res.assistantMessage.citations[0]);
      } else {
        setActiveCitation(null);
      }
    } catch (err: unknown) {
      setQuestion(trimmed);
      setChatError(
        err instanceof Error ? err.message : "Failed to send message",
      );
    } finally {
      setSending(false);
    }
  }

  if (loading) {
    return (
      <main className="flex min-h-screen items-center justify-center text-sm text-slate-500">
        Loading ViralLens…
      </main>
    );
  }

  if (!user) {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center gap-6 px-4 py-12">
        <AuthForm
          onSuccess={async (auth) => {
            setUser(auth.user);
            try {
              await loadWorkspaceData();
            } catch {
              setDocuments([]);
            }
          }}
        />
        <div className="text-xs text-slate-500">
          Database status:{" "}
          <span className="font-medium text-slate-700">{dbStatus}</span>
        </div>
      </main>
    );
  }

  return (
    <div className="flex h-screen flex-col">
      <header className="flex shrink-0 items-center justify-between border-b border-slate-200 bg-white px-6 py-3">
        <div className="flex items-center gap-3">
          <span className="text-lg font-bold text-slate-900">ViralLens</span>
          <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700">
            Grounded RAG
          </span>
        </div>
        <div className="flex items-center gap-4 text-sm">
          <span className="text-slate-600">
            <strong className="text-slate-900">{user.name}</strong> ({user.email})
          </span>
          <button
            type="button"
            onClick={handleSignOut}
            className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
          >
            Sign Out
          </button>
        </div>
      </header>

      <main className="mx-auto flex min-h-0 w-full max-w-7xl flex-1 gap-5 p-5">
        {/* Left Sidebar: Documents & Chats */}
        <aside className="flex w-88 shrink-0 flex-col gap-4 overflow-hidden">
          <div className="flex min-h-0 flex-1 flex-col rounded-xl border border-slate-200 bg-white p-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900">
                Documents ({documents.length})
              </h2>
              <button
                type="button"
                disabled={uploading}
                onClick={() => newFileInputRef.current?.click()}
                className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
              >
                {uploading ? "Indexing…" : "+ Upload"}
              </button>
            </div>

            <input
              ref={newFileInputRef}
              type="file"
              accept=".pdf,.txt,.md,.csv"
              className="hidden"
              onChange={(e) => handleFileChange(e)}
            />
            <input
              ref={versionInputRef}
              type="file"
              accept=".pdf,.txt,.md,.csv"
              className="hidden"
              onChange={(e) =>
                handleFileChange(e, versionTargetKey ?? undefined)
              }
            />

            {docError && (
              <div className="mt-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                {docError}
              </div>
            )}

            {documents.length === 0 ? (
              <div className="mt-4 rounded-lg border border-dashed border-slate-300 p-5 text-center text-xs text-slate-500">
                Upload a PDF, Markdown, TXT, or CSV file to begin.
              </div>
            ) : (
              <ul className="mt-3 flex-1 space-y-2.5 overflow-y-auto pr-1">
                {documents.map((doc) => (
                  <li
                    key={doc.id}
                    className="rounded-lg border border-slate-200 p-2.5 text-xs"
                  >
                    <div className="truncate font-semibold text-slate-900">
                      {doc.filename}
                    </div>
                    <div className="mt-0.5 flex items-center gap-2 text-[11px] text-slate-500">
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 font-medium text-slate-700">
                        v{doc.version}
                      </span>
                      {doc.pageCount && <span>{doc.pageCount} pg</span>}
                      <span>{formatBytes(doc.sizeBytes)}</span>
                    </div>
                    {doc.summary && (
                      <p className="mt-1.5 line-clamp-2 text-[11px] text-slate-600">
                        {doc.summary}
                      </p>
                    )}
                    <div className="mt-2 flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleInspect(doc)}
                        className="rounded border border-slate-300 px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                      >
                        Inspect
                      </button>
                      <button
                        type="button"
                        disabled={uploading}
                        onClick={() => {
                          setVersionTargetKey(doc.logicalKey);
                          versionInputRef.current?.click();
                        }}
                        className="rounded border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[11px] font-medium text-indigo-700 hover:bg-indigo-100 disabled:opacity-60"
                      >
                        New Version
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteDoc(doc)}
                        className="ml-auto rounded border border-red-200 px-2 py-0.5 text-[11px] font-medium text-red-600 hover:bg-red-50"
                      >
                        Delete
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* Conversations */}
          <div className="flex h-48 shrink-0 flex-col rounded-xl border border-slate-200 bg-white p-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900">Chats</h2>
              <button
                type="button"
                onClick={() => {
                  setActiveConvId(null);
                  setMessages([]);
                  setActiveCitation(null);
                  setViewMode("chat");
                }}
                className="rounded border border-slate-300 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
              >
                + New Chat
              </button>
            </div>
            <ul className="mt-2 flex-1 space-y-1 overflow-y-auto text-xs">
              {conversations.map((conv) => (
                <li
                  key={conv.id}
                  className={`flex items-center justify-between rounded-md px-2 py-1.5 ${
                    activeConvId === conv.id && viewMode === "chat"
                      ? "bg-indigo-50 font-medium text-indigo-800"
                      : "text-slate-700 hover:bg-slate-100"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => handleSelectConversation(conv.id)}
                    className="min-w-0 flex-1 truncate text-left"
                  >
                    {conv.title}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteConversation(conv.id)}
                    className="ml-2 text-[10px] text-slate-400 hover:text-red-600"
                    title="Delete chat"
                  >
                    ✕
                  </button>
                </li>
              ))}
              {conversations.length === 0 && (
                <li className="py-2 text-[11px] text-slate-400">
                  No conversations yet.
                </li>
              )}
            </ul>
          </div>
        </aside>

        {/* Main Panel: Chat or Document Inspector */}
        <section className="flex min-h-0 flex-1 flex-col rounded-xl border border-slate-200 bg-white">
          <div className="flex shrink-0 items-center justify-between border-b border-slate-200 px-5 py-3">
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setViewMode("chat")}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                  viewMode === "chat"
                    ? "bg-indigo-600 text-white"
                    : "text-slate-600 hover:bg-slate-100"
                }`}
              >
                Chat With Documents
              </button>
              {selectedDoc && (
                <button
                  type="button"
                  onClick={() => setViewMode("inspector")}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                    viewMode === "inspector"
                      ? "bg-indigo-600 text-white"
                      : "text-slate-600 hover:bg-slate-100"
                  }`}
                >
                  Inspector: {selectedDoc.filename}
                </button>
              )}
            </div>
          </div>

          {viewMode === "inspector" && selectedDoc ? (
            <div className="flex-1 space-y-3 overflow-y-auto p-5">
              <div className="border-b border-slate-200 pb-3">
                <div className="flex items-center gap-2">
                  <h2 className="text-base font-semibold text-slate-900">
                    {selectedDoc.filename}
                  </h2>
                  <span className="rounded bg-indigo-50 px-2 py-0.5 text-xs font-medium text-indigo-700">
                    v{selectedDoc.version} (Latest)
                  </span>
                </div>
                {selectedDoc.summary && (
                  <p className="mt-1 text-xs text-slate-600">
                    {selectedDoc.summary}
                  </p>
                )}
              </div>

              {loadingChunks ? (
                <p className="text-sm text-slate-500">Loading parsed chunks…</p>
              ) : (
                chunks.map((chunk) => (
                  <div
                    key={chunk.id}
                    className="rounded-lg border border-slate-200 bg-slate-50 p-3"
                  >
                    <div className="mb-1.5 flex items-center gap-2 text-[11px] font-medium text-slate-500">
                      <span>Chunk #{chunk.chunkIndex + 1}</span>
                      {chunk.pageNumber && <span>· Page {chunk.pageNumber}</span>}
                      {chunk.sectionTitle && <span>· {chunk.sectionTitle}</span>}
                    </div>
                    <pre className="whitespace-pre-wrap font-sans text-xs text-slate-800">
                      {chunk.content}
                    </pre>
                  </div>
                ))
              )}
            </div>
          ) : (
            <div className="flex min-h-0 flex-1 flex-col">
              {/* Message Feed */}
              <div className="flex-1 space-y-4 overflow-y-auto p-5">
                {messages.length === 0 ? (
                  <div className="flex h-full flex-col items-center justify-center text-center">
                    <h2 className="text-base font-semibold text-slate-900">
                      Ask a question across your latest documents
                    </h2>
                    <p className="mt-1 max-w-md text-xs text-slate-500">
                      Answers are strictly grounded in your uploaded files with
                      page-level citations. If the evidence is missing, ViralLens
                      will abstain instead of guessing.
                    </p>
                  </div>
                ) : (
                  messages.map((msg) => (
                    <div
                      key={msg.id}
                      className={`flex flex-col ${
                        msg.role === "user" ? "items-end" : "items-start"
                      }`}
                    >
                      <div
                        className={`max-w-2xl rounded-2xl px-4 py-3 text-sm ${
                          msg.role === "user"
                            ? "bg-indigo-600 text-white"
                            : "border border-slate-200 bg-slate-50 text-slate-800"
                        }`}
                      >
                        {msg.role === "assistant" && msg.abstained && (
                          <div className="mb-2 inline-flex items-center rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-medium text-amber-800">
                            Abstained — No reliable evidence in documents
                          </div>
                        )}
                        <div className="whitespace-pre-wrap leading-relaxed">
                          {msg.content}
                        </div>

                        {msg.citations && msg.citations.length > 0 && (
                          <div className="mt-3 flex flex-wrap gap-1.5 border-t border-slate-200 pt-2">
                            {msg.citations.map((cit, idx) => (
                              <button
                                key={`${cit.chunkId}-${idx}`}
                                type="button"
                                onClick={() => setActiveCitation(cit)}
                                className={`rounded-md border px-2 py-0.5 text-[11px] font-medium transition ${
                                  activeCitation?.chunkId === cit.chunkId
                                    ? "border-indigo-500 bg-indigo-100 text-indigo-800"
                                    : "border-slate-300 bg-white text-slate-700 hover:border-indigo-400"
                                }`}
                              >
                                [S{idx + 1}] {cit.documentName} · v{cit.version}
                                {cit.pageNumber ? ` · p.${cit.pageNumber}` : ""}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </div>

              {/* Citation Source Inspector Drawer */}
              {activeCitation && (
                <div className="shrink-0 border-t border-indigo-200 bg-indigo-50/50 px-5 py-3">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-indigo-900">
                      Source Evidence: {activeCitation.documentName} (v
                      {activeCitation.version}
                      {activeCitation.pageNumber
                        ? `, Page ${activeCitation.pageNumber}`
                        : ""}
                      )
                    </span>
                    <button
                      type="button"
                      onClick={() => setActiveCitation(null)}
                      className="text-xs text-slate-500 hover:text-slate-800"
                    >
                      Close
                    </button>
                  </div>
                  <pre className="mt-1.5 max-h-28 overflow-y-auto whitespace-pre-wrap rounded-md border border-indigo-200 bg-white p-2.5 font-sans text-xs text-slate-700">
                    {activeCitation.excerpt}
                  </pre>
                </div>
              )}

              {/* Chat Input */}
              <form
                onSubmit={handleSendChat}
                className="shrink-0 border-t border-slate-200 p-4"
              >
                {chatError && (
                  <div className="mb-2 rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-xs text-red-700">
                    {chatError}
                  </div>
                )}
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={question}
                    onChange={(e) => setQuestion(e.target.value)}
                    placeholder={
                      documents.length === 0
                        ? "Upload a document first to ask questions…"
                        : "Ask a question about your documents…"
                    }
                    disabled={sending || documents.length === 0}
                    className="flex-1 rounded-lg border border-slate-300 px-3.5 py-2 text-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-200 disabled:bg-slate-100"
                  />
                  <button
                    type="submit"
                    disabled={sending || !question.trim() || documents.length === 0}
                    className="rounded-lg bg-indigo-600 px-5 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
                  >
                    {sending ? "Thinking…" : "Ask"}
                  </button>
                </div>
              </form>
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
