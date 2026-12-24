import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { AlertCircle, LogIn, MessageSquare, Send, ShieldCheck } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useMatch } from '../context/MatchContext';
import { matchAPI } from '../api/client';
import { formatTime } from '../utils/format';
import LoadingSpinner from '../components/LoadingSpinner';

export default function FanChatPage() {
  const { id = 'demo' } = useParams();
  const { isAuthenticated, user } = useAuth();
  const { activeMatchId, setActiveMatchId, chatMessages, appendChat, loading, error: matchError, reloadMatch } = useMatch();

  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const bottomRef = useRef(null);

  useEffect(() => {
    if (id && id !== activeMatchId) setActiveMatchId(id);
  }, [id, activeMatchId, setActiveMatchId]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [chatMessages.length]);

  const handleSend = async (e) => {
    e.preventDefault();
    const trimmed = text.trim();
    if (!trimmed || sending) return;
    setSending(true);
    setError('');
    try {
      const data = await matchAPI.sendChat(id, trimmed);
      if (data?.message) appendChat(data.message);
      setText('');
    } catch (err) {
      const status = err?.response?.status;
      if (status === 422) {
        setError(
          `Message blocked by AI moderation: ${err.friendlyMessage || 'Inappropriate content detected.'}`
        );
      } else if (status === 429) {
        setError('Slow down! Rate limit reached (max 5 messages per 10 seconds).');
      } else {
        setError(err.friendlyMessage || 'Could not send message.');
      }
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-black text-white">
            <MessageSquare className="h-6 w-6 text-live-glow" />
            Live Fan Chat
          </h1>
          <p className="text-xs text-slate-400">
            Real-time discussion for match <span className="font-mono">{id}</span>
          </p>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-full border border-live-bright/30 bg-live-bright/10 px-3 py-1 text-xs font-semibold text-live-glow">
          <ShieldCheck className="h-3.5 w-3.5" />
          AI Moderated • 5 msgs / 10s
        </span>
      </div>

      <div className="card flex h-[480px] sm:h-[540px] flex-col overflow-hidden">
        {matchError && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-2 border-b border-rose-500/40 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-200"
          >
            <span>{matchError}</span>
            <button type="button" onClick={reloadMatch} className="btn-secondary !px-3 !text-xs">
              Retry
            </button>
          </div>
        )}
        {/* Intentionally NO aria-live on chat messages so screen readers are not flooded */}
        <div className="flex-1 space-y-3 overflow-y-auto p-3 sm:p-5">
          {loading && chatMessages.length === 0 ? (
            <LoadingSpinner label="Loading fan chat..." />
          ) : chatMessages.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center text-center text-sm text-slate-400">
              <MessageSquare className="mb-2 h-8 w-8 text-navy-500" />
              <p>No messages yet. Kick off the match conversation!</p>
            </div>
          ) : (
            chatMessages.map((msg, idx) => {
              const mine = user && (msg.userId === user.id || msg.userId === user._id);
              return (
                <div
                  key={msg._id || msg.id || `${msg.timestamp}-${idx}`}
                  className={`flex ${mine ? 'justify-end' : 'justify-start'}`}
                >
                  <div
                    className={`max-w-[82%] rounded-2xl px-4 py-2.5 text-sm shadow ${
                      mine
                        ? 'rounded-br-md bg-live-bright/20 text-white ring-1 ring-live-bright/40'
                        : 'rounded-bl-md bg-navy-800 text-slate-100 ring-1 ring-navy-600/80'
                    }`}
                  >
                    <div className="mb-1 flex items-center justify-between gap-4 text-[11px]">
                      <span className={`font-bold ${mine ? 'text-live-glow' : 'text-sky-300'}`}>
                        {msg.userName || 'Fan'}
                      </span>
                      <span className="text-slate-400">{formatTime(msg.timestamp)}</span>
                    </div>
                    <p className="break-words leading-relaxed">{msg.text}</p>
                  </div>
                </div>
              );
            })
          )}
          <div ref={bottomRef} />
        </div>

        <div className="border-t border-navy-700 bg-navy-950/70 p-4">
          {error && (
            <div
              role="alert"
              className="mb-3 flex items-center gap-2 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3.5 py-2 text-xs text-rose-200"
            >
              <AlertCircle className="h-4 w-4 shrink-0" />
              {error}
            </div>
          )}

          {isAuthenticated ? (
            <form onSubmit={handleSend} className="flex gap-2">
              <label htmlFor="fan-chat-input" className="sr-only">
                Chat message
              </label>
              <input
                id="fan-chat-input"
                type="text"
                value={text}
                onChange={(e) => setText(e.target.value)}
                maxLength={500}
                placeholder="Cheer on your team..."
                className="input-field min-w-0 flex-1"
              />
              <button
                type="submit"
                disabled={sending || !text.trim()}
                className="btn-primary shrink-0 !px-3.5 sm:!px-5"
                aria-label="Send message"
              >
                <Send className="h-4 w-4" aria-hidden="true" />
                <span className="hidden sm:inline">{sending ? 'Sending...' : 'Send'}</span>
              </button>
            </form>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-navy-700 bg-navy-900/70 px-4 py-3 text-xs text-slate-300">
              <span>Sign in to post messages in the live fan chat.</span>
              <Link to="/login" className="btn-primary !px-3.5 !py-1.5 !text-xs">
                <LogIn className="h-3.5 w-3.5" />
                Login to Chat
              </Link>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
