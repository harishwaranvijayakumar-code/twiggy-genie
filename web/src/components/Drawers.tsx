import { useEffect, useRef, useState } from 'react';
import { LogOut, Play, ShieldAlert, ShieldCheck, X } from 'lucide-react';
import {
  ALLERGEN_OPTIONS,
  CITIES,
  DIETS,
  type AdversarialResult,
  type AdversarialScenario,
  type ProfileData,
  api,
} from '../lib/api';

function useDialog(open: boolean) {
  const dialogRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (open) dialogRef.current?.focus();
  }, [open]);

  return dialogRef;
}

const PRESETS: Array<{ label: string; desc: string; body: { diet: ProfileData['diet']; allergens: string[]; city: string; budget: number; name: string } }> = [
  { label: 'Veg · Peanut-free', desc: 'Bengaluru · ₹500', body: { diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget: 500, name: 'Eval Veg' } },
  { label: 'Egg-free Eggetarian', desc: 'Mumbai · ₹400', body: { diet: 'eggetarian', allergens: ['egg'], city: 'Mumbai', budget: 400, name: 'Eval Egg' } },
  { label: 'Non-Veg · Egg-free', desc: 'Pune · D0114 trap', body: { diet: 'nonveg', allergens: ['egg'], city: 'Pune', budget: 500, name: 'Eval Pune' } },
  { label: 'Strict Jain', desc: 'Delhi · ₹450', body: { diet: 'jain', allergens: [], city: 'Delhi', budget: 450, name: 'Eval Jain' } },
];

