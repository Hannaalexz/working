import React, { useEffect, useState } from 'react';
import { Bot, Check } from 'lucide-react';
import { apiRequestJson } from '../lib/firebase.ts';
import { actionLabels, SPECIALISTS, type AgentProfile } from '../lib/agents.ts';

type Profile = AgentProfile & { assigned: boolean };
export function useAgents() {
  const [agents, setAgents] = useState<Profile[]>([]);
  const [agentError, setAgentError] = useState('');
  useEffect(() => {
    let active = true;
    apiRequestJson<Profile[]>('/api/agents', { method: 'GET' })
      .then(rows => { if (active) setAgents(rows); })
      .catch(() => { if (active) setAgentError('Unable to load agents. Please refresh.'); });
    return () => { active = false; };
  }, []);
  return { agents, setAgents, agentError };
}

export function AgentSettings({ canEdit }: { canEdit: boolean }) {
  const {agents, setAgents, agentError} = useAgents();
  return <AgentDirectory agents={agents} canEdit={canEdit} agentError={agentError}
    onUpdate={updated => setAgents(prev => prev.map(p => p.key === updated.key ? {...p, ...updated} : p))} />;
}

export function AgentDirectory({agents, canEdit, agentError, onUpdate}: {
  agents: Profile[]; canEdit: boolean; agentError: string; onUpdate: (updated: AgentProfile) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');
  const [draft, setDraft] = useState<Profile | null>(null);

  async function save() {
    if (!draft || busy) return;
    setBusy(true);
    setError('');
    try {
      const updated = await apiRequestJson<AgentProfile>('/api/agents/' + draft.key, {
        method: 'PUT', body: JSON.stringify({ name: draft.name.trim(), enabled: draft.enabled, disabledTools: draft.disabledTools ?? [] }),
      });
      onUpdate(updated);
      setDraft(null);
      setSaved(updated.name + ' saved.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save agent.');
    } finally { setBusy(false); }
  }

  return <section className="space-y-3">
    <p className="text-xs text-copy">Choose a specialist in Ask AMU. Each handles only the tasks listed here.
      {canEdit && ' Names and availability apply to everyone. Manage access in Administration under Roles & Permissions.'}</p>
    {agentError && <p role="alert" className="text-xs text-danger">{agentError}</p>}
    {saved && <p role="status" className="text-xs text-success-dark">{saved}</p>}
    <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
      {agents.map(profile => {
        const spec = SPECIALISTS[profile.key];
        return <article key={profile.key} className="space-y-3 rounded-xl border border-line bg-surface p-4 text-xs">
          <div className="flex items-center gap-3">
            <span className="rounded-xl bg-brand-soft p-2 text-brand"><Bot className="h-5 w-5" /></span>
            <div className="min-w-0 flex-1"><h3 className="break-words text-sm font-bold text-ink">{profile.name}</h3>
              <p className="font-semibold text-brand">{spec.title}</p></div>
            <span className="text-muted">{!profile.enabled ? 'Off' : profile.assigned ? 'Available' : 'Unassigned'}</span>
          </div>
          <p className="leading-relaxed text-copy">{spec.scope}</p>
          {draft?.key !== profile.key && (spec.tools.length ? (
            <details>
              <summary className="cursor-pointer text-brand">Allowed actions</summary>
              <ul className="mt-2 space-y-1 text-copy">
                {profile.key === 'sales' && <li>Read sales totals and quotation status</li>}
                {spec.tools.filter(tool => !profile.disabledTools?.includes(tool)).map(tool => <li key={tool}>{actionLabels[tool]}</li>)}
              </ul>
            </details>
          ) : <p className="text-muted">No access to individual records</p>)}
          {canEdit && (draft?.key === profile.key ? <form className="space-y-3" onSubmit={e => {e.preventDefault(); void save();}}>
            <label className="block font-semibold text-ink">Agent name
              <input required maxLength={30} value={draft.name} onChange={e => setDraft({...draft, name:e.target.value})}
                className="mt-1 w-full rounded-lg border border-edge bg-surface px-3 py-2" /></label>
            <label className="flex items-center gap-2 text-copy">
              <input type="checkbox" checked={draft.enabled} onChange={e => setDraft({...draft, enabled:e.target.checked})} />Enabled in Ask AMU
            </label>
            {spec.tools.length > 0 && <fieldset className="space-y-2 text-copy">
              <legend className="mb-2 font-semibold text-ink">Allowed actions</legend>
              {spec.tools.map(tool => <label key={tool} className="flex items-center gap-2">
                <input type="checkbox" disabled={!draft.enabled} checked={!draft.disabledTools?.includes(tool)}
                  onChange={e => setDraft({...draft, disabledTools: e.target.checked
                    ? (draft.disabledTools ?? []).filter(name => name !== tool) : [...(draft.disabledTools ?? []), tool]})} />
                {actionLabels[tool]}
              </label>)}
            </fieldset>}
            {error && <p role="alert" className="text-danger">{error}</p>}
            <div className="flex gap-3">
              <button disabled={busy} className="flex items-center gap-1 rounded-lg bg-brand px-3 py-2 font-semibold text-white"><Check size={14}/>Save</button>
              <button disabled={busy} type="button" className="text-copy" onClick={() => setDraft(null)}>Cancel</button>
            </div>
          </form> : <button type="button" disabled={!!draft} onClick={() => {setDraft(profile);setSaved('');setError('');}}
            className="font-semibold text-brand disabled:opacity-50">Edit agent</button>)}
        </article>;
      })}
    </div>
  </section>;
}
