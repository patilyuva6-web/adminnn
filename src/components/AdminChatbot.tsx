import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  Check,
  CheckCircle2,
  Copy,
  Loader2,
  RotateCcw,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import {
  executeAssistantCalls,
  executeConfirmedDeletion,
  serializeSnapshotForAssistant,
  type AssistantFunctionCall,
  type ExecutedActionReceipt,
  type PendingDeletionRequest,
} from '../services/chatbotExecutor';
import type {
  AdminModule,
  DivisionStateRecord,
  StudentRecord,
  TeacherRecord,
  TimetableSlotRecord,
} from '../types/focusguard';

interface AdminChatbotProps {
  open: boolean;
  onClose: () => void;
  students: StudentRecord[];
  teachers: TeacherRecord[];
  timetableSlots: TimetableSlotRecord[];
  divisions: DivisionStateRecord[];
  activeModule: AdminModule;
  onNavigate: (module: AdminModule) => void;
  onNotify: (type: 'success' | 'error', message: string) => void;
}

interface GeminiContent {
  role: string;
  parts: unknown[];
}

interface ChatUiMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  receipts?: ExecutedActionReceipt[];
  pendingDeletions?: PendingDeletionRequest[];
  error?: string;
}

const STARTER_PROMPTS = [
  {
    label: 'Create student',
    prompt: 'Add student: USN 1BM24CS001, Name Aarav Sharma, Division A, Device Lab-1 Node-04',
  },
  {
    label: 'Create teacher',
    prompt: 'Create teacher Dr. Meera Deshmukh with Teacher ID FAC-CS-01 in Computer Science department',
  },
  {
    label: 'Schedule class',
    prompt: 'Schedule FAC-CS-01 on MON P1 in Division A for Operating Systems in Room CS-301',
  },
  {
    label: 'Edit existing data',
    prompt: 'Move student 1BM24CS001 to Division B and mark them Logged In',
  },
];

