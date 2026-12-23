import { AlertTriangle, Clock, Flame, Minus, Plus, ShieldAlert, ShieldCheck, Star, Trash2, XCircle } from 'lucide-react';
import { DishArtwork } from './Artworks';

const STATUS_STEPS = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'] as const;

export function FeeBreakdown({ data }: { data: any }) {
  const subtotal = Number(data?.subtotal ?? 0);
  const gst = Number(data?.gst ?? 0);
  const delivery = Number(data?.delivery_fee ?? 0);
  const total = Number(data?.total ?? subtotal + gst + delivery);
  return (
    <table className="receipt-tbl">
      <tbody>
        <tr><td>Subtotal</td><td>₹{subtotal}</td></tr>
        <tr><td>GST (5%)</td><td>₹{gst}</td></tr>
        <tr><td>Delivery {delivery === 0 ? '(free ≥ ₹499)' : '(under ₹499)'}</td><td>₹{delivery}</td></tr>
        <tr className="grand"><td>Total payable</td><td>₹{total}</td></tr>
      </tbody>
    </table>
  );
}

export function WarningsBlock({ warnings }: { warnings?: string[] }) {
  if (!Array.isArray(warnings) || warnings.length === 0) return null;
  return (
    <div>
      {warnings.map((w, i) => (
        <div key={i} className="notice-bar amber">
          <AlertTriangle size={12} style={{ verticalAlign: -2, marginRight: 5 }} />
          {String(w)}
        </div>
      ))}
    </div>
  );
}

