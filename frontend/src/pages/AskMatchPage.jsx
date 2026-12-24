import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { Bot, Mic, MicOff, Send, Sparkles, ShieldCheck } from 'lucide-react';
import { useMatch } from '../context/MatchContext';
import { matchAPI } from '../api/client';

const SUGGESTED = [
  'Who is the top scorer?',
  'How many wickets have fallen?',
  'What is the current run rate?',
  'Who is bowling?',
  'How many runs did the last over produce?',
  'How many runs are required?',
];

export default function AskMatchPage() {
  const { id = 'demo' } = useParams();
  const { activeMatchId, setActiveMatchId, match } = useMatch();

  const [question, setQuestion] = useState('');
  const [history, setHistory] = useState([
    {
      role: 'assistant',
      text: `Hi! I'm the Krikbuzz Live AI analyst for match "${id}". Every answer I give is strictly grounded in stored MongoDB match data—no invented stats.`,
    },
  ]);
  const [asking, setAsking] = useState(false);
  const [listening, setListening] = useState(false);

  useEffect(() => {
    if (id && id !== activeMatchId) setActiveMatchId(id);
  }, [id, activeMatchId, setActiveMatchId]);

  const askQuestion = async (rawQ) => {
    const q = (rawQ ?? question).trim();
    if (!q || asking) return;
    setAsking(true);
    setQuestion('');
    setHistory((prev) => [...prev, { role: 'user', text: q }]);

    try {
      const data = await matchAPI.ask(id, q);
      setHistory((prev) => [
        ...prev,
        {
          role: 'assistant',
          text: data?.answer || 'Information is unavailable for this question.',
          source: data?.source || 'data-grounded',
        },
      ]);
    } catch (err) {
      setHistory((prev) => [
        ...prev,
        {
          role: 'assistant',
          text: err.friendlyMessage || 'Could not query the AI analyst right now.',
          isError: true,
          retryQuestion: q,
        },
      ]);
    } finally {
      setAsking(false);
    }
  };

  const handleVoiceInput = () => {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      setHistory((prev) => [
        ...prev,
        {
          role: 'assistant',
          text: 'Voice recognition is not supported in this browser. Please type your question.',
          isError: true,
        },
      ]);
      return;
    }

    const recognition = new SpeechRecognition();
    recognition.lang = 'en-US';
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;

    setListening(true);
    recognition.onresult = (event) => {
      const transcript = event.results?.[0]?.[0]?.transcript || '';
      if (transcript) {
        setQuestion(transcript);
        askQuestion(transcript);
      }
    };
    recognition.onerror = () => setListening(false);
    recognition.onend = () => setListening(false);
    recognition.start();
  };

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-black text-white">
            <Bot className="h-6 w-6 text-live-glow" />
            Ask the Match (AI)
          </h1>
          <p className="text-xs text-slate-400">
            {match?.title || `Match ${id}`} • Strictly grounded in real MongoDB ball data
          </p>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-full border border-live-bright/30 bg-live-bright/10 px-3 py-1 text-xs font-semibold text-live-glow">
          <ShieldCheck className="h-3.5 w-3.5" />
          Zero Hallucination Guardrail
        </span>
      </div>

      <div className="flex flex-wrap gap-2">
        {SUGGESTED.map((q) => (
          <button
            key={q}
            type="button"
            onClick={() => askQuestion(q)}
            disabled={asking}
            className="rounded-full border border-navy-600 bg-navy-900 px-3 py-1.5 text-xs font-medium text-slate-300 transition hover:border-live-bright/50 hover:text-live-glow disabled:opacity-50"
          >
            {q}
          </button>
        ))}
      </div>

      <div className="card flex h-[480px] flex-col overflow-hidden">
        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {history.map((item, idx) => (
            <div
              key={idx}
              className={`flex ${item.role === 'user' ? 'justify-end' : 'justify-start'}`}
            >
              <div
                className={`max-w-[85%] rounded-2xl px-4 py-3 text-sm leading-relaxed ${
                  item.role === 'user'
                    ? 'rounded-br-md bg-live-bright text-navy-950 font-medium'
                    : item.isError
                      ? 'rounded-bl-md border border-rose-500/40 bg-rose-500/10 text-rose-200'
                      : 'rounded-bl-md border border-navy-600 bg-navy-800 text-slate-100'
                }`}
              >
                {item.role === 'assistant' && !item.isError && (
                  <div className="mb-1 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-live-glow">
                    <Sparkles className="h-3 w-3" />
                    AI Match Analyst
                  </div>
                )}
                <p>{item.text}</p>
                {item.isError && item.retryQuestion && (
                  <button
                    type="button"
                    disabled={asking}
                    onClick={() => askQuestion(item.retryQuestion)}
                    className="btn-secondary mt-2 !px-3 !text-xs"
                  >
                    Retry
                  </button>
                )}
              </div>
            </div>
          ))}
          {asking && (
            <div className="flex justify-start">
              <div className="rounded-2xl border border-navy-600 bg-navy-800 px-4 py-3 text-xs text-slate-300">
                Checking stored match data...
              </div>
            </div>
          )}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            askQuestion(question);
          }}
          className="flex gap-2 border-t border-navy-700 bg-navy-950/70 p-3 sm:p-4"
        >
          <button
            type="button"
            onClick={handleVoiceInput}
            className={`btn-secondary min-w-[44px] shrink-0 !px-3 ${
              listening ? '!border-rose-400 !bg-rose-500/20 !text-rose-200' : ''
            }`}
            title="Voice input"
            aria-label={listening ? 'Stop listening' : 'Ask with voice'}
          >
            {listening ? <MicOff className="h-4 w-4" aria-hidden="true" /> : <Mic className="h-4 w-4" aria-hidden="true" />}
          </button>
          <label htmlFor="ask-question-input" className="sr-only">
            Ask the match a question
          </label>
          <input
            id="ask-question-input"
            type="text"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="Ask about scorer, wickets, rate..."
            className="input-field min-w-0 flex-1"
          />
          <button
            type="submit"
            disabled={asking || !question.trim()}
            className="btn-primary min-w-[44px] shrink-0 !px-3.5 sm:!px-5"
            aria-label="Ask AI"
          >
            <Send className="h-4 w-4" aria-hidden="true" />
            <span className="hidden sm:inline">Ask</span>
          </button>
        </form>
      </div>
    </div>
  );
}
