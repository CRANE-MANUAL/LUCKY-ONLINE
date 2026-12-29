import React, { useEffect, useRef, useState } from 'react';
import { MessageCircle, Send } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { apiUrl } from '../lib/api';
import { BoothChatMessage } from '../types';

interface BoothChatProps {
  boothId: string;
  compact?: boolean;
}

const CHAT_TTL_MS = 3 * 60 * 1000;

function formatChatTime(ms: number): string {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export function BoothChat({ boothId, compact = false }: BoothChatProps) {
  const { firebaseUser, profile, guestState, showToast } = useApp();
  const [messages, setMessages] = useState<BoothChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const listRef = useRef<HTMLDivElement | null>(null);
  const seenIdsRef = useRef<Set<string>>(new Set());

  const mySenderId = firebaseUser?.uid || guestState.uid;
  const myDisplayName = (firebaseUser && profile?.displayName) || guestState.displayName || 'ゲスト';

  useEffect(() => {
    if (!boothId) {
      setMessages([]);
      seenIdsRef.current.clear();
      return;
    }

    let cancelled = false;
    seenIdsRef.current.clear();
    setMessages([]);

    const pruneOlderThan = (cutoffMs: number) => {
      setMessages((prev) => {
        const next = prev.filter((m) => m.createdAtMs > cutoffMs);
        if (next.length !== prev.length) {
          seenIdsRef.current = new Set(next.map((m) => m.id));
          return next;
        }
        return prev;
      });
    };

    const appendMessage = (msg: BoothChatMessage) => {
      if (!msg?.id || msg.createdAtMs <= Date.now() - CHAT_TTL_MS || seenIdsRef.current.has(msg.id)) {
        return;
      }
      seenIdsRef.current.add(msg.id);
      setMessages((prev) => [...prev, msg].slice(-80));
    };

    const setInitialMessages = (list: BoothChatMessage[]) => {
      const cutoff = Date.now() - CHAT_TTL_MS;
      const next: BoothChatMessage[] = [];
      for (const m of list) {
        if (!m?.id || m.createdAtMs <= cutoff || seenIdsRef.current.has(m.id)) continue;
        seenIdsRef.current.add(m.id);
        next.push(m);
      }
      if (next.length > 0) {
        setMessages((prev) => {
          const merged = [...prev, ...next].filter((m) => m.createdAtMs > cutoff);
          merged.sort((a, b) => a.createdAtMs - b.createdAtMs);
          return merged.slice(-80);
        });
      }
    };

    const streamUrl = apiUrl(`/api/booths/${encodeURIComponent(boothId)}/chat/stream`);
    let es: EventSource | null = null;
    try {
      es = new EventSource(streamUrl);
      es.onmessage = (event) => {
        if (cancelled) return;
        try {
          const payload = JSON.parse(event.data) as {
            type?: string;
            messages?: BoothChatMessage[];
            message?: BoothChatMessage;
            cutoffMs?: number;
          };
          if (payload.type === 'init' && Array.isArray(payload.messages)) {
            setInitialMessages(payload.messages);
          } else if (payload.type === 'message' && payload.message) {
            appendMessage(payload.message);
          } else if (payload.type === 'prune' && typeof payload.cutoffMs === 'number') {
            pruneOlderThan(payload.cutoffMs);
          }
        } catch {
          // ignore malformed SSE packet
        }
      };
    } catch {
      // fallback fetch below
    }

    // One-time REST hydration fallback if EventSource takes a moment or isn't supported
    fetch(apiUrl(`/api/booths/${encodeURIComponent(boothId)}/chat`), { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((json: { messages?: BoothChatMessage[] } | null) => {
        if (!cancelled && json && Array.isArray(json.messages)) {
          setInitialMessages(json.messages);
        }
      })
      .catch(() => {});

    const pruneTimer = window.setInterval(() => {
      pruneOlderThan(Date.now() - CHAT_TTL_MS);
    }, 10_000);

    return () => {
      cancelled = true;
      window.clearInterval(pruneTimer);
      es?.close();
    };
  }, [boothId]);

  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [messages.length]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = input.trim().slice(0, 200);
    if (!text || sending || !boothId) return;
    setSending(true);
    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      if (firebaseUser) {
        const token = await firebaseUser.getIdToken();
        headers.Authorization = `Bearer ${token}`;
      } else {
        headers['X-Guest-Id'] = guestState.uid;
      }
      const res = await fetch(apiUrl(`/api/booths/${encodeURIComponent(boothId)}/chat`), {
        method: 'POST',
        headers,
        body: JSON.stringify({
          text,
          displayName: myDisplayName,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        message?: BoothChatMessage;
      };
      if (!res.ok) {
        showToast(json.error || 'メッセージの送信に失敗しました。', 'error');
        return;
      }
      if (json.message && !seenIdsRef.current.has(json.message.id)) {
        seenIdsRef.current.add(json.message.id);
        setMessages((prev) => [...prev, json.message!].slice(-80));
      }
      setInput('');
    } catch {
      showToast('通信エラーにより送信できませんでした。', 'error');
    } finally {
      setSending(false);
    }
  };

  return (
    <section
      className={`bg-[#1a1922] border border-white/10 rounded-2xl flex flex-col overflow-hidden ${
        compact ? 'h-56' : 'h-64'
      }`}
    >
      <div className="px-3 py-2 border-b border-white/10 flex items-center justify-between gap-2 shrink-0">
        <h2 className="text-xs font-bold text-white flex items-center gap-1.5">
          <MessageCircle className="w-3.5 h-3.5 text-violet-400" />
          ブースチャット
        </h2>
        <span className="text-[10px] text-zinc-400 tabular-nums whitespace-nowrap">
          3分で自動削除 · {messages.length} 件
        </span>
      </div>

      <div
        ref={listRef}
        className="flex-1 overflow-y-auto px-3 py-2 space-y-2 text-xs min-h-0"
      >
        {messages.length === 0 ? (
          <div className="h-full flex items-center justify-center text-[11px] text-zinc-500 text-center px-2">
            まだコメントはありません。同じブースのユーザーと会話できます。
          </div>
        ) : (
          messages.map((msg) => {
            const isMine = msg.senderId === mySenderId;
            return (
              <div
                key={msg.id}
                className={`flex flex-col ${isMine ? 'items-end' : 'items-start'}`}
              >
                <div className="flex items-center gap-1.5 mb-0.5 px-0.5">
                  <span className="text-[10px] font-semibold text-zinc-400 max-w-[140px] truncate">
                    {msg.displayName}
                  </span>
                  {msg.isBroadcaster && (
                    <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-emerald-500/20 border border-emerald-400/40 text-emerald-300">
                      配信
                    </span>
                  )}
                  <span className="text-[9px] font-mono text-zinc-500 tabular-nums">
                    {formatChatTime(msg.createdAtMs)}
                  </span>
                </div>
                <p
                  className={`max-w-[88%] px-2.5 py-1.5 rounded-xl break-words whitespace-pre-wrap leading-snug ${
                    isMine
                      ? 'bg-violet-600 text-white rounded-tr-sm'
                      : 'bg-[#282734] text-zinc-100 rounded-tl-sm'
                  }`}
                >
                  {msg.text}
                </p>
              </div>
            );
          })
        )}
      </div>

      <form
        onSubmit={handleSubmit}
        className="p-2 border-t border-white/10 flex items-center gap-1.5 shrink-0 bg-[#15141c]"
      >
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          maxLength={200}
          placeholder="メッセージを入力..."
          className="flex-1 min-w-0 min-h-[36px] px-3 rounded-xl bg-[#23222e] border border-white/10 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-violet-400"
        />
        <button
          type="submit"
          disabled={sending || !input.trim()}
          aria-label="送信"
          className="min-h-[36px] min-w-[36px] px-2.5 rounded-xl bg-violet-600 hover:bg-violet-500 disabled:opacity-45 text-white inline-flex items-center justify-center shrink-0 transition-colors"
        >
          <Send className="w-3.5 h-3.5" />
        </button>
      </form>
    </section>
  );
}