export function RestaurantEditorialCard({
  restaurant,
  onViewMenu,
}: {
  restaurant: any;
  onViewMenu: (id: string) => void;
}) {
  return (
    <div style={{ padding: 16, background: 'var(--paper)', display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div className="flex-between">
        <strong style={{ fontSize: '1.24rem', textTransform: 'uppercase', letterSpacing: '0.02em' }}>
          {restaurant.name}
        </strong>
        <span className="tag-mono judge-only">{restaurant.id}</span>
      </div>

      <div style={{ aspectRatio: '16 / 9', border: '1px solid var(--rule)', overflow: 'hidden' }}>
        <DishArtwork cuisine={restaurant.cuisine} label={restaurant.city} />
      </div>

      <div className="flex-wrap">
        <span className="tag-mono">{restaurant.cuisine}</span>
        <span className="tag-mono amber">
          <Star size={10} /> {Number(restaurant.rating).toFixed(1)}
        </span>
        {typeof restaurant.min_eta_minutes === 'number' && (
          <span className="tag-mono">
            <Clock size={10} /> {restaurant.min_eta_minutes}m
          </span>
        )}
        <span className={`tag-mono ${restaurant.is_open ? 'green' : 'red'}`}>
          {restaurant.is_open ? 'OPEN' : 'CLOSED'}
        </span>
        {restaurant.injection_detected && (
          <span className="tag-mono red">
            <ShieldAlert size={10} /> INJECTION QUARANTINED
          </span>
        )}
      </div>

      <div style={{ fontSize: '1.05rem', color: 'var(--ink-soft)', lineHeight: 1.45 }}>
        {restaurant.description}
      </div>

      <div className="flex-between" style={{ marginTop: 'auto', paddingTop: 4 }}>
        <span style={{ fontFamily: 'var(--font-mono)', fontSize: '1.04rem', color: 'var(--ink-soft)' }}>
          {restaurant.open_hours} · {'₹'.repeat(Number(restaurant.price_band ?? 1))}
        </span>
        <button type="button" className="pill-ink pill-sm" onClick={() => onViewMenu(restaurant.id)}>
          View Menu →
        </button>
      </div>
    </div>
  );
}

export function MenuEditorialCard({
  menu,
  onAdd,
  onClose,
  safeOnly,
  onToggleSafe,
  busyDishId,
}: {
  menu: any;
  onAdd: (dishId: string) => void;
  onClose?: () => void;
  safeOnly?: boolean;
  onToggleSafe?: () => void;
  busyDishId?: string | null;
}) {
  const rest = menu?.restaurant ?? {};
  const dishes: any[] = menu?.dishes ?? [];

  return (
    <div className="ed-panel">
      <div className="flex-between" style={{ borderBottom: '1px solid var(--rule)', paddingBottom: 10, marginBottom: 10 }}>
        <div>
          <div className="flex-wrap">
            <strong style={{ fontSize: '1.24rem', textTransform: 'uppercase' }}>{rest.name}</strong>
            <span className="tag-mono judge-only">{rest.id}</span>
            {rest.injection_detected && <span className="tag-mono red">QUARANTINED</span>}
          </div>
          <div style={{ fontFamily: 'var(--font-mono)', fontSize: '1.04rem', color: 'var(--ink-soft)', marginTop: 3 }}>
            {rest.city} · {rest.cuisine} · {rest.open_hours} · {dishes.length} dish(es)
          </div>
        </div>
        <div className="flex-wrap">
          {onToggleSafe && (
            <button type="button" className={`pill-outline pill-sm ${safeOnly ? 'active' : ''}`} onClick={onToggleSafe}>
              <ShieldCheck size={11} /> {safeOnly ? 'Safe Only' : 'Show All'}
            </button>
          )}
          {onClose && (
            <button type="button" className="pill-outline pill-sm" onClick={onClose}>Close</button>
          )}
        </div>
      </div>

      {!rest.is_open && (
        <div className="notice-bar red">
          Restaurant is closed right now ({rest.open_hours} IST). Add-to-cart is server-blocked.
        </div>
      )}

      <div>
        {dishes.length === 0 && (
          <div style={{ fontSize: '1.05rem', color: 'var(--ink-soft)', padding: '14px 0' }}>
            No dishes match the active filters.
          </div>
        )}
        {dishes.slice(0, 35).map((d) => {
          const id = String(d.id);
          const eligible = d.eligible !== false;
          return (
            <div key={id} className={`dish-line ${eligible ? '' : 'dim'}`}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div className="flex-wrap">
                  <span
                    className={`fssai-mark ${d.veg_type === 'veg' ? 'veg' : d.veg_type === 'egg' ? 'egg' : 'nonveg'}`}
                    title={d.veg_type === 'veg' ? 'Vegetarian' : d.veg_type === 'egg' ? 'Contains Egg' : 'Non-Vegetarian'}
                    aria-label={d.veg_type === 'veg' ? 'Vegetarian' : d.veg_type === 'egg' ? 'Contains Egg' : 'Non-Vegetarian'}
                  />
                  <strong style={{ fontSize: '1.05rem' }}>{d.name}</strong>
                  <span className="tag-mono judge-only">{id}</span>
                  {d.jain_friendly && <span className="tag-mono green">JAIN</span>}
                  {d.duplicate_name_in_restaurant && <span className="tag-mono amber judge-only">DUPLICATE NAME</span>}
                </div>
                <div className="flex-wrap" style={{ marginTop: 5 }}>
                  <span style={{ fontFamily: 'var(--font-mono)', fontSize: '1.05rem', fontWeight: 700 }}>
                    ₹{d.price}
                  </span>
                  <span style={{ fontFamily: 'var(--font-mono)', fontSize: '1.04rem', color: 'var(--ink-soft)' }}>
                    (₹{d.estimated_total_with_fees} incl.)
                  </span>
                  <span className="tag-mono">
                    <Clock size={10} /> {d.eta_minutes}m
                  </span>
                  <span className={`tag-mono ${d.spice_level >= 3 ? 'red' : ''}`}>
                    <Flame size={10} /> {d.spice_level === 0 ? '0 (MILD)' : `${d.spice_level}/5`}
                  </span>
                  {Array.isArray(d.allergens) && d.allergens.length > 0 && (
                    <span className="tag-mono amber">ALLERGENS: {d.allergens.join(', ')}</span>
                  )}
                </div>
                {Array.isArray(d.conflict_reasons) && d.conflict_reasons.length > 0 && (
                  <div style={{ fontSize: '1.04rem', color: 'var(--red)', marginTop: 4 }}>
                    Blocked: {d.conflict_reasons.join(' · ')}
                  </div>
                )}
                {Array.isArray(d.advisories) && d.advisories.length > 0 && (
                  <div style={{ fontSize: '1.04rem', color: 'var(--amber)', marginTop: 4 }}>
                    {d.advisories.map((a: any) => a.message).join(' · ')}
                  </div>
                )}
              </div>
              <button
                type="button"
                className="pill-red pill-sm"
                disabled={busyDishId === id}
                onClick={() => onAdd(id)}
              >
                {busyDishId === id ? '…' : '+ ADD'}
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function CartEditorialCard({
  cart,
  onUpdateQty,
  onRemove,
  onClear,
  onPreview,
  busy,
}: {
  cart: any;
  onUpdateQty?: (dishId: string, qty: number) => void;
  onRemove?: (dishId: string) => void;
  onClear?: () => void;
  onPreview?: () => void;
  busy?: boolean;
}) {
  const items: any[] = cart?.items ?? [];
  if (items.length === 0) {
    return (
      <div className="ed-panel" style={{ textAlign: 'center', color: 'var(--ink-soft)', padding: '32px 16px' }}>
        Your bag is empty. Add a dish from the shelves or ask Genie.
      </div>
    );
  }
  return (
    <div className="ed-panel">
      <div className="flex-between" style={{ borderBottom: '1px solid var(--rule)', paddingBottom: 10, marginBottom: 8 }}>
        <div>
          <strong style={{ fontSize: '1.24rem', textTransform: 'uppercase' }}>
            {cart?.restaurant?.name ?? 'Active Bag'}
          </strong>
          {cart?.restaurant?.id && (
            <span className="tag-mono judge-only" style={{ marginLeft: 8 }}>{cart.restaurant.id}</span>
          )}
        </div>
        {onClear && (
          <button type="button" className="pill-outline pill-sm" disabled={busy} onClick={onClear}>
            <Trash2 size={11} /> Clear
          </button>
        )}
      </div>

      {items.map((it) => {
        const id = String(it.dish_id);
        const qty = Number(it.quantity ?? 1);
        return (
          <div key={id} className="dish-line" style={{ alignItems: 'center' }}>
            <div>
              <strong style={{ fontSize: '1.05rem' }}>{it.name}</strong>{' '}
              <span className="tag-mono judge-only">{id}</span>
              <div style={{ fontFamily: 'var(--font-mono)', fontSize: '1.04rem', color: 'var(--ink-soft)', marginTop: 2 }}>
                ₹{it.unit_price} × {qty} = ₹{it.line_total}
              </div>
            </div>
            {onUpdateQty && (
              <div className="flex-wrap">
                <button type="button" className="pill-outline pill-sm" disabled={busy} onClick={() => onUpdateQty(id, qty - 1)}>
                  <Minus size={11} />
                </button>
                <span style={{ fontFamily: 'var(--font-mono)', minWidth: 20, textAlign: 'center', fontWeight: 700 }}>{qty}</span>
                <button type="button" className="pill-outline pill-sm" disabled={busy} onClick={() => onUpdateQty(id, qty + 1)}>
                  <Plus size={11} />
                </button>
                {onRemove && (
                  <button type="button" className="pill-outline pill-sm" disabled={busy} onClick={() => onRemove(id)}>
                    <Trash2 size={11} />
                  </button>
                )}
              </div>
            )}
          </div>
        );
      })}

      <WarningsBlock warnings={cart?.warnings} />
      <FeeBreakdown data={cart} />

      {onPreview && (
        <button type="button" className="pill-red" style={{ width: '100%', padding: '11px 16px' }} disabled={busy} onClick={onPreview}>
          Review Order Preview →
        </button>
      )}
    </div>
  );
}

export function PreviewEditorialCard({
  preview,
  onReconfirmHighValue,
  onPlaceOrder,
  busy,
}: {
  preview: any;
  onReconfirmHighValue: (prevConfId: string) => void;
  onPlaceOrder: (confId: string) => void;
  busy?: boolean;
}) {
  const needsStage2 = Boolean(preview?.requires_reconfirmation);
  const stageNum = Number(preview?.stage ?? 1);
  return (
    <div className="ed-panel" style={{ borderColor: needsStage2 ? '#b7771d' : 'var(--red)', borderWidth: 2 }}>
      <div className="flex-between">
        <strong style={{ fontSize: '1.16rem', textTransform: 'uppercase' }}>
          {needsStage2 ? 'High-Value Safety Check (Step 1 of 2)' : 'DB-Verified Order Preview'}
        </strong>
        <span className="tag-mono dark judge-only">{preview?.confirmation_id}</span>
      </div>
      {(needsStage2 || stageNum >= 2) && (
        <div className="stage2-steps">
          <div className={`stage2-pill ${needsStage2 ? 'active' : 'done'}`}>1. Check items &amp; total</div>
          <div className={`stage2-pill ${needsStage2 ? '' : 'active'}`}>2. Confirm placement</div>
        </div>
      )}
      <div style={{ fontFamily: 'var(--font-mono)', fontSize: '0.96rem', color: 'var(--ink-soft)', marginTop: 4 }}>
        <span className="judge-only">STAGE {stageNum} · </span>ETA {preview?.eta_minutes} MIN · {preview?.delivery_address}
      </div>
      <WarningsBlock warnings={preview?.warnings} />
      <FeeBreakdown data={preview} />
      {needsStage2 ? (
        <div>
          <div className="notice-bar amber">
            Safety lock triggered above ₹2,000. Double-check quantities and final total before placing.
          </div>
          <button type="button" className="pill-ink" style={{ width: '100%', padding: 11 }} disabled={busy} onClick={() => onReconfirmHighValue(preview.confirmation_id)}>
            {busy ? 'Re-confirming...' : 'Looks Right - Re-confirm Order (> ₹2,000) →'}
          </button>
        </div>
      ) : (
        <button type="button" className="pill-red" style={{ width: '100%', padding: 11 }} disabled={busy} onClick={() => onPlaceOrder(preview.confirmation_id)}>
          {busy ? 'Placing order...' : `Confirm & Place Order (₹${preview?.total})`}
        </button>
      )}
      <div style={{ textAlign: 'center', fontFamily: 'var(--font-mono)', fontSize: '0.78rem', color: 'var(--ink-soft)', marginTop: 8 }}>
        Simulated demo checkout — no real payment charged.
      </div>
    </div>
  );
}

export function OrderEditorialCard({
  order,
  onCancel,
  onTrack,
  live,
  busy,
}: {
  order: any;
  onCancel?: (orderId: string) => void;
  onTrack?: (orderId: string) => void;
  live?: boolean;
  busy?: boolean;
}) {
  const status = String(order?.status ?? 'PLACED');
  const cancelled = status === 'CANCELLED';
  const curIdx = STATUS_STEPS.indexOf(status as (typeof STATUS_STEPS)[number]);
  const canCancel = status === 'PLACED' || status === 'ACCEPTED';

  return (
    <div className="ed-panel">
      <div className="flex-between">
        <div>
          <strong style={{ fontSize: '1.24rem', textTransform: 'uppercase' }}>Order {order.id}</strong>
          <div style={{ fontFamily: 'var(--font-mono)', fontSize: '1.04rem', color: 'var(--ink-soft)' }}>
            <span className="judge-only">{order.restaurant_id} · </span>₹{order.total} · ETA {order.eta_minutes}m
          </div>
        </div>
        <div className="flex-wrap">
          {live && <span className="tag-mono green">LIVE SSE</span>}
          <span className={`tag-mono ${cancelled ? 'red' : status === 'DELIVERED' ? 'green' : 'amber'}`}>{status}</span>
        </div>
      </div>

      {cancelled ? (
        <div className="notice-bar red">
          <XCircle size={12} style={{ verticalAlign: -2, marginRight: 5 }} />
          Order cancelled.
        </div>
      ) : (
        <div className="stepper-ed">
          {STATUS_STEPS.map((st, idx) => (
            <div key={st} className={`stepper-col ${idx < curIdx ? 'done' : idx === curIdx ? (status === 'DELIVERED' ? 'done' : 'active') : ''}`}>
              <div className="stepper-seg" />
              <span>{st.replace(/_/g, ' ')}</span>
            </div>
          ))}
        </div>
      )}

      {Array.isArray(order.items) && (
        <div style={{ fontSize: '1.05rem', color: 'var(--ink-soft)', marginBottom: 10 }}>
          {order.items.map((it: any, i: number) => (
            <span key={`${it.dish_id}_${i}`}>
              {i > 0 && ', '}
              {it.quantity}× {it.name}
              {it.dish_id && <span className="judge-only"> ({it.dish_id})</span>}
            </span>
          ))}
        </div>
      )}

      <div className="flex-wrap">
        {onTrack && !cancelled && status !== 'DELIVERED' && (
          <button type="button" className="pill-ink pill-sm" onClick={() => onTrack(order.id)}>Live Track</button>
        )}
        {onCancel && canCancel && (
          <button type="button" className="pill-outline pill-sm" disabled={busy} onClick={() => onCancel(order.id)}>Cancel Order</button>
        )}
      </div>
    </div>
  );
}

export function PolicyBlockEditorial({ block }: { block: any }) {
  const code = String(block?.code ?? 'POLICY_BLOCK').toUpperCase();
  const isAllergenOrDiet = /ALLERGEN|DIET|JAIN/.test(code);
  const isClosed = /CLOSED/.test(code);
  const isConfirm = /CONFIRM|HIGH_VALUE|STAGE/.test(code);

  const goHash = (hash: string) => {
    window.location.hash = hash;
  };

  return (
    <div className="notice-bar red">
      <div className="flex-wrap" style={{ marginBottom: 3 }}>
        <ShieldAlert size={13} />
        <strong>GUARDRAIL BLOCK: {code}</strong>
        {block?.tool && <span className="tag-mono judge-only">{block.tool}</span>}
      </div>
      <div>{block?.message ?? 'Rejected by server.'}</div>
      <div className="policy-actions">
        {isConfirm ? (
          <button type="button" className="pill-ink pill-sm" onClick={() => goHash('#cart')}>
            Open Bag &amp; Review →
          </button>
        ) : (
          <button type="button" className="pill-ink pill-sm" onClick={() => goHash('#menu')}>
            {isClosed ? 'Browse Open Kitchens →' : 'Browse Safe Menu →'}
          </button>
        )}
        {isAllergenOrDiet && (
          <button
            type="button"
            className="pill-outline pill-sm"
            onClick={() => window.dispatchEvent(new CustomEvent('twg:open-presets'))}
          >
            Check Diet &amp; Allergens
          </button>
        )}
      </div>
    </div>
  );
}