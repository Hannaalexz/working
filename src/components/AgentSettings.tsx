import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  Check,
  CheckCircle2,
  Eye,
  Pencil,
  ShieldAlert,
} from 'lucide-react';
import { apiRequestJson } from '../lib/firebase.ts';
import { actionLabels, formatAgentIntro, SPECIALISTS, type AgentProfile } from '../lib/agents.ts';
import { DetailModal, StatusBadge } from './ui/WorkspacePrimitives.tsx';

const AGENTS_UPDATED_EVENT = 'amu:agents-updated';

type Profile = AgentProfile & { assigned: boolean; intro?: string };

export function useAgents() {
  const [agents, setAgents] = useState<Profile[]>([]);
  const [agentError, setAgentError] = useState('');
  useEffect(() => {
    let active = true;
    const load = () => {
      apiRequestJson<Profile[]>('/api/agents', { method: 'GET' })
        .then((rows) => { if (active) setAgents(rows); })
        .catch(() => { if (active) setAgentError('Unable to load agents. Please refresh.'); });
    };
    load();
    window.addEventListener(AGENTS_UPDATED_EVENT, load);
    return () => {
      active = false;
      window.removeEventListener(AGENTS_UPDATED_EVENT, load);
    };
  }, []);
  return { agents, setAgents, agentError };
}

export function AgentSettings({ canEdit }: { canEdit: boolean }) {
  const { agents, setAgents, agentError } = useAgents();
  return (
    <AgentDirectory
      agents={agents}
      canEdit={canEdit}
      agentError={agentError}
      onUpdate={(updated) =>
        setAgents((prev) =>
          prev.map((p) =>
            p.key === updated.key
              ? { ...p, ...updated, intro: formatAgentIntro(updated.key, updated.name) }
              : p,
          ),
        )
      }
    />
  );
}

