import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, LoaderCircle, Send, Phone, Video } from 'lucide-react';
import { Avatar, TypingDots } from './ui.jsx';
import LifeSync from './LifeSync.jsx';
import { buildTimeline, timeOf } from './utils.js';

export default function Chat({ peer, me, token, socketRef, onStartCall, messages, loading, online, typing, onBack, onSend, onTyping }) {
  const [draft, setDraft] = useState('');
  const [showLifeSync, setShowLifeSync] = useState(false);
  const inputRef = useRef(null);
  const logRef = useRef(null);
  const stickToBottom = useRef(true);
  const typingState = useRef({ active: false, last: 0, timer: 0 });
  const timeline = useMemo(() => buildTimeline(messages), [messages]);

  // Keep the view pinned to the newest message unless the reader has scrolled up.
  useLayoutEffect(() => {
    const el = logRef.current;
    if (!el) return;
    const newest = messages[messages.length - 1];
    if (stickToBottom.current || newest?.sender === me.id) el.scrollTop = el.scrollHeight;
  }, [messages, typing, me.id]);

  // Grow the text box with its content, up to a limit.
  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 144)}px`;
  }, [draft]);

  // Focus on desktop only; on phones this would pop the keyboard open.
  useEffect(() => {
    if (window.matchMedia('(hover: hover)').matches) inputRef.current?.focus();
  }, []);

  function stopTyping() {
    const t = typingState.current;
    clearTimeout(t.timer);
    if (t.active) { t.active = false; onTyping(peer.id, false); }
  }
  function noteTyping() {
    const t = typingState.current;
    const now = Date.now();
    if (!t.active || now - t.last > 2500) { t.active = true; t.last = now; onTyping(peer.id, true); }
    clearTimeout(t.timer);
    t.timer = setTimeout(stopTyping, 2000);
  }
  useEffect(() => () => stopTyping(), []); // eslint-disable-line react-hooks/exhaustive-deps

  async function submit() {
    const text = draft.trim();
    if (!text) return;
    setDraft('');
    stopTyping();
    stickToBottom.current = true;
    const sent = await onSend(peer.id, text);
    if (!sent) setDraft(current => current || text); // put the text back so nothing is lost
  }

  const status = typing ? 'typing…' : online ? 'Online' : 'Offline';

  return (
    <section className="chat">
      <header className="chat-head">
        <button className="icon-btn back" onClick={onBack} aria-label="Back to conversations"><ArrowLeft size={21} /></button>
        <Avatar name={peer.name} online={online} />
        <div className="chat-title">
          <strong>{peer.name}</strong>
          <span className={`status ${typing ? 'typing' : online ? 'on' : ''}`}>{status}</span>
        </div>
        <button
          type="button"
          className="lifesync-toggle"
          onClick={() => setShowLifeSync(v => !v)}
          aria-expanded={showLifeSync}
        >
          {showLifeSync ? 'Close LifeSync' : 'LifeSync'}
        </button>
        <button
          type="button"
          className="icon-btn"
          onClick={() => onStartCall(peer.id, 'audio')}
          aria-label={`Voice call ${peer.name}`}
          title="Voice call"
        >
          <Phone size={20} />
        </button>
        <button
          type="button"
          className="icon-btn"
          onClick={() => onStartCall(peer.id, 'video')}
          aria-label={`Video call ${peer.name}`}
          title="Video call"
        >
          <Video size={20} />
        </button>
      </header>

      {showLifeSync && (
        <LifeSync peer={peer} me={me} token={token} socketRef={socketRef} />
      )}

      <div className="log" ref={logRef} role="log" aria-live="polite" aria-label={`Conversation with ${peer.name}`}
        onScroll={e => { const el = e.currentTarget; stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 140; }}>
        {loading && messages.length === 0 && <p className="log-note"><LoaderCircle size={18} className="spin" /> Loading messages…</p>}
        {!loading && messages.length === 0 && <p className="log-note">No messages yet. Say hello to {peer.name}.</p>}
        {timeline.map(item => item.type === 'day'
          ? <div key={item.key} className="day">{item.label}</div>
          : (
            <div key={item.msg.id} className={`msg ${item.msg.sender === me.id ? 'mine' : 'theirs'} ${item.first ? 'first' : ''} ${item.last ? 'last' : ''}`}>
              <div className="bubble">{item.msg.text}</div>
              {item.last && <time dateTime={item.msg.createdAt}>{timeOf(item.msg.createdAt)}</time>}
            </div>
          ))}
        {typing && <div className="msg theirs first last"><div className="bubble typing" aria-label={`${peer.name} is typing`}><TypingDots /></div></div>}
      </div>

      <form className="composer" onSubmit={e => { e.preventDefault(); submit(); }}>
        <div className="compose-box">
          <textarea ref={inputRef} rows={1} maxLength={2000} value={draft} placeholder={`Message ${peer.name}`} aria-label={`Message ${peer.name}`}
            onChange={e => { setDraft(e.target.value); if (e.target.value) noteTyping(); else stopTyping(); }}
            onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit(); } }} />
          {draft.length > 1800 && <span className="count">{2000 - draft.length}</span>}
          <button className="send" aria-label="Send message" disabled={!draft.trim()}><Send size={18} /></button>
        </div>
      </form>
    </section>
  );
}
