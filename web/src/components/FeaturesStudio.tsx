import { useEffect, useState } from 'react';
import {
  BarChart3,
  Crown,
  Flame,
  Leaf,
  MapPin,
  Plus,
  Sparkles,
  Tag,
  Users,
} from 'lucide-react';
import { api, CITIES } from '../lib/api';

type StudioTab = 'addresses' | 'nutrition' | 'taste' | 'group';

interface FeaturesStudioProps {
  token: string;
  onAddDish: (dishId: string) => void;
  showToast: (msg: string, error?: boolean) => void;
}

const fieldStyle: React.CSSProperties = {
  width: '100%',
  boxSizing: 'border-box',
  padding: '10px 12px',
  border: '1px solid var(--ink)',
  background: 'var(--paper, #fffaf5)',
  color: 'var(--ink)',
  fontFamily: 'inherit',
  fontSize: '0.92rem',
  outline: 'none',
};

const labelStyle: React.CSSProperties = {
  display: 'block',
  fontFamily: 'var(--font-mono)',
  fontSize: '0.7rem',
  fontWeight: 700,
  letterSpacing: '0.06em',
  textTransform: 'uppercase',
  color: 'var(--ink-soft)',
  marginBottom: 6,
};

const panelStyle: React.CSSProperties = {
  padding: 20,
  display: 'flex',
  flexDirection: 'column',
  gap: 14,
  minWidth: 0,
  overflow: 'hidden',
};

const disabledOpacity = (cond: boolean): React.CSSProperties =>
  cond ? { opacity: 0.48, cursor: 'not-allowed' } : {};

