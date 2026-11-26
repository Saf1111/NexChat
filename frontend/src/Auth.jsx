import { useState } from 'react';
import { Check, Eye, EyeOff, LoaderCircle, Moon, Sun } from 'lucide-react';
import { request } from './api.js';
import { Logo, TypingDots } from './ui.jsx';

export default function Auth({ onAuth, theme, onToggleTheme }) {
  const [mode, setMode] = useState('login');
  const [form, setForm] = useState({ name: '', email: '', password: '' });
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [otp, setOtp] = useState('');
  const [info, setInfo] = useState('');
  const register = mode === 'register';
  const set = key => e => setForm(f => ({ ...f, [key]: e.target.value }));

  function switchMode(next) { setMode(next); setError(''); setInfo(''); }

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const body = register ? form : { email: form.email, password: form.password };
      const result = await request(register ? '/auth/register' : '/auth/login', null, { method: 'POST', body: JSON.stringify(body) });
      if (result.verificationRequired) { setMode('verify'); setInfo(result.message || 'Check your email for the code.'); }
      else onAuth(result);
    } catch (e) {
      if (e.status === 403 && e.message.includes('verify')) { setMode('verify'); setInfo('Verify your email to continue.'); }
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function verify(e) {
    e.preventDefault(); setError(''); setBusy(true);
    try { onAuth(await request('/auth/verify-email', null, { method: 'POST', body: JSON.stringify({ email: form.email, code: otp }) })); }
    catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }

  async function resend() {
    setError(''); setInfo(''); setBusy(true);
    try { const r = await request('/auth/resend-otp', null, { method: 'POST', body: JSON.stringify({ email: form.email }) }); setInfo(r.message); }
    catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }

  return (
    <div className="auth">
      <aside className="auth-aside">
        <div className="brand"><Logo /><span>NexChat</span></div>
        <div className="auth-copy">
          <p className="auth-headline">Chat with anyone on your server, the moment you hit send.</p>
          <div className="demo" aria-hidden="true">
            <div className="demo-msg theirs" style={{ '--d': '.3s' }}>Did the new build go out?</div>
            <div className="demo-msg mine" style={{ '--d': '1.1s' }}>Just now. It’s live.</div>
            <div className="demo-msg theirs" style={{ '--d': '1.9s' }}><TypingDots /></div>
          </div>
        </div>
        <p className="auth-foot">Messages appear instantly, with no page refresh.</p>
      </aside>

      <main className="auth-main">
        <div className="auth-top">
          <div className="brand"><Logo size={32} /><span>NexChat</span></div>
          <button className="icon-btn" onClick={onToggleTheme} aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}>
            {theme === 'dark' ? <Sun size={19} /> : <Moon size={19} />}
          </button>
        </div>

        <div className="auth-body">
          <div className="auth-panel">
            {mode !== 'verify' && <div className="seg" role="tablist" aria-label="Sign in or create an account">
              <button role="tab" aria-selected={!register} className={!register ? 'on' : ''} onClick={() => switchMode('login')}>Sign in</button>
              <button role="tab" aria-selected={register} className={register ? 'on' : ''} onClick={() => switchMode('register')}>Create account</button>
            </div>}

            <h1>{mode === 'verify' ? 'Verify your email' : register ? 'Create your account' : 'Welcome back'}</h1>
            <p className="sub">{mode === 'verify' ? `Enter the code sent to ${form.email}` : register ? 'Pick a name and a password to get started.' : 'Sign in to pick up your conversations.'}</p>
            {mode === 'verify' ? (
              <form onSubmit={verify} className="form">
                <label className="field">Six-digit verification code
                  <input className="input" type="text" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required value={otp} onChange={e => setOtp(e.target.value.replace(/\D/g, '').slice(0,6))} placeholder="000000" />
                </label>
                {info && <p className="hint">{info}</p>}
                {error && <p className="alert" role="alert">{error}</p>}
                <button className="btn" disabled={busy || otp.length !== 6}>{busy ? 'Verifying…' : 'Verify email'}</button>
                <button className="btn" type="button" disabled={busy} onClick={resend}>Resend code</button>
                <button type="button" onClick={() => switchMode('login')}>Back to sign in</button>
              </form>
            ) : (
            <form onSubmit={submit} className="form">
              {register && (
                <label className="field">Full name
                  <input className="input" required minLength={2} maxLength={60} autoComplete="name" placeholder="Your name" value={form.name} onChange={set('name')} />
                </label>
              )}
              <label className="field">Email
                <input className="input" type="email" required autoComplete={register ? 'email' : 'username'} placeholder="you@example.com" value={form.email} onChange={set('email')} />
              </label>
              <label className="field">Password
                <span className="pw">
                  <input className="input" type={showPassword ? 'text' : 'password'} required minLength={register ? 10 : 1} maxLength={128}
                    autoComplete={register ? 'new-password' : 'current-password'} placeholder={register ? 'At least 10 characters' : 'Your password'}
                    value={form.password} onChange={set('password')} />
                  <button type="button" onClick={() => setShowPassword(s => !s)} aria-label={showPassword ? 'Hide password' : 'Show password'}>
                    {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                  </button>
                </span>
                {register && (
                  <span className={`hint ${form.password.length >= 10 ? 'ok' : ''}`}>
                    {form.password.length >= 10 && <Check size={14} />} Use at least 10 characters
                  </span>
                )}
              </label>

              {error && <p className="alert" role="alert">{error}</p>}

              <button className="btn" disabled={busy}>
                {busy && <LoaderCircle size={18} className="spin" />}
                {register ? 'Create account' : 'Sign in'}
              </button>
            </form>)}

            <p className="fineprint">Email verification required for new accounts. Use a unique password.</p>
          </div>
        </div>
      </main>
    </div>
  );
}
