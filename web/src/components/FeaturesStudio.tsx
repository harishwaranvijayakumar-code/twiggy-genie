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
          api.searchNutrition(token, { min_protein_g: Number(minProt) || 20, max_calories: Number(maxCal) || 650, limit: 6 }).catch(() => ({ dishes: [] })),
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

  return (
    <main className="view-shell" style={{ maxWidth: 1180 }}>
      <div className="ed-section-head" style={{ marginBottom: 14 }}>
        <h2>Genie Studio</h2>
        <span className="tag-mono green">BATCHES 1–4 LIVE</span>
      </div>

      <div className="cuisine-tab-row" style={{ marginBottom: 18 }}>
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
          <section className="ed-panel" style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div className="flex-between">
              <strong style={{ display: 'flex', alignItems: 'center', gap: 6 }}><MapPin size={16} /> Saved Addresses</strong>
              <span className="tag-mono">{addresses.length} SAVED</span>
            </div>
            <div className="filter-grid" style={{ gridTemplateColumns: '1fr 1fr', marginBottom: 0 }}>
              <div className="filter-cell"><label>Label</label><input value={newLabel} onChange={(e) => setNewLabel(e.target.value)} /></div>
              <div className="filter-cell">
                <label>City</label>
                <select value={newCity} onChange={(e) => setNewCity(e.target.value)}>
                  {CITIES.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
              </div>
            </div>
            <div className="filter-cell">
              <label>Address</label>
              <input value={newAddress} onChange={(e) => setNewAddress(e.target.value)} placeholder="100 Feet Rd, Indiranagar" />
            </div>
            <button
              type="button"
              className="pill-red pill-sm"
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
              <Plus size={13} /> Save &amp; Set Active
            </button>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {addresses.length === 0 ? (
                <div style={{ color: 'var(--ink-soft)', fontSize: '0.88rem' }}>No saved addresses yet.</div>
              ) : (
                addresses.map((a: any) => (
                  <div key={a.id} className="flex-between" style={{ padding: '8px 10px', border: '1px solid var(--line)', borderRadius: 8 }}>
                    <div>
                      <strong>{a.label}</strong> <span className="tag-mono">{a.city}</span>
                      <div style={{ fontSize: '0.8rem', color: 'var(--ink-soft)' }}>{a.address}</div>
                    </div>
                    <button
                      type="button"
                      className="pill-outline pill-sm"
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

          <section className="ed-panel" style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div className="flex-between">
              <strong style={{ display: 'flex', alignItems: 'center', gap: 6 }}><Crown size={16} /> Twiggy One Simulator</strong>
              <span className="tag-mono green">{membership?.plan_id ?? membership?.plan ?? 'FREE'}</span>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
              <div className="v27-stat"><span>Savings</span><strong>₹{savings?.total_savings_inr ?? savings?.total_savings ?? 0}</strong></div>
              <div className="v27-stat"><span>Coins</span><strong>{membership?.coins_balance ?? membership?.coins ?? 0}</strong></div>
            </div>
            <div className="flex-wrap" style={{ gap: 8 }}>
              {(['FREE', 'ONE_LITE', 'ONE', 'ONE_BLCK'] as const).map((plan) => (
                <button
                  key={plan}
                  type="button"
                  className="pill-outline pill-sm"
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
              ))}
            </div>
            <hr style={{ border: 0, borderTop: '1px solid var(--line)', margin: '6px 0' }} />
            <strong style={{ display: 'flex', alignItems: 'center', gap: 6 }}><Leaf size={15} /> Eco &amp; Delivery Prefs</strong>
            <div className="filter-cell">
              <label>Drop-off Preset</label>
              <select value={dropOff} onChange={(e) => setDropOff(e.target.value)}>
                <option value="HAND_TO_ME">Hand to me</option>
                <option value="LEAVE_AT_DOOR">Leave at door</option>
                <option value="LEAVE_WITH_SECURITY">Leave with security</option>
              </select>
            </div>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: '0.88rem' }}>
              <input type="checkbox" checked={cutleryOptOut} onChange={(e) => setCutleryOptOut(e.target.checked)} />
              Don&apos;t send disposable cutlery
            </label>
            <button
              type="button"
              className="pill-ink pill-sm"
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
          <section className="ed-panel" style={{ padding: 18 }}>
            <div className="flex-between" style={{ marginBottom: 12 }}>
              <strong style={{ display: 'flex', alignItems: 'center', gap: 6 }}><Flame size={16} /> Macro &amp; Nutrition Search</strong>
              <span className="tag-mono">{nutResults.length} MATCHES</span>
            </div>
            <div className="filter-grid" style={{ gridTemplateColumns: '1fr 1fr auto', marginBottom: 12 }}>
              <div className="filter-cell"><label>Min Protein (g)</label><input type="number" value={minProt} onChange={(e) => setMinProt(e.target.value)} /></div>
              <div className="filter-cell"><label>Max Calories</label><input type="number" value={maxCal} onChange={(e) => setMaxCal(e.target.value)} /></div>
              <button type="button" className="pill-red pill-sm" style={{ alignSelf: 'end', height: 38 }} onClick={() => loadTab('nutrition')}>
                Search
              </button>
            </div>
            <div className="rest-grid-3">
              {nutResults.slice(0, 6).map((item: any) => {
                const d = item.dish ?? item;
                const m = item.nutrition ?? item.macros ?? d.nutrition ?? {};
                return (
                  <article key={d.id} className="ed-panel" style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <strong>{d.name}</strong>
                    <div style={{ fontSize: '0.8rem', color: 'var(--ink-soft)' }}>
                      ₹{d.price} · {m.protein_g ?? '—'}g protein · {m.calories ?? '—'} kcal
                    </div>
                    <button type="button" className="pill-outline pill-sm" onClick={() => onAddDish(d.id)}>
                      + Add {d.id}
                    </button>
                  </article>
                );
              })}
            </div>
          </section>

          <section className="ed-panel" style={{ padding: 18 }}>
            <div className="flex-between" style={{ marginBottom: 12 }}>
              <strong style={{ display: 'flex', alignItems: 'center', gap: 6 }}><Sparkles size={16} /> Weather &amp; IST Mood Picks</strong>
              <span className="tag-mono">{collections.length} COLLECTIONS</span>
            </div>
            <div className="filter-grid" style={{ gridTemplateColumns: '1fr 1fr auto', marginBottom: 12 }}>
              <div className="filter-cell">
                <label>Weather</label>
                <select value={weatherOverride} onChange={(e) => setWeatherOverride(e.target.value)}>
                  <option value="">Live</option><option value="RAINY">Rainy</option><option value="HOT">Hot</option><option value="CHILLY">Chilly</option>
                </select>
              </div>
              <div className="filter-cell">
                <label>Mood</label>
                <select value={mood} onChange={(e) => setMood(e.target.value)}>
                  <option value="">Any</option><option value="comfort">Comfort</option><option value="light">Light</option><option value="high_protein">High Protein</option><option value="quick">Quick</option>
                </select>
              </div>
              <button
                type="button"
                className="pill-ink pill-sm"
                style={{ alignSelf: 'end', height: 38 }}
                onClick={async () => {
                  const res = await api.getContextRecommendations(token, { weather_override: weatherOverride || undefined, mood: mood || undefined, limit: 6 });
                  setContextPicks(res?.recommendations ?? res?.dishes ?? []);
                }}
              >
                Load Picks
              </button>
            </div>
            {contextPicks.length > 0 && (
              <div className="rest-grid-3">
                {contextPicks.map((p: any, idx: number) => {
                  const d = p.dish ?? p;
                  return (
                    <article key={d.id ?? idx} className="ed-panel" style={{ padding: 12 }}>
                      <strong>{d.name}</strong>
                      <div style={{ fontSize: '0.8rem', color: 'var(--ink-soft)', margin: '4px 0 8px' }}>
                        ₹{d.price} · Score {p.score ?? '—'}
                      </div>
                      <button type="button" className="pill-outline pill-sm" onClick={() => onAddDish(d.id)}>+ Add</button>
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
          <section className="ed-panel" style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <strong>Taste Memory Profile</strong>
            <div className="filter-cell">
              <label>Liked Cuisines (comma-separated)</label>
              <input value={cuisinesInput} onChange={(e) => setCuisinesInput(e.target.value)} />
            </div>
            <div className="filter-cell">
              <label>Max Spice (0–5)</label>
              <input type="number" min={0} max={5} value={maxSpice} onChange={(e) => setMaxSpice(e.target.value)} />
            </div>
            <button
              type="button"
              className="pill-red pill-sm"
              onClick={async () => {
                const liked_cuisines = cuisinesInput.split(',').map((s) => s.trim()).filter(Boolean);
                await api.updateTasteMemory(token, { liked_cuisines, preferred_spice_max: Number(maxSpice) });
                showToast('Taste memory updated');
                void loadTab('taste');
              }}
            >
              Save Taste Memory
            </button>
            {taste && (
              <div style={{ fontSize: '0.82rem', color: 'var(--ink-soft)' }}>
                Active: {(taste.liked_cuisines ?? []).join(', ') || 'None'} · Max spice {taste.preferred_spice_max ?? 'Any'}
              </div>
            )}
          </section>

          <section className="ed-panel" style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <strong>Order Review &amp; Sentiment</strong>
            <div className="filter-grid" style={{ gridTemplateColumns: '1fr 90px', marginBottom: 0 }}>
              <div className="filter-cell"><label>Order ID</label><input value={reviewOrderId} onChange={(e) => setReviewOrderId(e.target.value)} placeholder="ORD-..." /></div>
              <div className="filter-cell">
                <label>Stars</label>
                <select value={reviewRating} onChange={(e) => setReviewRating(e.target.value)}>
                  <option value="5">5 ★</option><option value="4">4 ★</option><option value="3">3 ★</option><option value="2">2 ★</option><option value="1">1 ★</option>
                </select>
              </div>
            </div>
            <div className="filter-cell">
              <label>Review Text</label>
              <input value={reviewText} onChange={(e) => setReviewText(e.target.value)} placeholder="Hot, fresh, and quick delivery!" />
            </div>
            <button
              type="button"
              className="pill-ink pill-sm"
              disabled={!reviewOrderId.trim()}
              onClick={async () => {
                try {
                  const res = await api.submitOrderReview(token, reviewOrderId.trim(), { rating: Number(reviewRating), text: reviewText });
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
            <div style={{ fontSize: '0.82rem', color: 'var(--ink-soft)' }}>
              {reviews.length} review(s) submitted
              {analytics ? ` · ${analytics.total_orders ?? 0} total orders · ₹${analytics.total_spend_inr ?? analytics.total_spend ?? 0} spent` : ''}
            </div>
          </section>
        </div>
      )}

      {/* ==================== BATCH 4 ==================== */}
      {tab === 'group' && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 16 }}>
          <section className="ed-panel" style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div className="flex-between">
              <strong style={{ display: 'flex', alignItems: 'center', gap: 6 }}><Users size={16} /> Group Order Carts</strong>
              <span className="tag-mono">{rooms.length} ROOM(S)</span>
            </div>
            <div className="filter-grid" style={{ gridTemplateColumns: '1fr auto', marginBottom: 0 }}>
              <input value={roomTitle} onChange={(e) => setRoomTitle(e.target.value)} placeholder="Room title" />
              <button
                type="button"
                className="pill-red pill-sm"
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
            <div className="filter-grid" style={{ gridTemplateColumns: '1fr 1fr', marginBottom: 0 }}>
              <div className="filter-cell"><label>Room Code</label><input value={activeRoomCode} onChange={(e) => setActiveRoomCode(e.target.value.toUpperCase())} placeholder="GRP-XXXXXX" /></div>
              <div className="filter-cell"><label>Friend Name</label><input value={friendName} onChange={(e) => setFriendName(e.target.value)} /></div>
            </div>
            <div className="flex-wrap" style={{ gap: 8 }}>
              <input style={{ width: 110 }} value={dishIdInput} onChange={(e) => setDishIdInput(e.target.value.toUpperCase())} placeholder="D0001" />
              <button
                type="button"
                className="pill-outline pill-sm"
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
                disabled={!activeRoomCode}
                onClick={async () => {
                  await api.addGroupRoomItem(token, activeRoomCode, { participant_name: friendName, dish_id: dishIdInput, quantity: 1 });
                  showToast(`Added ${dishIdInput} for ${friendName}`);
                  void loadTab('group');
                }}
              >
                + Add Dish
              </button>
            </div>
            <div className="flex-wrap" style={{ gap: 8 }}>
              <select value={splitMode} onChange={(e) => setSplitMode(e.target.value as 'EVEN' | 'ITEMIZED')}>
                <option value="EVEN">Split Evenly</option>
                <option value="ITEMIZED">Split Itemized</option>
              </select>
              <button
                type="button"
                className="pill-red pill-sm"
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
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4, borderTop: '1px solid var(--line)', paddingTop: 10 }}>
                <div style={{ fontSize: '0.84rem', fontWeight: 700 }}>Grand Total: ₹{splitResult.grand_total_inr} ({splitResult.mode})</div>
                {(splitResult.shares ?? []).map((s: any) => (
                  <div key={s.participant_name} className="flex-between" style={{ fontSize: '0.84rem' }}>
                    <span>{s.participant_name} ({s.share_pct}%)</span>
                    <strong>₹{s.total_owed_inr}</strong>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="ed-panel" style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div className="flex-between">
              <strong style={{ display: 'flex', alignItems: 'center', gap: 6 }}><Tag size={16} /> Coupon Simulator</strong>
              <span className="tag-mono">{coupons.length} CODES</span>
            </div>
            <div className="flex-wrap" style={{ gap: 6 }}>
              {coupons.map((c: any) => (
                <button key={c.code} type="button" className="tag-mono" onClick={() => setCouponCode(c.code)}>
                  {c.code}
                </button>
              ))}
            </div>
            <div className="filter-grid" style={{ gridTemplateColumns: '1fr 1fr auto', marginBottom: 0 }}>
              <div className="filter-cell"><label>Code</label><input value={couponCode} onChange={(e) => setCouponCode(e.target.value.toUpperCase())} /></div>
              <div className="filter-cell"><label>Subtotal (₹)</label><input type="number" value={couponSub} onChange={(e) => setCouponSub(e.target.value)} /></div>
              <button
                type="button"
                className="pill-red pill-sm"
                style={{ alignSelf: 'end', height: 38 }}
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
              <div style={{ padding: 10, border: '1px solid var(--line)', borderRadius: 8, fontSize: '0.86rem' }}>
                {couponPreview.valid ? (
                  <>
                    <strong style={{ color: 'var(--red)' }}>Save ₹{couponPreview.discount_inr}</strong> with {couponPreview.code} · Est. total <strong>₹{couponPreview.final_total_estimate_inr}</strong>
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