export function AgentDirectory({
  agents,
  canEdit,
  agentError,
  onUpdate,
}: {
  agents: Profile[];
  canEdit: boolean;
  agentError: string;
  onUpdate: (updated: AgentProfile) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');
  const [selectedKey, setSelectedKey] = useState<Profile['key'] | null>(null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<Profile | null>(null);

  const selected = agents.find((a) => a.key === selectedKey) ?? null;

  function openDetail(profile: Profile, startEditing = false) {
    setSelectedKey(profile.key);
    setEditing(canEdit && startEditing);
    setDraft(canEdit && startEditing ? { ...profile } : null);
    setError('');
    setSaved('');
  }

  function closeDetail() {
    setSelectedKey(null);
    setEditing(false);
    setDraft(null);
    setError('');
  }

  async function save() {
    if (!draft || busy) return;
    setBusy(true);
    setError('');
    try {
      const updated = await apiRequestJson<AgentProfile>('/api/agents/' + draft.key, {
        method: 'PUT',
        body: JSON.stringify({
          name: draft.name.trim(),
          enabled: draft.enabled,
          disabledTools: draft.disabledTools ?? [],
        }),
      });
      onUpdate(updated);
      window.dispatchEvent(new Event(AGENTS_UPDATED_EVENT));
      setEditing(false);
      setDraft(null);
      setSaved(`${updated.name} saved — introduction updated across Sales Assistant.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save agent.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-4">
      <div className="space-y-1 text-xs text-copy">
        <p>
          Each teammate has one clear job. If asked another teammate&apos;s question, they won&apos;t answer it—they&apos;ll redirect you to the right person by name.
          {canEdit && ' Names, intros, and enabled actions apply for everyone.'}
        </p>
      </div>

      {agentError && <p role="alert" className="text-xs text-danger">{agentError}</p>}
      {saved && <p role="status" className="text-xs font-medium text-success-dark">{saved}</p>}

      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {agents.map((profile) => {
          const spec = SPECIALISTS[profile.key];
          const disabledCount = profile.disabledTools?.length ?? 0;
          const activeToolCount = spec.tools.length - disabledCount;
          const statusTone = !profile.enabled ? 'neutral' : profile.assigned ? 'success' : 'warning';
          const statusLabel = !profile.enabled ? 'Off' : profile.assigned ? 'Available' : 'Unassigned';

          return (
            <article
              key={profile.key}
              className="flex flex-col justify-between gap-3 rounded-xl border border-line bg-surface p-4 text-xs shadow-xs"
            >
              <div className="space-y-2.5">
                <div className="flex items-start gap-3">
                  <span
                    aria-hidden="true"
                    className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-soft text-xl leading-none"
                  >
                    {spec.emoji}
                  </span>
                  <div className="min-w-0 flex-1">
                    <h3 className="break-words text-sm font-bold text-ink">{profile.name}</h3>
                    <p className="font-semibold text-brand">{spec.title}</p>
                  </div>
                  <StatusBadge tone={statusTone}>{statusLabel}</StatusBadge>
                </div>

                <p className="line-clamp-2 leading-relaxed text-copy">
                  {formatAgentIntro(profile.key, profile.name)}
                </p>

                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted">
                  <span>
                    Allowed: <strong className="text-ink">{spec.tools.length ? activeToolCount : 'Totals only'}</strong>
                  </span>
                  <span>·</span>
                  <span>
                    Restrictions: <strong className="text-ink">{spec.restrictions.length}</strong>
                  </span>
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 border-t border-mist pt-3">
                <button
                  type="button"
                  onClick={() => openDetail(profile, false)}
                  aria-label={`View ${profile.name} details`}
                  title="View allowed actions & restrictions"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-edge bg-surface text-copy transition-colors hover:border-brand hover:bg-brand-soft hover:text-brand"
                >
                  <Eye className="h-4 w-4" />
                </button>
                {canEdit && (
                  <button
                    type="button"
                    onClick={() => openDetail(profile, true)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-edge bg-surface px-2.5 py-1.5 text-xs font-semibold text-brand transition-colors hover:bg-brand-soft"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                    Edit agent
                  </button>
                )}
              </div>
            </article>
          );
        })}
      </div>

      {selected && (() => {
        const spec = SPECIALISTS[selected.key];
        const liveProfile = editing && draft ? draft : selected;
        const liveName = liveProfile.name.trim() || selected.name;
        const liveIntro = formatAgentIntro(selected.key, liveName);
        const disabledTools = liveProfile.disabledTools ?? [];
        const otherTeammates = agents.filter((a) => a.key !== selected.key);

        return (
          <DetailModal
            title={liveName}
            subtitle={spec.title}
            icon={<span aria-hidden="true" className="text-xl leading-none">{spec.emoji}</span>}
            badges={
              <StatusBadge
                tone={!liveProfile.enabled ? 'neutral' : selected.assigned ? 'success' : 'warning'}
              >
                {!liveProfile.enabled ? 'Off' : selected.assigned ? 'Available' : 'Unassigned'}
              </StatusBadge>
            }
            onClose={closeDetail}
            footer={
              editing && draft ? (
                <>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setEditing(false);
                      setDraft(null);
                      setError('');
                    }}
                    className="rounded-lg border border-edge bg-surface px-3.5 py-1.5 text-xs font-medium text-copy hover:bg-mist disabled:opacity-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void save()}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-4 py-1.5 text-xs font-semibold text-white hover:bg-brand-dark disabled:opacity-50"
                  >
                    <Check className="h-3.5 w-3.5" />
                    {busy ? 'Saving…' : 'Save changes'}
                  </button>
                </>
              ) : (
                <>
                  {canEdit && (
                    <button
                      type="button"
                      onClick={() => {
                        setDraft({ ...selected });
                        setEditing(true);
                        setError('');
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-4 py-1.5 text-xs font-semibold text-white hover:bg-brand-dark"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                      Edit agent
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={closeDetail}
                    className="rounded-lg border border-edge bg-surface px-3.5 py-1.5 text-xs font-medium text-copy hover:bg-mist"
                  >
                    Close
                  </button>
                </>
              )
            }
          >
            <div className="space-y-5">
              {/* Introduction preview (auto-updates live as name changes) */}
              <div className="space-y-1.5 rounded-xl border border-brand-line bg-brand-soft/60 px-4 py-3.5">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-brand-dark">
                  Assistant Introduction
                </div>
                <p className="text-sm leading-relaxed text-ink">{liveIntro}</p>
                <p className="text-[11px] text-muted">
                  Updates automatically whenever you change this teammate&apos;s name.
                </p>
              </div>

              {/* Admin edit form */}
              {editing && draft && (
                <div className="space-y-4 rounded-xl border border-line bg-wash p-4">
                  <div className="grid gap-4 sm:grid-cols-2">
                    <label className="space-y-1 text-xs font-semibold text-ink">
                      Agent name
                      <input
                        required
                        maxLength={30}
                        value={draft.name}
                        onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                        className="w-full rounded-lg border border-edge bg-surface px-3 py-2 text-sm font-normal text-ink focus:border-brand focus:outline-none"
                      />
                    </label>
                    <div className="flex items-end pb-2">
                      <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-copy">
                        <input
                          type="checkbox"
                          checked={draft.enabled}
                          onChange={(e) => setDraft({ ...draft, enabled: e.target.checked })}
                        />
                        Enabled in Sales Assistant
                      </label>
                    </div>
                  </div>

                  {spec.tools.length > 0 && (
                    <fieldset className="space-y-2 border-t border-line pt-3">
                      <legend className="text-xs font-semibold text-ink">
                        Toggle allowed actions
                      </legend>
                      <div className="grid gap-2 sm:grid-cols-2">
                        {spec.tools.map((tool) => (
                          <label key={tool} className="flex cursor-pointer items-center gap-2 text-xs text-copy">
                            <input
                              type="checkbox"
                              disabled={!draft.enabled}
                              checked={!disabledTools.includes(tool)}
                              onChange={(e) =>
                                setDraft({
                                  ...draft,
                                  disabledTools: e.target.checked
                                    ? (draft.disabledTools ?? []).filter((name) => name !== tool)
                                    : [...(draft.disabledTools ?? []), tool],
                                })
                              }
                            />
                            {actionLabels[tool]}
                          </label>
                        ))}
                      </div>
                    </fieldset>
                  )}

                  {error && <p role="alert" className="text-xs text-danger">{error}</p>}
                </div>
              )}

              {/* Explicit Allowed vs Restrictions */}
              <div className="grid gap-4 md:grid-cols-2">
                <div className="space-y-3 rounded-xl border border-line bg-surface p-4">
                  <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-success-dark">
                    <CheckCircle2 className="h-4 w-4 text-success" />
                    Allowed (Can do)
                  </div>
                  <ul className="space-y-2 text-xs leading-relaxed text-copy">
                    {spec.allowedSummary.map((item) => (
                      <li key={item} className="flex items-start gap-2">
                        <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" />
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                  {spec.tools.length > 0 && (
                    <div className="border-t border-mist pt-3">
                      <div className="mb-1.5 text-[11px] font-semibold text-muted">
                        Active tools
                      </div>
                      <ul className="space-y-1 text-xs text-copy">
                        {selected.key === 'sales' && (
                          <li className="flex items-center gap-2">
                            <span className="h-1.5 w-1.5 rounded-full bg-success" />
                            Read sales totals and quotation status
                          </li>
                        )}
                        {spec.tools.map((tool) => {
                          const enabled = !disabledTools.includes(tool);
                          return (
                            <li
                              key={tool}
                              className={`flex items-center gap-2 ${enabled ? 'text-copy' : 'text-muted line-through'}`}
                            >
                              <span
                                className={`h-1.5 w-1.5 rounded-full ${enabled ? 'bg-success' : 'bg-edge'}`}
                              />
                              {actionLabels[tool]}
                              {!enabled && <span className="text-[11px] no-underline">(Disabled)</span>}
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  )}
                </div>

                <div className="space-y-3 rounded-xl border border-line bg-surface p-4">
                  <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-danger">
                    <ShieldAlert className="h-4 w-4 text-danger" />
                    Restrictions (Won&apos;t do)
                  </div>
                  <ul className="space-y-2 text-xs leading-relaxed text-copy">
                    {spec.restrictions.map((item) => (
                      <li key={item} className="flex items-start gap-2">
                        <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-danger" />
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                  <div className="border-t border-mist pt-3">
                    <div className="mb-1.5 text-[11px] font-semibold text-muted">
                      Redirects other topics to
                    </div>
                    <ul className="space-y-1.5 text-xs text-copy">
                      {otherTeammates.map((other) => (
                        <li key={other.key} className="flex items-center justify-between gap-2">
                          <span className="text-muted">{SPECIALISTS[other.key].title}</span>
                          <span className="inline-flex items-center gap-1 font-semibold text-ink">
                            <ArrowRight className="h-3 w-3 text-brand" />
                            <span aria-hidden="true">{SPECIALISTS[other.key].emoji}</span>
                            {other.name}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              </div>
            </div>
          </DetailModal>
        );
      })()}
    </section>
  );
}