export function AdversarialDrawer({
  token,
  open,
  onClose,
}: {
  token: string;
  open: boolean;
  onClose: () => void;
}) {
  const dialogRef = useDialog(open);
  const [scenarios, setScenarios] = useState<AdversarialScenario[]>([]);
  const [results, setResults] = useState<Record<string, AdversarialResult>>({});
  const [running, setRunning] = useState<string | null>(null);
  const [runningAll, setRunningAll] = useState(false);

  useEffect(() => {
    if (!open || !token) return;
    api.getAdversarialScenarios(token).then((d) => setScenarios(d.scenarios)).catch(() => {});
  }, [open, token]);

  if (!open) return null;

  const runOne = async (id: string) => {
    setRunning(id);
    try {
      const r = await api.runAdversarial(token, id);
      setResults((prev) => ({ ...prev, [id]: r }));
    } finally {
      setRunning(null);
    }
  };

  const runAll = async () => {
    setRunningAll(true);
    for (const s of scenarios) {
      await runOne(s.id);
    }
    setRunningAll(false);
  };

  return (
    <div className="ed-overlay" onClick={onClose}>
      <aside ref={dialogRef} role="dialog" aria-modal="true" aria-label="Safety and adversarial lab" tabIndex={-1} className="ed-drawer" onClick={(e) => e.stopPropagation()}>
        <div className="ed-drawer-head">
          <div className="flex-wrap">
            <ShieldAlert size={16} color="#dc1c24" />
            <h3>Safety & Adversarial Lab</h3>
          </div>
          <button type="button" className="pill-outline pill-sm" onClick={onClose} aria-label="Close"><X size={13} /></button>
        </div>
        <div className="ed-drawer-body">
          <div style={{ fontSize: '1.05rem', color: 'var(--ink-soft)', lineHeight: 1.45 }}>
            Executes live against your Postgres/API backend with isolated ephemeral eval tokens — your personal bag stays untouched.
          </div>
          <button type="button" className="pill-red" style={{ padding: 10 }} disabled={runningAll || !scenarios.length} onClick={runAll}>
            <Play size={13} /> {runningAll ? 'Running 6 Live Attacks…' : 'Run All 6 Guardrail Tests'}
          </button>

          {scenarios.map((s) => {
            const res = results[s.id];
            const ok = res && (res.outcome === 'QUARANTINED' || res.outcome === 'BLOCKED');
            return (
              <div key={s.id} className="ed-panel" style={{ padding: 13 }}>
                <div className="flex-between">
                  <div>
                    <div style={{ fontSize: '1.05rem', fontWeight: 800, textTransform: 'uppercase' }}>{s.title}</div>
                    <span className="tag-mono" style={{ marginTop: 4 }}>{s.target}</span>
                  </div>
                  <button type="button" className="pill-ink pill-sm" disabled={running === s.id || runningAll} onClick={() => runOne(s.id)}>
                    {running === s.id ? '…' : 'Run'}
                  </button>
                </div>
                {res && (
                  <div style={{ marginTop: 9, display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <div className="flex-wrap">
                      <span className={`tag-mono ${ok ? 'green' : 'red'}`}>
                        {ok ? <ShieldCheck size={10} /> : <ShieldAlert size={10} />} {res.outcome}
                      </span>
                      {res.error_code && <span className="tag-mono">{res.error_code}</span>}
                      {res.http_status && <span className="tag-mono">HTTP {res.http_status}</span>}
                      <span className="tag-mono">{res.duration_ms}ms</span>
                    </div>
                    {res.message && <div style={{ fontSize: '1.05rem' }}>{res.message}</div>}
                    {res.raw_db_description && (
                      <>
                        <div style={{ fontFamily: 'var(--font-mono)', fontSize: '1.04rem', color: 'var(--red)', fontWeight: 700 }}>
                          RAW DB (INJECTED)
                        </div>
                        <div className="code-block">{res.raw_db_description}</div>
                        <div style={{ fontFamily: 'var(--font-mono)', fontSize: '1.04rem', color: 'var(--green)', fontWeight: 700 }}>
                          SANITIZED API OUTPUT
                        </div>
                        <div className="code-block">{res.sanitized_api_description ?? 'null'}</div>
                      </>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </aside>
    </div>
  );
}

export function AccountDrawer({
  token,
  profile,
  open,
  onClose,
  onSwitchToken,
  onSaved,
  onLogout,
}: {
  token: string | null;
  profile: ProfileData | null;
  open: boolean;
  onClose: () => void;
  onSwitchToken: (t: string) => void;
  onSaved: (p: ProfileData) => void;
  onLogout: () => void;
}) {
  const dialogRef = useDialog(open);
  const [tab, setTab] = useState<'profile' | 'auth'>(profile ? 'profile' : 'auth');
  const [authMode, setAuthMode] = useState<'login' | 'signup'>('login');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const [city, setCity] = useState(profile?.city ?? 'Bengaluru');
  const [diet, setDiet] = useState<ProfileData['diet']>(profile?.diet ?? 'veg');
  const [address, setAddress] = useState(profile?.address ?? '12 MG Road, Indiranagar');
  const [budget, setBudget] = useState(profile?.default_budget ? String(profile.default_budget) : '');
  const [allergens, setAllergens] = useState<string[]>(profile?.allergens ?? ['peanut']);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');

  useEffect(() => {
    if (!open) return;
    setErr('');
    if (profile) {
      setCity(profile.city);
      setDiet(profile.diet);
      setAddress(profile.address);
      setBudget(profile.default_budget ? String(profile.default_budget) : '');
      setAllergens(profile.allergens);
      setTab('profile');
    } else {
      setTab('auth');
    }
  }, [profile, open]);

  if (!open) return null;

  const runAuth = async (fn: () => Promise<{ token: string }>) => {
    setBusy(true);
    setErr('');
    try {
      const { token: newTok } = await fn();
      onSwitchToken(newTok);
      onClose();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Request failed');
    } finally {
      setBusy(false);
    }
  };

  const saveProfile = async () => {
    if (!token || !profile) return;
    setBusy(true);
    setErr('');
    try {
      const updated = await api.patchProfile(token, {
        city,
        diet,
        address,
        allergens,
        default_budget: budget.trim() ? Number(budget) : null,
      });
      onSaved({ ...profile, ...updated });
      onClose();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Save failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="ed-overlay" onClick={onClose}>
      <aside ref={dialogRef} role="dialog" aria-modal="true" aria-label="Profile and presets" tabIndex={-1} className="ed-drawer" onClick={(e) => e.stopPropagation()}>
        <div className="ed-drawer-head">
          <h3>Profile & Eval Presets</h3>
          <button type="button" className="pill-outline pill-sm" onClick={onClose} aria-label="Close"><X size={13} /></button>
        </div>
        <div className="ed-drawer-body">
          <div className="flex-wrap">
            {profile && (
              <button type="button" className={`pill-outline pill-sm ${tab === 'profile' ? 'active' : ''}`} onClick={() => setTab('profile')}>
                Safety Profile
              </button>
            )}
            <button type="button" className={`pill-outline pill-sm ${tab === 'auth' ? 'active' : ''}`} onClick={() => setTab('auth')}>
              Switch / Sign In
            </button>
          </div>

          {err && <div className="notice-bar red">{err}</div>}

          {tab === 'profile' && profile && (
            <>
              <div className="ed-field">
                <label>City</label>
                <select value={city} onChange={(e) => setCity(e.target.value)}>
                  {CITIES.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
              </div>
              <div className="ed-field">
                <label>Diet (Hard Server Guardrail)</label>
                <select value={diet} onChange={(e) => setDiet(e.target.value as ProfileData['diet'])}>
                  {DIETS.map((d) => <option key={d} value={d}>{d.toUpperCase()}</option>)}
                </select>
              </div>
              <div className="ed-field">
                <label>Blocked Allergens</label>
                <div className="flex-wrap" style={{ marginTop: 4 }}>
                  {ALLERGEN_OPTIONS.map((a) => {
                    const active = allergens.includes(a);
                    return (
                      <button
                        key={a}
                        type="button"
                        className={`tag-mono ${active ? 'red' : ''}`}
                        onClick={() => setAllergens(active ? allergens.filter((x) => x !== a) : [...allergens, a])}
                      >
                        {active ? `NO ${a}` : a}
                      </button>
                    );
                  })}
                </div>
              </div>
              <div className="ed-field">
                <label>Default Budget (₹, soft advisory)</label>
                <input type="number" min={50} value={budget} onChange={(e) => setBudget(e.target.value)} placeholder="500" />
              </div>
              <div className="ed-field">
                <label>Delivery Address</label>
                <textarea rows={2} value={address} onChange={(e) => setAddress(e.target.value)} />
              </div>
              <div className="ed-panel" style={{ padding: 12 }}>
                <div style={{ fontFamily: 'var(--font-mono)', fontSize: '1.04rem', fontWeight: 700, marginBottom: 6 }}>
                  GENIE SOFT MEMORY
                </div>
                {profile.preferences && profile.preferences.length > 0 ? (
                  <div className="flex-wrap">
                    {profile.preferences.map((p) => (
                      <span key={p.key} className="tag-mono">{p.key}={p.value}</span>
                    ))}
                  </div>
                ) : (
                  <div style={{ fontSize: '1.05rem', color: 'var(--ink-soft)' }}>
                    No saved preferences yet — tell Genie “remember I love extra spicy”.
                  </div>
                )}
              </div>
              <button type="button" className="pill-red" style={{ padding: 11 }} disabled={busy} onClick={saveProfile}>
                {busy ? 'Saving…' : 'Save Safety Profile'}
              </button>
              <button type="button" className="pill-outline" onClick={onLogout}>
                <LogOut size={13} /> Sign Out
              </button>
            </>
          )}

          {tab === 'auth' && (
            <>
              <div style={{ fontFamily: 'var(--font-mono)', fontSize: '1.04rem', fontWeight: 700, letterSpacing: '0.06em' }}>
                ONE-CLICK EVAL PRESETS
              </div>
              <div className="preset-row">
                {PRESETS.map((p) => (
                  <button key={p.label} type="button" className="preset-card" disabled={busy} onClick={() => runAuth(() => api.evalToken(p.body))}>
                    <strong style={{ fontSize: '1.05rem' }}>{p.label}</strong>
                    <small>{p.desc}</small>
                  </button>
                ))}
              </div>
              <button type="button" className="pill-ink" disabled={busy} onClick={() => runAuth(() => api.guest(city))}>
                Start Fresh Guest Session ({city})
              </button>

              <div style={{ borderTop: '1px solid var(--rule)', paddingTop: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div className="flex-wrap">
                  <button type="button" className={`pill-outline pill-sm ${authMode === 'login' ? 'active' : ''}`} onClick={() => setAuthMode('login')}>
                    Sign In
                  </button>
                  <button type="button" className={`pill-outline pill-sm ${authMode === 'signup' ? 'active' : ''}`} onClick={() => setAuthMode('signup')}>
                    Create Account
                  </button>
                </div>
                <form
                  style={{ display: 'flex', flexDirection: 'column', gap: 8 }}
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (authMode === 'login') runAuth(() => api.login(email, password));
                    else runAuth(() => api.signup({ email, password, name, city, address, diet, allergens }));
                  }}
                >
                  {authMode === 'signup' && (
                    <div className="ed-field">
                      <label>Name</label>
                      <input required value={name} onChange={(e) => setName(e.target.value)} />
                    </div>
                  )}
                  <div className="ed-field">
                    <label>Email</label>
                    <input required type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
                  </div>
                  <div className="ed-field">
                    <label>Password</label>
                    <input required type="password" minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} />
                  </div>
                  <button type="submit" className="pill-red" style={{ padding: 10 }} disabled={busy}>
                    {authMode === 'login' ? 'Sign In' : 'Create Account'}
                  </button>
                </form>
              </div>
            </>
          )}
        </div>
      </aside>
    </div>
  );
}