export function AdminChatbot({
  open,
  onClose,
  students,
  teachers,
  timetableSlots,
  divisions,
  activeModule,
  onNavigate,
  onNotify,
}: AdminChatbotProps) {
  const [messages, setMessages] = useState<ChatUiMessage[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [busyDeletionId, setBusyDeletionId] = useState<string | null>(null);

  const geminiHistoryRef = useRef<GeminiContent[]>([]);
  const scrollAnchorRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    if (open) {
      setTimeout(() => {
        inputRef.current?.focus();
      }, 60);
    }
  }, [open]);

  useEffect(() => {
    scrollAnchorRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, sending]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose]);

  const handleCopySecret = async (secret: string, key: string) => {
    try {
      await navigator.clipboard.writeText(secret);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1500);
    } catch {
      onNotify('error', 'Clipboard copy was blocked by the browser.');
    }
  };

  const handleResetChat = () => {
    if (sending) return;
    setMessages([]);
    geminiHistoryRef.current = [];
  };

  const callAssistantEndpoint = async (
    contents: GeminiContent[],
    snapshotOverride?: {
      students: StudentRecord[];
      teachers: TeacherRecord[];
      timetableSlots: TimetableSlotRecord[];
      divisions: DivisionStateRecord[];
    }
  ) => {
    const snapshot = serializeSnapshotForAssistant({
      activeModule,
      students: snapshotOverride?.students ?? students,
      teachers: snapshotOverride?.teachers ?? teachers,
      timetableSlots: snapshotOverride?.timetableSlots ?? timetableSlots,
      divisions: snapshotOverride?.divisions ?? divisions,
    });

    const response = await fetch('/api/admin-assistant', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ contents, snapshot }),
    });

    const data = (await response.json().catch(() => ({}))) as {
      error?: string;
      reply?: string;
      functionCalls?: AssistantFunctionCall[];
      modelContent?: GeminiContent | null;
    };

    if (!response.ok) {
      throw new Error(data.error || `Assistant request failed (${response.status}).`);
    }
    return data;
  };

  const handleSend = async (overridePrompt?: string) => {
    const text = (overridePrompt ?? input).trim();
    if (!text || sending) return;

    if (!overridePrompt) {
      setInput('');
    }

    const userMessage: ChatUiMessage = {
      id: `u_${Date.now()}`,
      role: 'user',
      text,
    };
    setMessages((prev) => [...prev, userMessage]);
    setSending(true);

    const workingHistory: GeminiContent[] = [
      ...geminiHistoryRef.current,
      { role: 'user', parts: [{ text }] },
    ];

    const collectedReceipts: ExecutedActionReceipt[] = [];
    const collectedPendingDeletions: PendingDeletionRequest[] = [];
    let finalReplyText = '';

    // Maintain a fresh working copy across multiple Gemini tool rounds within one turn
    let batchStudents = [...students];
    let batchTeachers = [...teachers];
    let batchSlots = [...timetableSlots];
    let batchDivisions = [...divisions];

    try {
      for (let round = 0; round < 6; round++) {
        const res = await callAssistantEndpoint(workingHistory, {
          students: batchStudents,
          teachers: batchTeachers,
          timetableSlots: batchSlots,
          divisions: batchDivisions,
        });
        if (res.modelContent) {
          workingHistory.push(res.modelContent);
        } else if (res.reply) {
          workingHistory.push({ role: 'model', parts: [{ text: res.reply }] });
        }

        const calls = res.functionCalls ?? [];
        if (calls.length === 0) {
          finalReplyText = (res.reply ?? '').trim();
          break;
        }

        const execResult = await executeAssistantCalls(calls, {
          students: batchStudents,
          teachers: batchTeachers,
          timetableSlots: batchSlots,
          divisions: batchDivisions,
          onNavigate,
          onNotify,
        });

        batchStudents = execResult.updatedStudents;
        batchTeachers = execResult.updatedTeachers;
        batchSlots = execResult.updatedSlots;
        batchDivisions = execResult.updatedDivisions;

        collectedReceipts.push(...execResult.receipts);
        collectedPendingDeletions.push(...execResult.pendingDeletions);

        workingHistory.push({
          role: 'user',
          parts: execResult.functionResponses.map((fr) => ({
            functionResponse: {
              ...(fr.id ? { id: fr.id } : {}),
              name: fr.name,
              response: fr.response,
            },
          })),
        });

        // After the final allowed round, summarize if text came back alongside calls
        if (round === 5 && res.reply) {
          finalReplyText = res.reply.trim();
        }
      }

      geminiHistoryRef.current = workingHistory;

      const assistantMsg: ChatUiMessage = {
        id: `a_${Date.now()}`,
        role: 'assistant',
        text:
          finalReplyText ||
          (collectedReceipts.length > 0
            ? 'Completed requested FocusGuard updates.'
            : 'Ready for your next instruction.'),
        receipts: collectedReceipts.length > 0 ? collectedReceipts : undefined,
        pendingDeletions:
          collectedPendingDeletions.length > 0 ? collectedPendingDeletions : undefined,
      };
      setMessages((prev) => [...prev, assistantMsg]);
    } catch (error) {
      const errMsg = error instanceof Error ? error.message : 'Unable to reach assistant.';
      setMessages((prev) => [
        ...prev,
        {
          id: `e_${Date.now()}`,
          role: 'assistant',
          text: '',
          error: errMsg,
          receipts: collectedReceipts.length > 0 ? collectedReceipts : undefined,
        },
      ]);
      onNotify('error', errMsg);
    } finally {
      setSending(false);
    }
  };

  const handleConfirmDeletion = async (
    messageId: string,
    pending: PendingDeletionRequest
  ) => {
    setBusyDeletionId(pending.id);
    try {
      const summary = await executeConfirmedDeletion(pending, timetableSlots);
      onNotify('success', summary);
      setMessages((prev) =>
        prev.map((m) =>
          m.id === messageId
            ? {
                ...m,
                pendingDeletions: m.pendingDeletions?.map((d) =>
                  d.id === pending.id ? { ...d, resolved: 'confirmed' } : d
                ),
                receipts: m.receipts?.map((r) =>
                  r.id === pending.id
                    ? { ...r, status: 'success', title: 'Deleted', detail: summary }
                    : r
                ),
              }
            : m
        )
      );
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Deletion failed.';
      onNotify('error', msg);
    } finally {
      setBusyDeletionId(null);
    }
  };

  const handleCancelDeletion = (messageId: string, pendingId: string) => {
    setMessages((prev) =>
      prev.map((m) =>
        m.id === messageId
          ? {
              ...m,
              pendingDeletions: m.pendingDeletions?.map((d) =>
                d.id === pendingId ? { ...d, resolved: 'cancelled' } : d
              ),
              receipts: m.receipts?.map((r) =>
                r.id === pendingId
                  ? { ...r, status: 'error', title: 'Cancelled', detail: 'Deletion skipped by admin.' }
                  : r
              ),
            }
          : m
      )
    );
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/50 dark:bg-black/80">
      <div
        role="dialog"
        aria-label="FocusGuard AI Data Assistant"
        className="w-full max-w-xl h-full bg-white dark:bg-neutral-950 border-l border-neutral-200 dark:border-neutral-800 flex flex-col"
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-neutral-200 dark:border-neutral-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-black dark:bg-white text-white dark:text-black flex items-center justify-center shrink-0">
              <Bot className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-black dark:text-white truncate">
                Admin Data Chatbot
              </h2>
              <p className="text-xs text-neutral-600 dark:text-neutral-400 truncate">
                Create or edit students, teachers, timetable slots & divisions
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {messages.length > 0 && (
              <button
                type="button"
                onClick={handleResetChat}
                disabled={sending}
                title="Clear conversation"
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-black dark:text-white bg-neutral-100 dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 rounded-lg hover:bg-neutral-200 dark:hover:bg-neutral-800 disabled:opacity-50 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Clear
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close AI Data Chatbot"
              className="p-2 text-black dark:text-white hover:bg-neutral-100 dark:hover:bg-neutral-900 rounded-lg transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Live Context Strip */}
        <div className="px-5 py-2 bg-neutral-50 dark:bg-neutral-900 border-b border-neutral-200 dark:border-neutral-800 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-neutral-600 dark:text-neutral-400">
          <span>
            {students.length} Students · {teachers.length} Teachers · {timetableSlots.length} Slots
          </span>
          <span>Live Sync: APK & Web</span>
        </div>

        {/* Messages */}
        <div className="flex-1 overflow-y-auto px-5 py-5 space-y-4">
          {messages.length === 0 ? (
            <div className="space-y-5">
              <div className="bg-neutral-50 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-xl p-4 space-y-2">
                <h3 className="text-sm font-bold text-black dark:text-white">
                  Paste data or give instructions
                </h3>
                <p className="text-xs text-neutral-600 dark:text-neutral-400 leading-relaxed">
                  Give me single records, edits, or entire multi-line lists. I route data directly
                  into Student Logins, Teacher Logins, Master Timetable (with clash checks), and
                  Division A–F Monitor.
                </p>
              </div>

              <div className="space-y-2">
                <div className="text-xs font-medium text-neutral-600 dark:text-neutral-400">
                  Quick examples (click to pre-fill):
                </div>
                <div className="grid grid-cols-1 gap-2">
                  {STARTER_PROMPTS.map((item) => (
                    <button
                      key={item.label}
                      type="button"
                      onClick={() => {
                        setInput(item.prompt);
                        inputRef.current?.focus();
                      }}
                      className="text-left p-3 bg-white dark:bg-black border border-neutral-200 dark:border-neutral-800 rounded-xl hover:border-black dark:hover:border-white transition-colors cursor-pointer"
                    >
                      <div className="text-xs font-semibold text-black dark:text-white">
                        {item.label}
                      </div>
                      <div className="text-xs text-neutral-600 dark:text-neutral-400 mt-0.5 font-mono">
                        {item.prompt}
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            messages.map((msg) => (
              <div
                key={msg.id}
                className={`flex flex-col ${
                  msg.role === 'user' ? 'items-end' : 'items-start'
                }`}
              >
                {msg.role === 'user' ? (
                  <div className="max-w-[88%] bg-black dark:bg-white text-white dark:text-black rounded-xl px-4 py-2.5 text-sm whitespace-pre-wrap">
                    {msg.text}
                  </div>
                ) : (
                  <div className="w-full space-y-2.5">
                    {/* Executed Action Receipts */}
                    {msg.receipts && msg.receipts.length > 0 && (
                      <div className="space-y-1.5">
                        {msg.receipts.map((receipt) => (
                          <div
                            key={receipt.id}
                            className="bg-neutral-50 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg px-3.5 py-2.5 space-y-1.5"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="flex items-start gap-2 min-w-0">
                                {receipt.status === 'success' ? (
                                  <CheckCircle2 className="w-4 h-4 text-black dark:text-white shrink-0 mt-0.5" />
                                ) : receipt.status === 'pending_confirm' ? (
                                  <Trash2 className="w-4 h-4 text-black dark:text-white shrink-0 mt-0.5" />
                                ) : (
                                  <AlertTriangle className="w-4 h-4 text-black dark:text-white shrink-0 mt-0.5" />
                                )}
                                <div className="min-w-0">
                                  <div className="text-xs font-bold text-black dark:text-white">
                                    {receipt.title}
                                  </div>
                                  <div className="text-xs text-neutral-600 dark:text-neutral-400 break-words">
                                    {receipt.detail}
                                  </div>
                                </div>
                              </div>
                            </div>

                            {receipt.credentialSecret && (
                              <div className="pt-1.5 border-t border-neutral-200 dark:border-neutral-800 flex items-center justify-between gap-2">
                                <span className="text-[11px] font-mono text-black dark:text-white truncate">
                                  {receipt.credentialLabel}:{' '}
                                  <strong className="select-all">{receipt.credentialSecret}</strong>
                                </span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleCopySecret(receipt.credentialSecret!, receipt.id)
                                  }
                                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-black dark:text-white bg-white dark:bg-black border border-neutral-300 dark:border-neutral-700 rounded-md hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer shrink-0"
                                >
                                  {copiedKey === receipt.id ? (
                                    <Check className="w-3 h-3" />
                                  ) : (
                                    <Copy className="w-3 h-3" />
                                  )}
                                  {copiedKey === receipt.id ? 'Copied' : 'Copy'}
                                </button>
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Pending Deletion Confirmations */}
                    {msg.pendingDeletions?.map(
                      (pending) =>
                        !pending.resolved && (
                          <div
                            key={pending.id}
                            className="bg-white dark:bg-black border border-black dark:border-white rounded-xl p-3.5 space-y-2.5"
                          >
                            <div className="text-xs font-bold text-black dark:text-white">
                              Confirm Permanent Deletion: {pending.displayName}
                            </div>
                            <div className="text-xs text-neutral-600 dark:text-neutral-400">
                              {pending.detail}
                            </div>
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                disabled={busyDeletionId === pending.id}
                                onClick={() => handleConfirmDeletion(msg.id, pending)}
                                className="px-3 py-1.5 text-xs font-medium text-white dark:text-black bg-black dark:bg-white rounded-lg hover:bg-neutral-800 dark:hover:bg-neutral-200 disabled:opacity-50 cursor-pointer"
                              >
                                {busyDeletionId === pending.id ? 'Deleting...' : 'Confirm Delete'}
                              </button>
                              <button
                                type="button"
                                disabled={busyDeletionId === pending.id}
                                onClick={() => handleCancelDeletion(msg.id, pending.id)}
                                className="px-3 py-1.5 text-xs font-medium text-black dark:text-white bg-neutral-100 dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 rounded-lg hover:bg-neutral-200 dark:hover:bg-neutral-800 cursor-pointer"
                              >
                                Cancel
                              </button>
                            </div>
                          </div>
                        )
                    )}

                    {/* Assistant Text or Error */}
                    {msg.error ? (
                      <div className="bg-neutral-100 dark:bg-neutral-900 border border-black dark:border-white rounded-xl px-4 py-3 text-xs text-black dark:text-white">
                        <span className="font-bold block mb-0.5">Error</span>
                        {msg.error}
                      </div>
                    ) : (
                      msg.text && (
                        <div className="bg-neutral-50 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-xl px-4 py-3 text-sm text-black dark:text-white whitespace-pre-wrap leading-relaxed">
                          {msg.text}
                        </div>
                      )
                    )}
                  </div>
                )}
              </div>
            ))
          )}

          {sending && (
            <div className="flex items-center gap-2 text-xs text-neutral-600 dark:text-neutral-400">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-black dark:text-white" />
              Processing instruction and syncing Firestore...
            </div>
          )}
          <div ref={scrollAnchorRef} />
        </div>

        {/* Composer */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleSend();
          }}
          className="p-4 border-t border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 space-y-2"
        >
          <div className="flex items-end gap-2">
            <textarea
              ref={inputRef}
              rows={3}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  handleSend();
                }
              }}
              placeholder="Enter student, teacher, class schedule, or edit instruction... (Shift+Enter for new line)"
              className="flex-1 px-3.5 py-2.5 text-sm bg-neutral-50 dark:bg-black text-black dark:text-white placeholder:text-neutral-400 dark:placeholder:text-neutral-500 border border-neutral-300 dark:border-neutral-700 rounded-xl resize-none focus:bg-white dark:focus:bg-black focus:border-black dark:focus:border-white"
            />
            <button
              type="submit"
              disabled={sending || !input.trim()}
              aria-label="Send instruction"
              className="px-4 py-3 bg-black dark:bg-white text-white dark:text-black rounded-xl hover:bg-neutral-800 dark:hover:bg-neutral-200 disabled:opacity-45 transition-colors cursor-pointer shrink-0 inline-flex items-center gap-1.5 text-xs font-medium"
            >
              {sending ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Send className="w-4 h-4" />
              )}
              Send
            </button>
          </div>
          <div className="text-[11px] text-neutral-500 dark:text-neutral-400">
            Creates and edits sync automatically to Teacher APK, Student APK, Teacher Website, and
            System Logs.
          </div>
        </form>
      </div>
    </div>
  );
}
