import { useRef, useState } from 'react';
import type { Menu } from '../domain/types';
import type { StoredOrder } from '../server/shopServer';
import { askAssistant, AssistantError, type AssistantReply } from '../assistant/gemini';

export function ChatPanel({ orders, menu }: { orders: StoredOrder[]; menu: Menu }) {

  const ordersRef = useRef(orders);
  ordersRef.current = orders;
  const [question, setQuestion] = useState('');
  const [reply, setReply] = useState<AssistantReply | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const ask = async () => {
    setPending(true);
    setError(null);
    setReply(null);
    try {
      setReply(await askAssistant(question, () => ({ orders: ordersRef.current, menu })));
    } catch (e) {
      setError(e instanceof AssistantError ? e.message : 'Assistant failed');
    } finally {
      setPending(false);
    }
  };

  return (
    <section className="panel">
      <h2>Sales assistant</h2>
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault();
          if (question.trim()) void ask();
        }}
      >
        <input className="grow" value={question} onChange={(e) => setQuestion(e.target.value)} placeholder="e.g. How many orders on 2026-11-21?" />
        <button className="primary" disabled={pending || !question.trim()}>
          {pending ? 'Thinking…' : 'Ask'}
        </button>
      </form>
      {error && <p className="warn">{error}</p>}
      {reply && (
        <div>
          <p>{reply.text}</p>
          {reply.calls.map((c, i) => (
            <p key={i} className="source">
              source: {c.name}({JSON.stringify(c.args)}) → {JSON.stringify(c.result)}
            </p>
          ))}
        </div>
      )}
    </section>
  );
}
