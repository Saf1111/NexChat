import { useMemo, useState } from 'react';
import { LogOut, Moon, Search, Sun } from 'lucide-react';
import { Avatar, Logo } from './ui.jsx';
import { shortStamp } from './utils.js';

export default function Sidebar({ users, loaded, online, unread, typingFrom, activeId, me, theme, onToggleTheme, onOpen, onLogout }) {
  const [query, setQuery] = useState('');

  const list = useMemo(() => {
    const term = query.trim().toLowerCase();
    const stamp = u => (u.lastMessage ? new Date(u.lastMessage.createdAt).getTime() : 0);
    return users
      .filter(u => !term || u.name.toLowerCase().includes(term) || u.email.toLowerCase().includes(term))
      .sort((a, b) => stamp(b) - stamp(a) || a.name.localeCompare(b.name));
  }, [users, query]);

  return (
    <aside className="sidebar">
      <div className="side-top">
        <div className="brand"><Logo size={34} /><span>NexChat</span></div>
        <button className="icon-btn" onClick={onToggleTheme} aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}>
          {theme === 'dark' ? <Sun size={19} /> : <Moon size={19} />}
        </button>
      </div>

      <label className="search">
        <Search size={17} />
        <input type="search" placeholder="Search people" aria-label="Search people" value={query} onChange={e => setQuery(e.target.value)} />
      </label>

      <ul className="convos" aria-label="Conversations">
        {!loaded && <li className="side-note">Loading people…</li>}
        {loaded && users.length === 0 && <li className="side-note">No one else has registered yet. Create a second account in another browser to try it out.</li>}
        {loaded && users.length > 0 && list.length === 0 && <li className="side-note">No one matches “{query.trim()}”.</li>}
        {list.map(u => {
          const count = unread[u.id] || 0;
          const typing = typingFrom[u.id];
          const preview = u.lastMessage ? `${u.lastMessage.mine ? 'You: ' : ''}${u.lastMessage.text}` : u.email;
          return (
            <li key={u.id}>
              <button className={`convo ${activeId === u.id ? 'active' : ''} ${count ? 'unread' : ''}`} onClick={() => onOpen(u.id)} aria-current={activeId === u.id ? 'true' : undefined}>
                <Avatar name={u.name} online={online.has(u.id)} />
                <span className="convo-body">
                  <span className="convo-row">
                    <span className="convo-name">{u.name}</span>
                    {u.lastMessage && <time className="convo-time" dateTime={u.lastMessage.createdAt}>{shortStamp(u.lastMessage.createdAt)}</time>}
                  </span>
                  <span className="convo-row">
                    <span className={`convo-preview ${typing ? 'is-typing' : ''}`}>{typing ? 'typing…' : preview}</span>
                    {count > 0 && <span className="badge" aria-label={`${count} unread`}>{count > 99 ? '99+' : count}</span>}
                  </span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>

      <div className="me">
        <Avatar name={me.name} size={38} />
        <span className="me-meta"><strong>{me.name}</strong><small>{me.email}</small></span>
        <button className="icon-btn" onClick={onLogout} aria-label="Sign out" title="Sign out"><LogOut size={19} /></button>
      </div>
    </aside>
  );
}