export function FeaturesStudio({ token, onAddDish, showToast }: FeaturesStudioProps) {
  const [tab, setTab] = useState<StudioTab>('addresses');
  const [busy, setBusy] = useState(false);

  // Batch 1 state
  const [addresses, setAddresses] = useState<any[]>([]);
  const [newLabel, setNewLabel] = useState('Office');
  const [newCity, setNewCity] = useState('Bengaluru');
  const [newAddress, setNewAddress] = useState('');
  const [membership, setMembership] = useState<any | null>(null);
  const [savings, setSavings] = useState<any | null>(null);
  const [cutleryOptOut, setCutleryOptOut] = useState(true);
  const [dropOff, setDropOff] = useState('LEAVE_AT_DOOR');

  // Batch 2 state
  const [minProt, setMinProt] = useState('20');
  const [maxCal, setMaxCal] = useState('650');
  const [nutResults, setNutResults] = useState<any[]>([]);
  const [weatherOverride, setWeatherOverride] = useState('');
  const [mood, setMood] = useState('');
  const [contextPicks, setContextPicks] = useState<any[]>([]);
  const [collections, setCollections] = useState<any[]>([]);

  // Batch 3 state
  const [taste, setTaste] = useState<any | null>(null);
  const [cuisinesInput, setCuisinesInput] = useState('South Indian, North Indian');
  const [maxSpice, setMaxSpice] = useState('3');
  const [analytics, setAnalytics] = useState<any | null>(null);
  const [reviews, setReviews] = useState<any[]>([]);
  const [reviewOrderId, setReviewOrderId] = useState('');
  const [reviewRating, setReviewRating] = useState('5');
  const [reviewText, setReviewText] = useState('');

  // Batch 4 state
  const [rooms, setRooms] = useState<any[]>([]);
  const [roomTitle, setRoomTitle] = useState('Friday Team Lunch');
  const [activeRoomCode, setActiveRoomCode] = useState('');
  const [friendName, setFriendName] = useState('Ananya');
  const [dishIdInput, setDishIdInput] = useState('D0001');
  const [splitMode, setSplitMode] = useState<'EVEN' | 'ITEMIZED'>('EVEN');
  const [splitResult, setSplitResult] = useState<any | null>(null);
  const [coupons, setCoupons] = useState<any[]>([]);
  const [couponCode, setCouponCode] = useState('FLAT100');
  const [couponSub, setCouponSub] = useState('550');
  const [couponPreview, setCouponPreview] = useState<any | null>(null);

  const loadTab = async (target: StudioTab) => {
    if (!token) return;
    setBusy(true);
    try {
      if (target === 'addresses') {
        const [addrRes, memRes, savRes] = await Promise.all([
          api.listAddresses(token).catch(() => ({ addresses: [] })),
          api.getMembership(token).catch(() => null),
          api.getMembershipSavings(token).catch(() => null),
        ]);
        setAddresses(addrRes?.addresses ?? []);
        setMembership(memRes);
        setSavings(savRes);
      } else if (target === 'nutrition') {
        const [nutRes, colRes] = await Promise.all([
          api
            .searchNutrition(token, {
              min_protein_g: Number(minProt) || 20,
              max_calories: Number(maxCal) || 650,
              limit: 6,
            })
            .catch(() => ({ dishes: [] })),
          api.getCollections(token).catch(() => ({ collections: [] })),
        ]);
        setNutResults(nutRes?.dishes ?? nutRes?.results ?? []);
        setCollections(colRes?.collections ?? []);
      } else if (target === 'taste') {
        const [tRes, aRes, rRes] = await Promise.all([
          api.getTasteMemory(token).catch(() => null),
          api.getOrderAnalytics(token).catch(() => null),
          api.listReviews(token).catch(() => ({ reviews: [] })),
        ]);
        setTaste(tRes?.taste_memory ?? tRes);
        setAnalytics(aRes);
        setReviews(rRes?.reviews ?? []);
      } else if (target === 'group') {
        const [rmRes, cpRes] = await Promise.all([
          api.listGroupRooms(token).catch(() => ({ rooms: [] })),
          api.listCoupons(token).catch(() => ({ coupons: [] })),
        ]);
        const list = rmRes?.rooms ?? [];
        setRooms(list);
        if (list[0]?.code && !activeRoomCode) setActiveRoomCode(list[0].code);
        setCoupons(cpRes?.coupons ?? []);
      }
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    void loadTab(tab);
  }, [tab, token]);

  const activePlan = membership?.plan_id ?? membership?.plan ?? 'FREE';

  return (
    <main className="view-shell" style={{ maxWidth: 1180, width: '100%', boxSizing: 'border-box' }}>
      <div className="ed-section-head" style={{ marginBottom: 14 }}>
        <h2>Genie Studio</h2>
        <span className="tag-mono green">BATCHES 1–4 LIVE</span>
      </div>

      <div className="cuisine-tab-row" style={{ marginBottom: 18, flexWrap: 'wrap' }}>
        <button type="button" className={`cuisine-tab ${tab === 'addresses' ? 'active' : ''}`} onClick={() => setTab('addresses')}>
          <MapPin size={13} style={{ verticalAlign: -2, marginRight: 5 }} /> Addresses &amp; One
        </button>
        <button type="button" className={`cuisine-tab ${tab === 'nutrition' ? 'active' : ''}`} onClick={() => setTab('nutrition')}>
          <Flame size={13} style={{ verticalAlign: -2, marginRight: 5 }} /> Nutrition &amp; Picks
        </button>
        <button type="button" className={`cuisine-tab ${tab === 'taste' ? 'active' : ''}`} onClick={() => setTab('taste')}>
          <BarChart3 size={13} style={{ verticalAlign: -2, marginRight: 5 }} /> Taste &amp; Analytics
        </button>
        <button type="button" className={`cuisine-tab ${tab === 'group' ? 'active' : ''}`} onClick={() => setTab('group')}>
          <Users size={13} style={{ verticalAlign: -2, marginRight: 5 }} /> Group &amp; Coupons
        </button>
      </div>

      {/* ==================== BATCH 1 ==================== */}
      {tab === 'addresses' && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 16 }}>
          <section className="ed-panel" style={panelStyle}>
            <div className="flex-between">
              <strong style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <MapPin size={16} /> Saved Addresses
              </strong>
              <span className="tag-mono">{addresses.length} SAVED</span>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              <div style={{ minWidth: 0 }}>
                <label style={labelStyle}>Label</label>
                <input style={fieldStyle} value={newLabel} onChange={(e) => setNewLabel(e.target.value)} />
              </div>
              <div style={{ minWidth: 0 }}>
                <label style={labelStyle}>City</label>
                <select style={fieldStyle} value={newCity} onChange={(e) => setNewCity(e.target.value)}>
                  {CITIES.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label style={labelStyle}>Address</label>
              <input
                style={fieldStyle}
                value={newAddress}
                onChange={(e) => setNewAddress(e.target.value)}
                placeholder="100 Feet Rd, Indiranagar"
              />
            </div>

            <button
              type="button"
              className="pill-red pill-sm"
              style={{ width: '100%', justifyContent: 'center', padding: '11px 16px', ...disabledOpacity(busy || !newAddress.trim()) }}
              disabled={busy || !newAddress.trim()}
              onClick={async () => {
                try {
                  await api.createAddress(token, { label: newLabel, city: newCity, address: newAddress, set_active: true });
                  setNewAddress('');
                  showToast('Saved and activated address');
                  void loadTab('addresses');
                } catch (e) {
                  showToast(e instanceof Error ? e.message : 'Failed', true);
                }
              }}
            >
              <Plus size={14} /> Save &amp; Set Active
            </button>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 2 }}>
              {addresses.length === 0 ? (
                <div style={{ color: 'var(--ink-soft)', fontSize: '0.88rem' }}>No saved addresses yet.</div>
              ) : (
                addresses.map((a: any) => (
                  <div
                    key={a.id}
                    className="flex-between"
                    style={{
                      padding: '10px 12px',
                      border: '1px solid var(--line)',
                      background: 'var(--paper, #fffaf5)',
                      gap: 10,
                    }}
                  >
                    <div style={{ minWidth: 0 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <strong>{a.label}</strong>
                        <span className="tag-mono">{a.city}</span>
                      </div>
                      <div style={{ fontSize: '0.82rem', color: 'var(--ink-soft)', marginTop: 2, overflowWrap: 'anywhere' }}>
                        {a.address}
                      </div>
                    </div>
                    <button
                      type="button"
                      className="pill-outline pill-sm"
                      style={{ flexShrink: 0 }}
                      onClick={async () => {
                        await api.activateAddress(token, a.id);
                        showToast(`Activated ${a.label}`);
                        void loadTab('addresses');
                      }}
                    >
                      Use
                    </button>
                  </div>
                ))
              )}
            </div>
          </section>

          <section className="ed-panel" style={panelStyle}>
            <div className="flex-between">
              <strong style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <Crown size={16} /> Twiggy One Simulator
              </strong>
              <span className="tag-mono green">{activePlan}</span>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              <div style={{ padding: '10px 12px', border: '1px solid var(--line)' }}>
                <span style={labelStyle}>Savings</span>
                <strong style={{ fontSize: '1.15rem' }}>₹{savings?.total_savings_inr ?? savings?.total_savings ?? 0}</strong>
              </div>
              <div style={{ padding: '10px 12px', border: '1px solid var(--line)' }}>
                <span style={labelStyle}>Coins</span>
                <strong style={{ fontSize: '1.15rem' }}>{membership?.coins_balance ?? membership?.coins ?? 0}</strong>
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 8 }}>
              {(['FREE', 'ONE_LITE', 'ONE', 'ONE_BLCK'] as const).map((plan) => {
                const isSelected = activePlan === plan;
                return (
                  <button
                    key={plan}
                    type="button"
                    className={`${isSelected ? 'pill-ink' : 'pill-outline'} pill-sm`}
                    style={{ justifyContent: 'center', padding: '8px 6px', fontSize: '0.72rem', whiteSpace: 'nowrap' }}
                    onClick={async () => {
                      try {
                        await api.subscribeMembership(token, plan);
                        showToast(`Switched Twiggy One plan to ${plan}`);
                        void loadTab('addresses');
                      } catch (e) {
                        showToast(e instanceof Error ? e.message : 'Failed', true);
                      }
                    }}
                  >
                    {plan.replace('_', ' ')}
                  </button>
                );
              })}
            </div>

            <hr style={{ border: 0, borderTop: '1px solid var(--line)', margin: '2px 0' }} />

            <strong style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <Leaf size={15} /> Eco &amp; Delivery Prefs
            </strong>

            <div>
              <label style={labelStyle}>Drop-off Preset</label>
              <select style={fieldStyle} value={dropOff} onChange={(e) => setDropOff(e.target.value)}>
                <option value="HAND_TO_ME">Hand to me</option>
                <option value="LEAVE_AT_DOOR">Leave at door</option>
                <option value="LEAVE_WITH_SECURITY">Leave with security</option>
              </select>
            </div>

            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: '0.88rem', cursor: 'pointer' }}>
              <input type="checkbox" checked={cutleryOptOut} onChange={(e) => setCutleryOptOut(e.target.checked)} />
              Don&apos;t send disposable cutlery
            </label>

            <button
              type="button"
              className="pill-ink pill-sm"
              style={{ width: '100%', justifyContent: 'center', padding: '11px 16px' }}
              onClick={async () => {
                await api.updateEcoPreferences(token, 'active', { cutlery_opt_out: cutleryOptOut, drop_off_preset: dropOff });
                showToast('Updated active address delivery preferences');
              }}
            >
              Save Eco Prefs
            </button>
          </section>
        </div>
      )}

      {/* ==================== BATCH 2 ==================== */}
      {tab === 'nutrition' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <section className="ed-panel" style={panelStyle}>
            <div className="flex-between">
              <strong style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <Flame size={16} /> Macro &amp; Nutrition Search
              </strong>
              <span className="tag-mono">{nutResults.length} MATCHES</span>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr) auto', gap: 10, alignItems: 'end' }}>
              <div>
                <label style={labelStyle}>Min Protein (g)</label>
                <input style={fieldStyle} type="number" value={minProt} onChange={(e) => setMinProt(e.target.value)} />
              </div>
              <div>
                <label style={labelStyle}>Max Calories</label>
                <input style={fieldStyle} type="number" value={maxCal} onChange={(e) => setMaxCal(e.target.value)} />
              </div>
              <button
                type="button"
                className="pill-red pill-sm"
                style={{ height: 41, padding: '0 22px', whiteSpace: 'nowrap' }}
                onClick={() => loadTab('nutrition')}
              >
                Search
              </button>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: 12 }}>
              {nutResults.slice(0, 6).map((item: any) => {
                const d = item.dish ?? item;
                const m = item.nutrition ?? item.macros ?? d.nutrition ?? {};
                const kcal = m.calories ?? m.kcal ?? m.energy_kcal;
                const prot = m.protein_g ?? m.protein;
                return (
                  <article
                    key={d.id}
                    style={{
                      padding: 14,
                      border: '1px solid var(--ink)',
                      background: 'var(--paper, #fffaf5)',
                      display: 'flex',
                      flexDirection: 'column',
                      justifyContent: 'space-between',
                      gap: 10,
                    }}
                  >
                    <div>
                      <strong style={{ display: 'block', fontSize: '0.96rem' }}>{d.name}</strong>
                      <div style={{ fontSize: '0.82rem', color: 'var(--ink-soft)', marginTop: 4, fontFamily: 'var(--font-mono)' }}>
                        ₹{d.price} · {prot != null ? `${prot}g protein` : 'High protein'}{kcal != null ? ` · ${kcal} kcal` : ''}
                      </div>
                    </div>
                    <button
                      type="button"
                      className="pill-outline pill-sm"
                      style={{ width: '100%', justifyContent: 'center' }}
                      onClick={() => onAddDish(d.id)}
                    >
                      + Add {d.id}
                    </button>
                  </article>
                );
              })}
            </div>
          </section>

          <section className="ed-panel" style={panelStyle}>
            <div className="flex-between">
              <strong style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <Sparkles size={16} /> Weather &amp; IST Mood Picks
              </strong>
              <span className="tag-mono">{collections.length} COLLECTIONS</span>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr) auto', gap: 10, alignItems: 'end' }}>
              <div>
                <label style={labelStyle}>Weather</label>
                <select style={fieldStyle} value={weatherOverride} onChange={(e) => setWeatherOverride(e.target.value)}>
                  <option value="">Live</option>
                  <option value="RAINY">Rainy</option>
                  <option value="HOT">Hot</option>
                  <option value="CHILLY">Chilly</option>
                </select>
              </div>
              <div>
                <label style={labelStyle}>Mood</label>
                <select style={fieldStyle} value={mood} onChange={(e) => setMood(e.target.value)}>
                  <option value="">Any</option>
                  <option value="comfort">Comfort</option>
                  <option value="light">Light</option>
                  <option value="high_protein">High Protein</option>
                  <option value="quick">Quick</option>
                </select>
              </div>
              <button
                type="button"
                className="pill-ink pill-sm"
                style={{ height: 41, padding: '0 22px', whiteSpace: 'nowrap' }}
                onClick={async () => {
                  const res = await api.getContextRecommendations(token, {
                    weather_override: weatherOverride || undefined,
                    mood: mood || undefined,
                    limit: 6,
                  });
                  setContextPicks(res?.recommendations ?? res?.dishes ?? []);
                }}
              >
                Load Picks
              </button>
            </div>

            {contextPicks.length > 0 && (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: 12 }}>
                {contextPicks.map((p: any, idx: number) => {
                  const d = p.dish ?? p;
                  return (
                    <article
                      key={d.id ?? idx}
                      style={{
                        padding: 14,
                        border: '1px solid var(--ink)',
                        background: 'var(--paper, #fffaf5)',
                        display: 'flex',
                        flexDirection: 'column',
                        justifyContent: 'space-between',
                        gap: 8,
                      }}
                    >
                      <div>
                        <strong>{d.name}</strong>
                        <div style={{ fontSize: '0.82rem', color: 'var(--ink-soft)', marginTop: 4, fontFamily: 'var(--font-mono)' }}>
                          ₹{d.price} · Score {p.score ?? '—'}
                        </div>
                      </div>
                      <button
                        type="button"
                        className="pill-outline pill-sm"
                        style={{ width: '100%', justifyContent: 'center' }}
                        onClick={() => onAddDish(d.id)}
                      >
                        + Add
                      </button>
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      )}

      {/* ==================== BATCH 3 ==================== */}
      {tab === 'taste' && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 16 }}>
          <section className="ed-panel" style={panelStyle}>
            <strong>Taste Memory Profile</strong>
            <div>
              <label style={labelStyle}>Liked Cuisines (Comma-Separated)</label>
              <input style={fieldStyle} value={cuisinesInput} onChange={(e) => setCuisinesInput(e.target.value)} />
            </div>
            <div>
              <label style={labelStyle}>Max Spice (0–5)</label>
              <input style={fieldStyle} type="number" min={0} max={5} value={maxSpice} onChange={(e) => setMaxSpice(e.target.value)} />
            </div>
            <button
              type="button"
              className="pill-red pill-sm"
              style={{ width: '100%', justifyContent: 'center', padding: '11px 16px' }}
              onClick={async () => {
                const liked_cuisines = cuisinesInput.split(',').map((s) => s.trim()).filter(Boolean);
                await api.updateTasteMemory(token, { liked_cuisines, preferred_spice_max: Number(maxSpice) });
                showToast('Taste memory updated');
                void loadTab('taste');
              }}
            >
              Save Taste Memory
            </button>
            <div style={{ fontSize: '0.82rem', color: 'var(--ink-soft)', fontFamily: 'var(--font-mono)' }}>
              Active: {(taste?.liked_cuisines ?? []).join(', ') || 'None'} · Max spice {taste?.preferred_spice_max ?? 'Any'}
            </div>
          </section>

          <section className="ed-panel" style={panelStyle}>
            <strong>Order Review &amp; Sentiment</strong>
            <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 96px', gap: 10 }}>
              <div>
                <label style={labelStyle}>Order ID</label>
                <input
                  style={fieldStyle}
                  value={reviewOrderId}
                  onChange={(e) => setReviewOrderId(e.target.value)}
                  placeholder="ORD-..."
                />
              </div>
              <div>
                <label style={labelStyle}>Stars</label>
                <select style={fieldStyle} value={reviewRating} onChange={(e) => setReviewRating(e.target.value)}>
                  <option value="5">5 ★</option>
                  <option value="4">4 ★</option>
                  <option value="3">3 ★</option>
                  <option value="2">2 ★</option>
                  <option value="1">1 ★</option>
                </select>
              </div>
            </div>
            <div>
              <label style={labelStyle}>Review Text</label>
              <input
                style={fieldStyle}
                value={reviewText}
                onChange={(e) => setReviewText(e.target.value)}
                placeholder="Hot, fresh, and quick delivery!"
              />
            </div>
            <button
              type="button"
              className="pill-ink pill-sm"
              style={{ width: '100%', justifyContent: 'center', padding: '11px 16px', ...disabledOpacity(!reviewOrderId.trim()) }}
              disabled={!reviewOrderId.trim()}
              onClick={async () => {
                try {
                  const res = await api.submitOrderReview(token, reviewOrderId.trim(), {
                    rating: Number(reviewRating),
                    text: reviewText,
                  });
                  showToast(`Review saved · Sentiment: ${res?.review?.sentiment ?? res?.sentiment ?? 'analyzed'}`);
                  setReviewText('');
                  void loadTab('taste');
                } catch (e) {
                  showToast(e instanceof Error ? e.message : 'Review failed', true);
                }
              }}
            >
              Submit Review
            </button>
            <div style={{ fontSize: '0.82rem', color: 'var(--ink-soft)', fontFamily: 'var(--font-mono)' }}>
              {reviews.length} review(s) submitted
              {analytics ? ` · ${analytics.total_orders ?? 0} total orders · ₹${analytics.total_spend_inr ?? analytics.total_spend ?? 0} spent` : ''}
            </div>
          </section>
        </div>
      )}

      {/* ==================== BATCH 4 ==================== */}
      {tab === 'group' && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 16 }}>
          <section className="ed-panel" style={panelStyle}>
            <div className="flex-between">
              <strong style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <Users size={16} /> Group Order Carts
              </strong>
              <span className="tag-mono">{rooms.length} ROOM(S)</span>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) auto', gap: 10, alignItems: 'end' }}>
              <div>
                <label style={labelStyle}>Room Title</label>
                <input style={fieldStyle} value={roomTitle} onChange={(e) => setRoomTitle(e.target.value)} placeholder="Room title" />
              </div>
              <button
                type="button"
                className="pill-red pill-sm"
                style={{ height: 41, padding: '0 18px', whiteSpace: 'nowrap' }}
                onClick={async () => {
                  const res = await api.createGroupRoom(token, roomTitle);
                  const code = res?.room?.code;
                  if (code) {
                    setActiveRoomCode(code);
                    showToast(`Created room ${code}`);
                    void loadTab('group');
                  }
                }}
              >
                Create Room
              </button>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              <div>
                <label style={labelStyle}>Room Code</label>
                <input
                  style={fieldStyle}
                  value={activeRoomCode}
                  onChange={(e) => setActiveRoomCode(e.target.value.toUpperCase())}
                  placeholder="GRP-XXXXXX"
                />
              </div>
              <div>
                <label style={labelStyle}>Friend Name</label>
                <input style={fieldStyle} value={friendName} onChange={(e) => setFriendName(e.target.value)} />
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '110px 1fr 1fr', gap: 8, alignItems: 'center' }}>
              <input
                style={{ ...fieldStyle, padding: '8px 10px' }}
                value={dishIdInput}
                onChange={(e) => setDishIdInput(e.target.value.toUpperCase())}
                placeholder="D0001"
              />
              <button
                type="button"
                className="pill-outline pill-sm"
                style={{ justifyContent: 'center', height: 37, ...disabledOpacity(!activeRoomCode) }}
                disabled={!activeRoomCode}
                onClick={async () => {
                  await api.joinGroupRoom(token, activeRoomCode, friendName);
                  showToast(`${friendName} joined ${activeRoomCode}`);
                }}
              >
                Join Friend
              </button>
              <button
                type="button"
                className="pill-ink pill-sm"
                style={{ justifyContent: 'center', height: 37, ...disabledOpacity(!activeRoomCode) }}
                disabled={!activeRoomCode}
                onClick={async () => {
                  await api.addGroupRoomItem(token, activeRoomCode, {
                    participant_name: friendName,
                    dish_id: dishIdInput,
                    quantity: 1,
                  });
                  showToast(`Added ${dishIdInput} for ${friendName}`);
                  void loadTab('group');
                }}
              >
                + Add Dish
              </button>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) auto', gap: 10, alignItems: 'center' }}>
              <select
                style={{ ...fieldStyle, padding: '8px 10px' }}
                value={splitMode}
                onChange={(e) => setSplitMode(e.target.value as 'EVEN' | 'ITEMIZED')}
              >
                <option value="EVEN">Split Evenly</option>
                <option value="ITEMIZED">Split Itemized</option>
              </select>
              <button
                type="button"
                className="pill-red pill-sm"
                style={{ height: 38, padding: '0 22px', whiteSpace: 'nowrap', ...disabledOpacity(!activeRoomCode) }}
                disabled={!activeRoomCode}
                onClick={async () => {
                  const res = await api.splitGroupBill(token, activeRoomCode, splitMode);
                  setSplitResult(res);
                }}
              >
                Split Bill
              </button>
            </div>

            {splitResult && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, borderTop: '1px solid var(--line)', paddingTop: 10 }}>
                <div style={{ fontSize: '0.86rem', fontWeight: 700 }}>
                  Grand Total: ₹{splitResult.grand_total_inr} ({splitResult.mode})
                </div>
                {(splitResult.shares ?? []).map((s: any) => (
                  <div key={s.participant_name} className="flex-between" style={{ fontSize: '0.84rem' }}>
                    <span>{s.participant_name} ({s.share_pct}%)</span>
                    <strong>₹{s.total_owed_inr}</strong>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="ed-panel" style={panelStyle}>
            <div className="flex-between">
              <strong style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <Tag size={16} /> Coupon Simulator
              </strong>
              <span className="tag-mono">{coupons.length} CODES</span>
            </div>

            <div className="flex-wrap" style={{ gap: 6 }}>
              {coupons.map((c: any) => (
                <button
                  key={c.code}
                  type="button"
                  className={`tag-mono ${couponCode === c.code ? 'green' : ''}`}
                  style={{ cursor: 'pointer' }}
                  onClick={() => setCouponCode(c.code)}
                >
                  {c.code}
                </button>
              ))}
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr) auto', gap: 10, alignItems: 'end' }}>
              <div>
                <label style={labelStyle}>Code</label>
                <input
                  style={fieldStyle}
                  value={couponCode}
                  onChange={(e) => setCouponCode(e.target.value.toUpperCase())}
                />
              </div>
              <div>
                <label style={labelStyle}>Subtotal (₹)</label>
                <input
                  style={fieldStyle}
                  type="number"
                  value={couponSub}
                  onChange={(e) => setCouponSub(e.target.value)}
                />
              </div>
              <button
                type="button"
                className="pill-red pill-sm"
                style={{ height: 41, padding: '0 22px', whiteSpace: 'nowrap' }}
                onClick={async () => {
                  try {
                    setCouponPreview(await api.previewCoupon(token, couponCode, Number(couponSub) || undefined));
                  } catch (e) {
                    showToast(e instanceof Error ? e.message : 'Invalid coupon', true);
                  }
                }}
              >
                Preview
              </button>
            </div>

            {couponPreview && (
              <div
                style={{
                  padding: '12px 14px',
                  border: '1px solid var(--ink)',
                  background: 'var(--paper, #fffaf5)',
                  fontSize: '0.88rem',
                }}
              >
                {couponPreview.valid ? (
                  <>
                    <strong style={{ color: 'var(--red)' }}>Save ₹{couponPreview.discount_inr}</strong> with{' '}
                    <span className="tag-mono">{couponPreview.code}</span> · Est. total{' '}
                    <strong>₹{couponPreview.final_total_estimate_inr}</strong>
                  </>
                ) : (
                  <span>{couponPreview.reason}</span>
                )}
              </div>
            )}
          </section>
        </div>
      )}
    </main>
  );
}