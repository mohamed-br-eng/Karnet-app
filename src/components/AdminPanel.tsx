'use client';

import { useCallback, useEffect, useState } from 'react';
import { BrandMark } from './BrandMark';

type Gym = {
  id: string;
  name: string;
  ownerEmail: string;
  status: string;
  trialEndsAt: string;
  paidUntil: string | null;
  adminNote: string;
  lastSeenAt: string | null;
  createdAt: string;
  memberCount: number;
};

type Totals = { totalUsers: number; totalGyms: number; trial: number; active: number; suspended: number };
type Overview = { totals: Totals; gyms: Gym[]; signupsPerDay: { day: string; n: number }[] };
type Activity = { id: number; at: string; type: string; email: string | null; gymId: string | null; meta: Record<string, unknown> };

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, { credentials: 'same-origin', ...init });
  if (!r.ok) throw new Error(`${r.status}`);
  return r.json() as Promise<T>;
}

function StatusBadge({ status }: { status: string }) {
  const cls = status === 'active' ? 'adm-badge-ok' : status === 'suspended' ? 'adm-badge-err' : 'adm-badge-warn';
  return <span className={`adm-badge ${cls}`}>{status}</span>;
}

function GymRow({ g, onRefresh }: { g: Gym; onRefresh: () => void }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState(g.adminNote);

  async function patch(body: Record<string, unknown>) {
    setBusy(true);
    try {
      await api(`/api/admin/gyms/${g.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      onRefresh();
    } catch (e) {
      alert('Erreur: ' + (e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function toggleBan() {
    setBusy(true);
    try {
      const gym2 = await api<{ ownerId: string }>(`/api/admin/gyms/${g.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({}) });
    } catch {}
    setBusy(false);
  }

  return (
    <div className="adm-row">
      <div className="adm-row-head" onClick={() => setOpen(!open)} style={{ cursor: 'pointer' }}>
        <strong>{g.name || '(sans nom)'}</strong>
        <span style={{ opacity: 0.7 }}>{g.ownerEmail}</span>
        <StatusBadge status={g.status} />
        <span>{g.memberCount} membres</span>
        <span style={{ opacity: 0.5 }}>{new Date(g.createdAt).toLocaleDateString('fr')}</span>
      </div>
      {open && (
        <div className="adm-row-form">
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <label>Statut:
              <select value={g.status} onChange={(e) => patch({ status: e.target.value })} disabled={busy}>
                <option value="trial">trial</option>
                <option value="active">active</option>
                <option value="suspended">suspended</option>
              </select>
            </label>
            <label>Payé jusqu'au:
              <input type="date" defaultValue={g.paidUntil ?? ''} onBlur={(e) => { if (e.target.value !== (g.paidUntil ?? '')) patch({ paidUntil: e.target.value || null }); }} disabled={busy} />
            </label>
            <button disabled={busy} onClick={() => patch({ extendTrialDays: 30 })}>+30j essai</button>
          </div>
          <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
            <input style={{ flex: 1 }} placeholder="Note admin" value={note} onChange={(e) => setNote(e.target.value)} />
            <button disabled={busy} onClick={() => patch({ adminNote: note })}>Sauver note</button>
          </div>
          <div style={{ opacity: 0.6, fontSize: '0.85em', marginTop: 4 }}>
            Essai: {new Date(g.trialEndsAt).toLocaleDateString('fr')} | Vu: {g.lastSeenAt ? new Date(g.lastSeenAt).toLocaleDateString('fr') : 'jamais'}
          </div>
        </div>
      )}
    </div>
  );
}

export function AdminPanel() {
  const [data, setData] = useState<Overview | null>(null);
  const [activity, setActivity] = useState<Activity[]>([]);
  const [tab, setTab] = useState<'gyms' | 'activity'>('gyms');
  const [filter, setFilter] = useState('');

  const load = useCallback(() => {
    api<Overview>('/api/admin/overview').then(setData).catch(console.error);
  }, []);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (tab === 'activity') api<{ rows: Activity[] }>('/api/admin/activity').then((d) => setActivity(d.rows)).catch(console.error);
  }, [tab]);

  if (!data) return <div className="adm" style={{ padding: 32 }}>Chargement...</div>;

  const t = data.totals;
  const gyms = data.gyms.filter((g) => !filter || g.name.toLowerCase().includes(filter) || g.ownerEmail.toLowerCase().includes(filter) || g.status === filter);

  return (
    <div className="adm">
      <header style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '16px 0' }}>
        <BrandMark size={32} />
        <h1 style={{ margin: 0, fontSize: '1.3em' }}>Karni Admin</h1>
        <a href="/app" style={{ marginInlineStart: 'auto', fontSize: '0.9em' }}>Mon appli</a>
      </header>

      <div className="adm-kpis">
        <div className="kpi"><span className="kpi-n">{t.totalUsers}</span><span className="kpi-l">Utilisateurs</span></div>
        <div className="kpi"><span className="kpi-n">{t.totalGyms}</span><span className="kpi-l">Salles</span></div>
        <div className="kpi"><span className="kpi-n">{t.trial}</span><span className="kpi-l">Essai</span></div>
        <div className="kpi"><span className="kpi-n">{t.active}</span><span className="kpi-l">Actifs</span></div>
        <div className="kpi"><span className="kpi-n">{t.suspended}</span><span className="kpi-l">Bloqués</span></div>
      </div>

      {data.signupsPerDay.length > 0 && (
        <div className="adm-bars">
          {data.signupsPerDay.map((d) => (
            <div key={d.day} className="adm-bar" title={`${d.day}: ${d.n}`}>
              <div style={{ height: `${Math.min(d.n * 20, 100)}%` }} />
              <span>{d.n}</span>
            </div>
          ))}
        </div>
      )}

      <div className="tabs2" style={{ marginTop: 16 }}>
        <button onClick={() => setTab('gyms')} className={tab === 'gyms' ? 'on' : ''}>Salles</button>
        <button onClick={() => setTab('activity')} className={tab === 'activity' ? 'on' : ''}>Activité</button>
      </div>

      {tab === 'gyms' && (
        <>
          <input className="adm-filter" placeholder="Filtrer (nom, email, statut)" value={filter} onChange={(e) => setFilter(e.target.value.toLowerCase())} />
          {gyms.map((g) => <GymRow key={g.id} g={g} onRefresh={load} />)}
          {gyms.length === 0 && <p style={{ textAlign: 'center', opacity: 0.6 }}>Aucune salle.</p>}
        </>
      )}

      {tab === 'activity' && (
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', fontSize: '0.85em', borderCollapse: 'collapse' }}>
            <thead>
              <tr>
                <th style={{ textAlign: 'start' }}>Date</th>
                <th style={{ textAlign: 'start' }}>Type</th>
                <th style={{ textAlign: 'start' }}>Email</th>
                <th style={{ textAlign: 'start' }}>Détails</th>
              </tr>
            </thead>
            <tbody>
              {activity.map((a) => (
                <tr key={a.id} style={{ borderTop: '1px solid var(--border, #e5e7eb)' }}>
                  <td>{new Date(a.at).toLocaleString('fr')}</td>
                  <td><code>{a.type}</code></td>
                  <td>{a.email ?? '-'}</td>
                  <td style={{ maxWidth: 200, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{JSON.stringify(a.meta)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
