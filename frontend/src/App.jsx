import { useCallback, useEffect, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import { WifiOff, X } from 'lucide-react';
import { clearSession, loadSession, request, saveSession } from './api.js';
import { mergeMessages } from './utils.js';
import Auth from './Auth.jsx';
import Chat from './Chat.jsx';
import Call from './Call.jsx';
import Sidebar from './Sidebar.jsx';

function useTheme() {
  const [theme, setTheme] = useState(() => document.documentElement.dataset.theme || 'light');
  const toggle = useCallback(() => {
    const next = theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem('nexchat-theme', next); } catch { /* storage unavailable */ }
    setTheme(next);
  }, [theme]);
  return [theme, toggle];
}

export default function App() {
  const [session, setSession] = useState(loadSession);
  const [theme, toggleTheme] = useTheme();
  const [users, setUsers] = useState([]);
  const [usersLoaded, setUsersLoaded] = useState(false);
  const [online, setOnline] = useState(() => new Set());
  const [unread, setUnread] = useState({});
  const [typingFrom, setTypingFrom] = useState({});
  const [activeId, setActiveId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [connected, setConnected] = useState(true);
  const [notice, setNotice] = useState('');
  const [outgoingCall, setOutgoingCall] = useState(null);
  const [callSocket, setCallSocket] = useState(null);

  const socketRef = useRef(null);
  const activeRef = useRef(null);
  const usersRef = useRef([]);
  const typingTimers = useRef({});
  const token = session?.token;
  const me = session?.user;

  useEffect(() => { usersRef.current = users; }, [users]);

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(''), 6000);
    return () => clearTimeout(t);
  }, [notice]);

  // Show unread count in the browser tab title.
  const totalUnread = Object.values(unread).reduce((a, b) => a + b, 0);
  useEffect(() => { document.title = totalUnread ? `(${totalUnread}) NexChat` : 'NexChat'; }, [totalUnread]);

  const logout = useCallback(() => {
    clearSession();
    activeRef.current = null;
    setSession(null); setActiveId(null); setMessages([]); setUsers([]); setUsersLoaded(false);
    setUnread({}); setOnline(new Set()); setTypingFrom({}); setConnected(true);
  }, []);

  const failed = useCallback(e => { if (e.status === 401) logout(); else setNotice(e.message); }, [logout]);

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    const myId = me.id;

    const loadUsers = () => request('/users', token)
      .then(data => { if (!cancelled) { setUsers(data.users); setUsersLoaded(true); } })
      .catch(e => { if (!cancelled) failed(e); });
    const syncActive = () => {
      const id = activeRef.current;
      if (id) request(`/messages/${id}`, token).then(d => { if (!cancelled && activeRef.current === id) setMessages(old => mergeMessages(d.messages, old)); }).catch(() => {});
    };

    const socket = io({ auth: { token }, transports: ['websocket', 'polling'] });
    socketRef.current = socket;
    setCallSocket(socket);

    socket.on('connect', () => { setConnected(true); loadUsers(); syncActive(); }); // also catches up after a reconnect
    socket.on('disconnect', () => setConnected(false));
    socket.on('connect_error', e => { setConnected(false); if (e.message === 'Authentication failed') logout(); });

    socket.on('presence:init', ({ online: ids }) => setOnline(new Set(ids)));
    socket.on('presence', ({ userId, online: isOnline }) => setOnline(prev => {
      const next = new Set(prev);
      if (isOnline) next.add(userId); else next.delete(userId);
      return next;
    }));
    socket.on('user:new', loadUsers);
    socket.on('plan:updated', ({ plan }) => {
      // Ignore updates caused by the current user.
      if (plan.updatedBy === myId) return;

      const names = {
        pending: 'created a shared plan',
        accepted: 'accepted a plan',
        declined: 'declined a plan',
        completed: 'completed a plan',
      };

      const action = names[plan.status] || 'updated a plan';
      const otherId = plan.createdBy === myId
        ? plan.sharedWith
        : plan.createdBy;

      const name = usersRef.current.find(u => u.id === otherId)?.name || 'Someone';
      setNotice(`${name} ${action}: ${plan.title}`);
    });



    socket.on('message:new', msg => {
      const mine = msg.sender === myId;
      const peerId = mine ? msg.recipient : msg.sender;
      if (!usersRef.current.some(u => u.id === peerId)) loadUsers();
      else setUsers(prev => prev.map(u => (u.id === peerId ? { ...u, lastMessage: { text: msg.text, createdAt: msg.createdAt, mine } } : u)));
      if (peerId === activeRef.current) setMessages(old => mergeMessages(old, [msg]));
      else if (!mine) setUnread(c => ({ ...c, [peerId]: (c[peerId] || 0) + 1 }));
      if (!mine) { clearTimeout(typingTimers.current[peerId]); setTypingFrom(t => ({ ...t, [peerId]: false })); }
    });

    socket.on('typing', ({ sender, typing }) => {
      clearTimeout(typingTimers.current[sender]);
      setTypingFrom(t => ({ ...t, [sender]: !!typing }));
      if (typing) typingTimers.current[sender] = setTimeout(() => setTypingFrom(t => ({ ...t, [sender]: false })), 4000);
    });

    return () => {
      cancelled = true;
      socket.disconnect();
      setCallSocket(null);
      socketRef.current = null;
      Object.values(typingTimers.current).forEach(clearTimeout);
      typingTimers.current = {};
    };
  }, [token, me?.id, failed, logout]);

  const openChat = useCallback(async id => {
    activeRef.current = id;
    setActiveId(id); setMessages([]); setHistoryLoading(true);
    setUnread(c => (c[id] ? { ...c, [id]: 0 } : c));
    try {
      const data = await request(`/messages/${id}`, token);
      if (activeRef.current === id) setMessages(old => mergeMessages(data.messages, old));
    } catch (e) { failed(e); }
    finally { if (activeRef.current === id) setHistoryLoading(false); }
  }, [token, failed]);

  const closeChat = useCallback(() => { activeRef.current = null; setActiveId(null); setMessages([]); }, []);

  const sendMessage = useCallback((recipient, text) => new Promise(resolve => {
    const socket = socketRef.current;
    if (!socket?.connected) { setNotice('You’re offline, so that message wasn’t sent. It will be here when you reconnect.'); return resolve(false); }
    socket.timeout(8000).emit('message:send', { recipient, text }, (err, res) => {
      if (err) setNotice('The server didn’t respond. Your message may not have been sent.');
      else if (res?.error) setNotice(res.error);
      resolve(!err && !res?.error);
    });
  }), []);

  const sendTyping = useCallback((recipient, typing) => socketRef.current?.emit('typing', { recipient, typing }), []);

  if (!session) {
    return <Auth theme={theme} onToggleTheme={toggleTheme} onAuth={data => { saveSession(data); setSession(data); }} />;
  }

  const active = users.find(u => u.id === activeId) || null;
  const othersOnline = users.filter(u => online.has(u.id)).length;

  return (
    <div className={`app ${active ? 'has-peer' : ''}`}>
      <Sidebar users={users} loaded={usersLoaded} online={online} unread={unread} typingFrom={typingFrom} activeId={activeId}
        me={session.user} theme={theme} onToggleTheme={toggleTheme} onOpen={openChat} onLogout={logout} />

      <main className="main">
        {!connected && <div className="conn" role="status"><WifiOff size={15} /> Connection lost. Trying to reconnect…</div>}

        {active ? (
          <Chat key={active.id} peer={active} me={session.user} token={token} socketRef={socketRef} onStartCall={(peerId, type) => setOutgoingCall({ peerId, type })} messages={messages} loading={historyLoading}
            online={online.has(active.id)} typing={!!typingFrom[active.id]} onBack={closeChat} onSend={sendMessage} onTyping={sendTyping} />
        ) : (
          <div className="welcome">
            <h2>{users.length === 0 && usersLoaded ? 'You’re the first one here' : 'Pick someone to talk to'}</h2>
            <p>
              {users.length === 0 && usersLoaded
                ? 'Create a second account in another browser and it will show up in your list right away.'
                : othersOnline > 0
                  ? `${othersOnline} ${othersOnline === 1 ? 'person is' : 'people are'} online right now. Choose a conversation from the list.`
                  : 'Choose a conversation from the list to start chatting.'}
            </p>
          </div>
        )}

        {notice && (
          <div className="toast" role="alert">
            <span>{notice}</span>
            <button onClick={() => setNotice('')} aria-label="Dismiss message"><X size={16} /></button>
          </div>
        )}
        <Call
          socketRef={socketRef}
          socket={callSocket}
          me={session.user}
          users={users}
          outgoing={outgoingCall}
          clearOutgoing={() => setOutgoingCall(null)}
        />
      </main>
    </div>
  );
}
