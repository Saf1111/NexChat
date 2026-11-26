import { useCallback, useEffect, useState } from 'react';
import { request } from './api.js';

export default function LifeSync({ peer, me, token, socketRef }) {
  const [plans, setPlans] = useState([]);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [dueAt, setDueAt] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const loadPlans = useCallback(async () => {
    try {
      setLoading(true);
      const data = await request('/plans', token);
      setPlans(data.plans.filter(p =>
        (p.createdBy === me.id && p.sharedWith === peer.id) ||
        (p.createdBy === peer.id && p.sharedWith === me.id)
      ));
      setError('');
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, [token, me.id, peer.id]);

  useEffect(() => {
    loadPlans();
  }, [loadPlans]);

  useEffect(() => {
    const socket = socketRef.current;
    if (!socket) return;

    const refreshOnUpdate = ({ plan }) => {
      const belongsToConversation =
        (plan.createdBy === me.id && plan.sharedWith === peer.id) ||
        (plan.createdBy === peer.id && plan.sharedWith === me.id);

      if (belongsToConversation) {
        loadPlans();
        setMessage('Shared plans updated!');
      }
    };

    socket.on('plan:updated', refreshOnUpdate);
    socket.on('connect', loadPlans);

    return () => {
      socket.off('plan:updated', refreshOnUpdate);
      socket.off('connect', loadPlans);
    };
  }, [socketRef, me.id, peer.id, loadPlans]);

  async function createPlan(e) {
    e.preventDefault();
    setError('');
    setMessage('');

    if (!dueAt || !Number.isFinite(new Date(dueAt).getTime())) {
      setError('Choose a valid date and time.');
      return;
    }

    try {
      setBusy(true);
      await request('/plans', token, {
        method: 'POST',
        body: JSON.stringify({
          title: title.trim(),
          description: description.trim(),
          sharedWith: peer.id,
          dueAt: new Date(dueAt).toISOString(),
        }),
      });

      setTitle('');
      setDescription('');
      setDueAt('');
      setMessage('Shared plan invitation sent!');
      await loadPlans();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function updatePlan(id, action) {
    setError('');
    setMessage('');

    try {
      setBusy(true);
      await request(`/plans/${id}/${action}`, token, {
        method: 'PATCH',
      });
      setMessage(`Plan ${action} successful.`);
      await loadPlans();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="lifesync">
      <div className="lifesync-heading">
        <div>
          <h3>LifeSync</h3>
          <p>Make plans together with {peer.name}</p>
        </div>
        <button type="button" onClick={loadPlans} disabled={loading}>
          Refresh
        </button>
      </div>

      <form className="lifesync-form" onSubmit={createPlan}>
        <label htmlFor="plan-title">Plan title</label>
        <input
          id="plan-title"
          required
          maxLength={120}
          value={title}
          onChange={e => setTitle(e.target.value)}
          placeholder="Example: Project meeting"
        />

        <label htmlFor="plan-description">Description (optional)</label>
        <textarea
          id="plan-description"
          maxLength={1000}
          rows={2}
          value={description}
          onChange={e => setDescription(e.target.value)}
          placeholder="Add details about the plan..."
        />

        <label htmlFor="plan-due">Date and time</label>
        <input
          id="plan-due"
          type="datetime-local"
          required
          value={dueAt}
          onChange={e => setDueAt(e.target.value)}
        />

        <button className="lifesync-primary" disabled={busy} type="submit">
          {busy ? 'Please wait...' : 'Create Shared Plan'}
        </button>
      </form>

      {error && <p className="lifesync-error" role="alert">{error}</p>}
      {message && <p className="lifesync-success" role="status">{message}</p>}

      <h4>Shared plans</h4>
      {loading && <p>Loading plans...</p>}

      {!loading && plans.length === 0 && (
        <p className="lifesync-empty">
          No shared plans yet. Create your first plan!
        </p>
      )}

      <div className="lifesync-list">
        {plans.map(plan => {
          const invitedMe = plan.sharedWith === me.id;
          const participant = invitedMe ||
            plan.createdBy === me.id;

          return (
            <article className="lifesync-card" key={plan.id}>
              <div className="lifesync-card-top">
                <strong>{plan.title}</strong>
                <span className={`lifesync-status status-${plan.status}`}>
                  {plan.status}
                </span>
              </div>

              {plan.description && <p>{plan.description}</p>}

              <small>
                {new Date(plan.dueAt).toLocaleString()}
              </small>

              <small>
                {invitedMe ? `Invited by ${peer.name}` :
                  `Shared with ${peer.name}`}
              </small>

              {plan.status === 'pending' && invitedMe && (
                <div className="lifesync-actions">
                  <button
                    disabled={busy}
                    onClick={() => updatePlan(plan.id, 'accept')}
                  >
                    Accept
                  </button>
                  <button
                    disabled={busy}
                    onClick={() => updatePlan(plan.id, 'decline')}
                  >
                    Decline
                  </button>
                </div>
              )}

              {plan.status === 'accepted' && participant && (
                <div className="lifesync-actions">
                  <button
                    disabled={busy}
                    onClick={() => updatePlan(plan.id, 'complete')}
                  >
                    Mark Completed
                  </button>
                </div>
              )}
            </article>
          );
        })}
      </div>
    </section>
  );
}
