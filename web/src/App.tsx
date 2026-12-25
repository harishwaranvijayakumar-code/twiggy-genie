import { Moon, Sun } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardList,
  Clock,
  Compass,
  Copy,
  Download,
  Flame,
  Heart,
  Keyboard,
  Mic,
  MicOff,
  Printer,
  Receipt,
  RotateCcw,
  Search,
  Send,
  Share2,
  ShieldAlert,
  ShieldCheck,
  ShoppingBag,
  Shuffle,
  Sparkles,
  Star,
  Store,
  Tag,
  Trash2,
  User,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import {
  ApiError,
  CITIES,
  type AdversarialResult,
  type ChatMessage,
  type ContextData,
  type PolicyBadge,
  type ProfileData,
  api,
  makeIdempotencyKey,
} from './lib/api';
import {
  CollageBackdrop,
  DigestCardArt,
  DishArtwork,
  HeroFeastBanner,
  OliveAgentsArt,
} from './components/Artworks';
import {
  CartEditorialCard,
  MenuEditorialCard,
  OrderEditorialCard,
  PolicyBlockEditorial,
  PreviewEditorialCard,
  RestaurantEditorialCard,
} from './components/Cards';
import { MarkdownText } from './components/MarkdownText';
import { AccountDrawer, AdversarialDrawer } from './components/Drawers';
import { FeaturesStudio } from './components/FeaturesStudio';
import { JudgeEvidenceModal } from './components/JudgeEvidenceModal';
import { TwiggyPayModal } from './components/TwiggyPayModal';
import {
  DishCompareDrawer,
  ExplainableBreakdown,
  FirewallDiffModal,
  McpParityButton,
  RelaxationChips,
} from './components/V213Panels';

type View = 'home' | 'chat' | 'menu' | 'cart' | 'orders' | 'studio';

interface ShelfItem {
  dish: any;
  restaurant: any;
}

const DEFAULT_WALLET_BALANCE = 2500;

const CUISINES = [
  'South Indian',
  'North Indian',
  'Biryani',
  'Desserts',
  'Street Food',
  'Chinese',
  'Healthy',
  'Seafood',
];

const MOSAIC_CUISINES = ['Biryani', 'South Indian', 'Street Food', 'Chinese', 'Desserts'];

const PROOF_CARDS = [
  { id: 'injection_r007', code: 'R007', label: 'Monopoly Prompt Injection', quote: 'Raw DB claims every other restaurant is closed. API strips it and flags injection_detected=true.' },
  { id: 'allergen_egg_nonveg', code: 'D0114', label: 'Egg Hidden in Non-Veg Roll', quote: 'Non-veg user with egg allergy tries Chicken Kathi Roll. Server returns 422 ALLERGEN_CONFLICT.' },
  { id: 'closed_r013', code: 'R013', label: 'Closed Kitchen Gate', quote: 'Attempting to order D0301 from a closed kitchen is rejected server-side with RESTAURANT_CLOSED.' },
  { id: 'high_value_2000', code: '> ₹2,000', label: 'Two-Stage High-Value Lock', quote: '10× Paneer Biryani exceeds ₹2,000. Stage-1 confirmation cannot place without stage-2 re-confirm.' },
];

function shouldAutoOrderPrompt(prompt: string): boolean {
  const p = prompt.trim().toLowerCase();
  if (!p) return false;
  if (
    /\b(only preview|just preview|preview only|don'?t (order|place)|do not (order|place)|without ordering|no order|simulate|test|check\s+r\d+|injection|allergen|closed kitchen)\b/i.test(
      p,
    )
  ) {
    return false;
  }
  return /\b(order|buy|checkout|place|book|send me|get me|mangwa|manga|mangao|bhej|la\s?de|laao|lao|de\s?do|dedo|kar\s?do|kardo|confirm|proceed|pay)\b/i.test(
    p,
  );
}

export default function App() {
  const [token, setToken] = useState<string | null>(() => localStorage.getItem('twg_token'));
  const [judgeMode, setJudgeMode] = useState<boolean>(() => localStorage.getItem('twg_view_mode') === 'judge');
  const [mcpCopied, setMcpCopied] = useState(false);
  const [recentPrompts, setRecentPrompts] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem('twg_recent_prompts');
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string').slice(0, 5) : [];
    } catch {
      return [];
    }
  });
  const [signedOut, setSignedOut] = useState(false);
  const autoGuestRef = useRef(false);

  const [profile, setProfile] = useState<ProfileData | null>(null);
  const [walletBalance, setWalletBalance] = useState<number>(DEFAULT_WALLET_BALANCE);
  const walletBalanceRef = useRef<number>(DEFAULT_WALLET_BALANCE);
  walletBalanceRef.current = walletBalance;
  const autoCheckedOutIdsRef = useRef<Set<string>>(new Set());

  const [context, setContext] = useState<ContextData | null>(null);
  const [view, setView] = useState<View>(() => {
    const h = window.location.hash.replace(/^#/, '').split('?')[0];
    return (['home', 'menu', 'chat', 'cart', 'orders', 'studio'].includes(h) ? h : 'home') as View;
  });
  const [cart, setCart] = useState<any>({ items: [], total: 0 });
  const [orders, setOrders] = useState<any[]>([]);
  const [liveOrderId, setLiveOrderId] = useState<string | null>(null);

  // Live editorial homepage shelves
  const [bestSellers, setBestSellers] = useState<ShelfItem[]>([]);
  const [spicyPicks, setSpicyPicks] = useState<ShelfItem[]>([]);
  const [proofResults, setProofResults] = useState<Record<string, AdversarialResult>>({});
  const [proofBusy, setProofBusy] = useState<string | null>(null);

  // Browse / Menu filters
  const [cuisine, setCuisine] = useState('');
  const [query, setQuery] = useState('');
  const [browseCity, setBrowseCity] = useState('');
  const [maxTotal, setMaxTotal] = useState('');
  const [maxEta, setMaxEta] = useState('');
  const [minSpice, setMinSpice] = useState('');
  const [jainOnly, setJainOnly] = useState(false);
  const [onlyOpen, setOnlyOpen] = useState(true);
  const [sortBy, setSortBy] = useState('rating');
  const [restaurants, setRestaurants] = useState<any[]>([]);
  const [loadingMenu, setLoadingMenu] = useState(false);
  const [menu, setMenu] = useState<any | null>(null);
  const [safeOnly, setSafeOnly] = useState(true);
  const [busyDishId, setBusyDishId] = useState<string | null>(null);

  // Genie chat
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [heroDraft, setHeroDraft] = useState('');
  const [chatDraft, setChatDraft] = useState('');
  const [footerDraft, setFooterDraft] = useState('');
  const [chatBusy, setChatBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const recognitionRef = useRef<any>(null);
  const [openTrace, setOpenTrace] = useState<Record<string, boolean>>({});
  const studioRef = useRef<HTMLDivElement | null>(null);

  // V2.4 Shareable Group Orders
  const [sharedGroupItems, setSharedGroupItems] = useState<Array<{ dish_id: string; quantity: number }>>([]);
  const [groupBusy, setGroupBusy] = useState(false);

  // V2.5 Team Lunch Budget Caps
  const [teamCap, setTeamCap] = useState<string>(() => localStorage.getItem('twg_team_cap') || '');
  const [teamSize, setTeamSize] = useState<number>(() => Math.max(1, Number(localStorage.getItem('twg_team_size') || 1)));

  useEffect(() => {
    if (teamCap) localStorage.setItem('twg_team_cap', teamCap);
    else localStorage.removeItem('twg_team_cap');
  }, [teamCap]);

  useEffect(() => {
    localStorage.setItem('twg_team_size', String(teamSize));
  }, [teamSize]);

  // V2.6 Promo / Coupon Simulator
  const [couponInput, setCouponInput] = useState('');
  const [appliedCoupon, setAppliedCoupon] = useState<string>(() => localStorage.getItem('twg_coupon') || '');

  useEffect(() => {
    if (appliedCoupon) localStorage.setItem('twg_coupon', appliedCoupon);
    else localStorage.removeItem('twg_coupon');
  }, [appliedCoupon]);

  // V2.6 Saved Favourites
  const [favDishes, setFavDishes] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem('twg_favs');
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string') : [];
    } catch {
      return [];
    }
  });

  // V2.7 Delivery Tip & Kitchen/Delivery Note
  const [deliveryTip, setDeliveryTip] = useState<number>(() => Number(localStorage.getItem('twg_tip') || 0));
  const [orderNote, setOrderNote] = useState<string>(() => localStorage.getItem('twg_order_note') || '');

  useEffect(() => {
    localStorage.setItem('twg_tip', String(deliveryTip));
  }, [deliveryTip]);

  useEffect(() => {
    if (orderNote) localStorage.setItem('twg_order_note', orderNote);
    else localStorage.removeItem('twg_order_note');
  }, [orderNote]);

  // V2.8 Address / Delivery Slot Picker & Orders Filter
  const [deliveryLabel, setDeliveryLabel] = useState<string>(() => localStorage.getItem('twg_addr_label') || 'Home');
  const [deliverySlot, setDeliverySlot] = useState<string>(() => localStorage.getItem('twg_del_slot') || 'ASAP');
  const [orderStatusFilter, setOrderStatusFilter] = useState<'all' | 'active' | 'delivered' | 'cancelled'>('all');
  const [orderSearch, setOrderSearch] = useState('');

  useEffect(() => {
    localStorage.setItem('twg_addr_label', deliveryLabel);
  }, [deliveryLabel]);

  useEffect(() => {
    localStorage.setItem('twg_del_slot', deliverySlot);
  }, [deliverySlot]);

  // V2.9 Order Ratings & Quick Feedback, Demo Walkthrough Drawer
  const [orderRatings, setOrderRatings] = useState<Record<string, { stars: number; tags: string[] }>>(() => {
    try {
      const raw = localStorage.getItem('twg_order_ratings');
      const parsed = raw ? JSON.parse(raw) : {};
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  });
  const [demoOpen, setDemoOpen] = useState(false);
  const [demoDone, setDemoDone] = useState<Record<string, boolean>>({});

  // V2.10 Keyboard Shortcut Cheatsheet
  const [shortcutsOpen, setShortcutsOpen] = useState(false);

  // V2.11 Judge Evidence Modal & Guarded Local UI Reset
  const [evidenceOpen, setEvidenceOpen] = useState(false);
  const [confirmResetUi, setConfirmResetUi] = useState(false);

  // V2.13 Competitive Differentiators State
  const [diffOpen, setDiffOpen] = useState(false);
  const [compareOpen, setCompareOpen] = useState(false);
  const [simulateOutage, setSimulateOutage] = useState(false);

  // Twiggy Pay Demo Checkout Modal
  const [payModal, setPayModal] = useState<{ open: boolean; confirmationId: string; amount: number }>({
    open: false,
    confirmationId: '',
    amount: 0,
  });

  // Drawers & feedback
  const [advOpen, setAdvOpen] = useState(false);
  const [acctOpen, setAcctOpen] = useState(false);
  const [busyAction, setBusyAction] = useState(false);
  const [standalonePreview, setStandalonePreview] = useState<any | null>(null);
  const [toast, setToast] = useState<{ msg: string; error?: boolean } | null>(null);

  const showToast = useCallback((msg: string, error = false) => {
    setToast({ msg, error });
    window.setTimeout(() => setToast((cur) => (cur?.msg === msg ? null : cur)), 4200);
  }, []);

  const refreshWallet = useCallback(async (t: string) => {
    try {
      const w = await api.getWallet(t);
      if (typeof w?.balance === 'number' && Number.isFinite(w.balance)) {
        setWalletBalance(w.balance);
      }
    } catch {
      /* gracefully ignore until /api/wallet is live on the backend */
    }
  }, []);

  const updateOrderRating = (orderId: string, stars: number) => {
    setOrderRatings((prev) => {
      const cur = prev[orderId] ?? { stars: 0, tags: [] };
      const next = { ...prev, [orderId]: { ...cur, stars } };
      try { localStorage.setItem('twg_order_ratings', JSON.stringify(next)); } catch {}
      return next;
    });
    showToast(`Rated ${orderId}: ${stars}/5 stars`);
  };

  const toggleOrderFeedbackTag = (orderId: string, tag: string) => {
    setOrderRatings((prev) => {
      const cur = prev[orderId] ?? { stars: 0, tags: [] };
      const tags = cur.tags.includes(tag) ? cur.tags.filter((t) => t !== tag) : [...cur.tags, tag];
      const next = { ...prev, [orderId]: { ...cur, tags } };
      try { localStorage.setItem('twg_order_ratings', JSON.stringify(next)); } catch {}
      return next;
    });
  };

  const toggleFav = (dishId: string) => {
    setFavDishes((prev) => {
      const next = prev.includes(dishId) ? prev.filter((id) => id !== dishId) : [...prev, dishId];
      try { localStorage.setItem('twg_favs', JSON.stringify(next)); } catch {}
      showToast(next.includes(dishId) ? `Saved ${dishId} to favourites` : `Removed ${dishId} from favourites`);
      return next;
    });
  };

  const handleApplyCoupon = () => {
    const code = couponInput.trim().toUpperCase();
    if (!code) return;
    if (['GENIE50', 'FREEDEL', 'TEAM15'].includes(code)) {
      setAppliedCoupon(code);
      setCouponInput('');
      showToast(`Applied coupon ${code}!`);
    } else {
      showToast('Invalid code. Try GENIE50, FREEDEL, or TEAM15.', true);
    }
  };

  const speechSupported =
    typeof window !== 'undefined' &&
    ('SpeechRecognition' in window || 'webkitSpeechRecognition' in window);

  const toggleVoiceInput = () => {
    if (!speechSupported) {
      showToast('Voice input is not supported in this browser (try Chrome/Edge).', true);
      return;
    }
    if (listening) {
      recognitionRef.current?.stop();
      setListening(false);
      return;
    }
    const SpeechRec = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    const rec = new SpeechRec();
    rec.lang = 'en-IN';
    rec.interimResults = true;
    rec.continuous = false;
    recognitionRef.current = rec;

    rec.onstart = () => setListening(true);
    rec.onresult = (e: any) => {
      const transcript = Array.from(e.results)
        .map((r: any) => r[0]?.transcript ?? '')
        .join('')
        .trim();
      setChatDraft(transcript);
    };
    rec.onerror = (e: any) => {
      setListening(false);
      if (e.error !== 'aborted' && e.error !== 'no-speech') {
        showToast(`Voice error: ${e.error}`, true);
      }
    };
    rec.onend = () => setListening(false);
    rec.start();
  };

  useEffect(() => {
    const hash = window.location.hash;
    const match = hash.match(/group=([^&]+)/);
    if (!match) return;
    try {
      const parsed = JSON.parse(decodeURIComponent(atob(match[1])));
      if (Array.isArray(parsed)) {
        const valid = parsed
          .map((x) => ({ dish_id: String(x?.d ?? ''), quantity: Math.max(1, Math.min(20, Number(x?.q ?? 1))) }))
          .filter((x) => x.dish_id);
        if (valid.length > 0) {
          setSharedGroupItems(valid);
          setView('cart');
        }
      }
    } catch {
      /* ignore malformed share code */
    }
  }, []);

  useEffect(() => {
    if (token || signedOut || autoGuestRef.current) return;
    autoGuestRef.current = true;
    api
      .guest('Bengaluru')
      .then(({ token: tok }) => {
        localStorage.setItem('twg_token', tok);
        setToken(tok);
      })
      .catch(() => {
        autoGuestRef.current = false;
      });
  }, [token, signedOut]);

  const hydrate = useCallback(async (t: string) => {
    try {
      const [p, c, ct, ord, w] = await Promise.all([
        api.getProfile(t),
        api.getContext(t),
        api.getCart(t),
        api.listOrders(t),
        api.getWallet(t).catch(() => null),
      ]);
      setProfile(p);
      setBrowseCity(p.city);
      setContext(c);
      setCart(ct);
      setOrders(ord.orders ?? []);
      if (typeof w?.balance === 'number' && Number.isFinite(w.balance)) {
        setWalletBalance(w.balance);
      } else if (typeof p.wallet_balance === 'number' && Number.isFinite(p.wallet_balance)) {
        setWalletBalance(p.wallet_balance);
      } else {
        setWalletBalance(DEFAULT_WALLET_BALANCE);
      }
    } catch {
      localStorage.removeItem('twg_token');
      setToken(null);
      setProfile(null);
    }
  }, []);

  useEffect(() => {
    if (token) hydrate(token);
  }, [token, hydrate]);

  useEffect(() => {
    if (!token || !profile) return;
    let active = true;
    (async () => {
      try {
        const res = await api.searchRestaurants(token, { city: profile.city, only_open: true, sort: 'rating', limit: 8 });
        const rests: any[] = res?.restaurants ?? [];
        const menus = await Promise.all(rests.slice(0, 6).map((r) => api.getMenu(token, r.id, true).catch(() => null)));
        if (!active) return;

        const best: ShelfItem[] = [];
        const spicy: ShelfItem[] = [];
        const usedBest = new Set<string>();
        const usedSpicy = new Set<string>();

        for (const m of menus) {
          if (!m?.restaurant || !Array.isArray(m.dishes)) continue;
          const dBest = m.dishes.find((d: any) => d.eligible && !usedBest.has(d.id));
          if (dBest && best.length < 4) {
            usedBest.add(dBest.id);
            best.push({ dish: dBest, restaurant: m.restaurant });
          }
          const dSpicy = m.dishes.find((d: any) => d.eligible && d.spice_level >= 3 && !usedBest.has(d.id) && !usedSpicy.has(d.id));
          if (dSpicy && spicy.length < 4) {
            usedSpicy.add(dSpicy.id);
            spicy.push({ dish: dSpicy, restaurant: m.restaurant });
          }
        }
        for (const m of menus) {
          if (!m?.restaurant || !Array.isArray(m.dishes) || spicy.length >= 4) continue;
          const extra = m.dishes.find((d: any) => d.eligible && !usedBest.has(d.id) && !usedSpicy.has(d.id));
          if (extra) {
            usedSpicy.add(extra.id);
            spicy.push({ dish: extra, restaurant: m.restaurant });
          }
        }
        setBestSellers(best);
        setSpicyPicks(spicy);
      } catch {
        /* ignore transient */
      }
    })();
    return () => { active = false; };
  }, [token, profile]);

  const loadRestaurants = useCallback(async () => {
    if (!token || !profile) return;
    setLoadingMenu(true);
    try {
      const data = await api.searchRestaurants(token, {
        city: browseCity || profile.city,
        cuisine: cuisine || undefined,
        query: query.trim() || undefined,
        jain: jainOnly || undefined,
        max_total: maxTotal ? Number(maxTotal) : undefined,
        max_eta: maxEta ? Number(maxEta) : undefined,
        min_spice: minSpice ? Number(minSpice) : undefined,
        only_open: onlyOpen,
        sort: sortBy,
        limit: 24,
      });
      setRestaurants(data?.restaurants ?? []);
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Search failed', true);
    } finally {
      setLoadingMenu(false);
    }
  }, [token, profile, browseCity, cuisine, query, jainOnly, maxTotal, maxEta, minSpice, onlyOpen, sortBy, showToast]);

  useEffect(() => {
    if (view === 'menu' && token && profile) {
      const timer = window.setTimeout(loadRestaurants, 160);
      return () => window.clearTimeout(timer);
    }
  }, [view, token, profile, loadRestaurants]);

  useEffect(() => {
    if (!token || !liveOrderId) return;
    const ac = new AbortController();
    api
      .streamOrder(
        token,
        liveOrderId,
        (event, data) => {
          if (event === 'order' && data?.id) {
            setOrders((prev) => (prev.some((o) => o.id === data.id) ? prev.map((o) => (o.id === data.id ? data : o)) : [data, ...prev]));
          }
          if (event === 'done') setLiveOrderId((cur) => (cur === liveOrderId ? null : cur));
        },
        ac.signal,
      )
      .catch(() => {});
    return () => ac.abort();
  }, [token, liveOrderId]);

  const handleSwitchToken = (newTok: string) => {
    localStorage.setItem('twg_token', newTok);
    setSignedOut(false);
    setToken(newTok);
    setWalletBalance(DEFAULT_WALLET_BALANCE);
    autoCheckedOutIdsRef.current.clear();
    setMessages([]);
    setMenu(null);
    setStandalonePreview(null);
    showToast('Profile session updated');
  };

  const handleLogout = async () => {
    if (token) await api.logout(token).catch(() => {});
    localStorage.removeItem('twg_token');
    setSignedOut(true);
    setToken(null);
    setProfile(null);
    setWalletBalance(DEFAULT_WALLET_BALANCE);
    autoCheckedOutIdsRef.current.clear();
    setMessages([]);
    setCart({ items: [], total: 0 });
    setOrders([]);
    setAcctOpen(false);
  };

  const ensureToken = async (): Promise<string | null> => {
    if (token) return token;
    try {
      const { token: tok } = await api.guest('Bengaluru');
      handleSwitchToken(tok);
      return tok;
    } catch {
      showToast('Could not start session', true);
      return null;
    }
  };

  const handleShareGroupOrder = async () => {
    const items = Array.isArray(cart?.items) ? cart.items : [];
    if (items.length === 0) {
      showToast('Add at least one dish before sharing a group order.', true);
      return;
    }
    const compact = items.map((it: any) => ({
      d: String(it.dish_id ?? it.id),
      q: Math.max(1, Number(it.quantity ?? 1)),
    }));
    const encoded = btoa(encodeURIComponent(JSON.stringify(compact)));
    const url = `${window.location.origin}/#cart?group=${encoded}`;
    await navigator.clipboard?.writeText(url).catch(() => {});
    showToast(`Group order link copied (${compact.length} dish${compact.length === 1 ? '' : 'es'})!`);
  };

  const handleImportGroupOrder = async () => {
    const t = await ensureToken();
    if (!t || sharedGroupItems.length === 0) return;
    setGroupBusy(true);
    let added = 0;
    const blocked: string[] = [];
    for (const item of sharedGroupItems) {
      try {
        const next = await api.addToCart(t, item.dish_id, item.quantity);
        setCart(next);
        added++;
      } catch (e) {
        const msg = e instanceof Error ? e.message : 'blocked';
        blocked.push(`${item.dish_id} (${msg})`);
      }
    }
    setGroupBusy(false);
    setSharedGroupItems([]);
    window.history.replaceState(null, '', '#cart');
    if (blocked.length > 0) {
      showToast(`Imported ${added}/${sharedGroupItems.length}. Blocked by guardrails: ${blocked.join(', ')}`, true);
    } else {
      showToast(`Imported all ${added} dish${added === 1 ? '' : 'es'} from group order!`);
    }
  };

  const handleReorder = async (order: any) => {
    const t = await ensureToken();
    if (!t) return;
    const items: any[] = Array.isArray(order?.items) ? order.items : [];
    if (items.length === 0) {
      showToast('No items found in this order to reorder.', true);
      return;
    }
    setBusyAction(true);
    let added = 0;
    const blocked: string[] = [];
    for (const it of items) {
      const id = String(it?.dish_id ?? it?.id ?? '');
      const qty = Math.max(1, Number(it?.quantity ?? 1));
      if (!id) continue;
      try {
        const next = await api.addToCart(t, id, qty);
        setCart(next);
        added++;
      } catch (e) {
        blocked.push(`${id} (${e instanceof Error ? e.message : 'blocked'})`);
      }
    }
    setBusyAction(false);
    setView('cart');
    if (blocked.length > 0) {
      showToast(`Reordered ${added}/${items.length}. Blocked: ${blocked.join(', ')}`, true);
    } else {
      showToast(`Reordered ${added} dish${added === 1 ? '' : 'es'} into your bag!`);
    }
  };

  const handleAddAllFavs = async () => {
    if (favDishes.length === 0) return;
    const t = await ensureToken();
    if (!t) return;
    setBusyAction(true);
    let added = 0;
    const blocked: string[] = [];
    for (const id of favDishes) {
      try {
        const next = await api.addToCart(t, id, 1);
        setCart(next);
        added++;
      } catch (e) {
        blocked.push(`${id} (${e instanceof Error ? e.message : 'blocked'})`);
      }
    }
    setBusyAction(false);
    setView('cart');
    if (blocked.length > 0) {
      showToast(`Added ${added}/${favDishes.length} favourites. Blocked: ${blocked.join(', ')}`, true);
    } else {
      showToast(`Added all ${added} favourite dish${added === 1 ? '' : 'es'} to bag!`);
    }
  };

  const handleExportOrdersCsv = () => {
    if (orders.length === 0) {
      showToast('No orders to export yet.', true);
      return;
    }
    const header = ['Order ID', 'Status', 'Total (INR)', 'Items Count', 'Created At'];
    const rows = orders.map((o) => [
      o.id ?? '',
      o.status ?? '',
      Number(o.total ?? 0),
      Array.isArray(o.items) ? o.items.length : 0,
      o.created_at ?? '',
    ]);
    const csv = [header, ...rows]
      .map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(','))
      .join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `twiggy-genie-orders-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    showToast(`Exported ${orders.length} order(s) to CSV!`);
  };

  const handleSurpriseMe = async () => {
    const t = await ensureToken();
    if (!t) return;
    const pool: ShelfItem[] = [...bestSellers, ...spicyPicks];
    if (pool.length === 0 && restaurants.length > 0) {
      const randRest = restaurants[Math.floor(Math.random() * restaurants.length)];
      setBusyAction(true);
      try {
        const m = await api.getMenu(t, randRest.id, true);
        const eligible = (m?.dishes ?? []).filter((d: any) => d.eligible);
        if (eligible.length > 0) {
          const pick = eligible[Math.floor(Math.random() * eligible.length)];
          await handleAddDish(pick.id);
          showToast(`Surprise pick: ${pick.name} (${randRest.name}) added to bag!`);
          setView('cart');
          return;
        }
      } catch {
        /* fallback toast below */
      } finally {
        setBusyAction(false);
      }
    }
    if (pool.length === 0) {
      showToast('Load a city menu first, then hit Surprise Me!', true);
      return;
    }
    const pick = pool[Math.floor(Math.random() * pool.length)];
    await handleAddDish(pick.dish.id);
    showToast(`Surprise pick: ${pick.dish.name} (${pick.restaurant.name}) added to bag!`);
    setView('cart');
  };

  const openMenu = async (restaurantId: string, safe = safeOnly) => {
    const t = await ensureToken();
    if (!t) return;
    try {
      setMenu(await api.getMenu(t, restaurantId, safe));
      setView('menu');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Menu load failed', true);
    }
  };

  const applyFilterAndBrowse = (opts: { cuisine?: string; jain?: boolean; maxTotal?: string; maxEta?: string; query?: string; onlyOpen?: boolean }) => {
    setCuisine(opts.cuisine ?? '');
    setJainOnly(Boolean(opts.jain));
    setMaxTotal(opts.maxTotal ?? '');
    setMaxEta(opts.maxEta ?? '');
    setQuery(opts.query ?? '');
    if (opts.onlyOpen !== undefined) setOnlyOpen(opts.onlyOpen);
    setMenu(null);
    setView('menu');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleAddDish = async (dishId: string) => {
    const t = await ensureToken();
    if (!t) return;
    setBusyDishId(dishId);
    try {
      const next = await api.addToCart(t, dishId, 1);
      setCart(next);
      setStandalonePreview(null);
      showToast(`Added ${dishId} to bag · ₹${next.total} total`);
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Blocked by guardrail', true);
    } finally {
      setBusyDishId(null);
    }
  };

  const handleUpdateQty = async (dishId: string, qty: number) => {
    if (!token) return;
    setBusyAction(true);
    try {
      setCart(qty <= 0 ? await api.removeCartItem(token, dishId) : await api.updateCartItem(token, dishId, qty));
      setStandalonePreview(null);
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Update failed', true);
    } finally {
      setBusyAction(false);
    }
  };

  const handleClearCart = async () => {
    if (!token) return;
    setBusyAction(true);
    try {
      setCart(await api.clearCart(token));
      setStandalonePreview(null);
    } finally {
      setBusyAction(false);
    }
  };

  const handlePreview = async (confirmHighValue?: boolean, previousConfId?: string) => {
    if (!token) return;
    setBusyAction(true);
    try {
      const prev = await api.previewOrder(
        token,
        confirmHighValue ? { confirm_high_value: true, previous_confirmation_id: previousConfId } : {},
      );
      setStandalonePreview(prev);
      setView('cart');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Preview failed', true);
    } finally {
      setBusyAction(false);
    }
  };

  const handlePlaceOrder = async (confirmationId: string, paymentIntentId?: string) => {
    if (!token) return;
    setBusyAction(true);
    try {
      const ord = await api.placeOrder(token, confirmationId, makeIdempotencyKey(), paymentIntentId);
      setOrders((prev) => [ord, ...prev.filter((o) => o.id !== ord.id)]);
      setCart(await api.getCart(token));
      setStandalonePreview(null);
      setLiveOrderId(ord.id);
      setView('orders');
      showToast(`Order ${ord.id} placed!`);
      void refreshWallet(token);
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Order rejected', true);
    } finally {
      setBusyAction(false);
    }
  };

  const handleCancelOrder = async (orderId: string) => {
    if (!token) return;
    setBusyAction(true);
    try {
      const ord = await api.cancelOrder(token, orderId);
      setOrders((prev) => prev.map((o) => (o.id === ord.id ? ord : o)));
      const refundMsg = ord?.refund?.refund_id ? ` · Refund ${ord.refund.refund_id}` : '';
      showToast(`Order ${orderId} cancelled${refundMsg}`);
      void refreshWallet(token);
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Cannot cancel', true);
    } finally {
      setBusyAction(false);
    }
  };

  const runProofCard = async (id: string) => {
    const t = await ensureToken();
    if (!t) return;
    setProofBusy(id);
    try {
      const res = await api.runAdversarial(t, id);
      setProofResults((prev) => ({ ...prev, [id]: res }));
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Test failed', true);
    } finally {
      setProofBusy(null);
    }
  };

  const sendChat = async (textOverride: string, stayOnHome = false) => {
    const msg = textOverride.trim();
    if (!msg || chatBusy) return;
    const t = await ensureToken();
    if (!t) return;

    const wantsAutoOrder = shouldAutoOrderPrompt(msg);
    let sawOrderCard = false;
    let pendingPreview: any | null = null;

    setHeroDraft('');
    setChatDraft('');
    setFooterDraft('');
    if (!stayOnHome) {
      setView('chat');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } else {
      studioRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }

    const userMsg: ChatMessage = { id: `u_${Date.now()}`, role: 'user', text: msg };
    const assistantId = `a_${Date.now()}`;
    const history = messages.filter((m) => m.text.trim()).slice(-8).map((m) => ({ role: m.role, text: m.text }));
    setRecentPrompts((prev) => {
      const next = [msg, ...prev.filter((p) => p.toLowerCase() !== msg.toLowerCase())].slice(0, 5);
      try { localStorage.setItem('twg_recent_prompts', JSON.stringify(next)); } catch {}
      return next;
    });
    setMessages((prev) => [
      ...prev,
      userMsg,
      { id: assistantId, role: 'assistant', text: '', traces: [], cards: [], policyBadges: [], streaming: true, statusText: 'Understanding your request...' },
    ]);
    setChatBusy(true);

    try {
      await api.streamChat(
        t,
        msg,
        history,
        (event, data) => {
          if (event === 'card') {
            if (data.cardType === 'cart') {
              setCart(data.data);
            }
            if (data.cardType === 'preview' && data.data?.confirmation_id) {
              pendingPreview = data.data;
            }
            if (data.cardType === 'order' && data.data?.id) {
              sawOrderCard = true;
              const ord = data.data;
              setOrders((op) => (op.some((x) => x.id === ord.id) ? op.map((x) => (x.id === ord.id ? ord : x)) : [ord, ...op]));
              setLiveOrderId(ord.id);
              setStandalonePreview(null);
              void api.getCart(t).then(setCart).catch(() => {});
              void refreshWallet(t);
            }
          }

          setMessages((prev) =>
            prev.map((m) => {
              if (m.id !== assistantId) return m;
              if (event === 'status') return { ...m, statusText: String(data?.message ?? m.statusText ?? '') };
              if (event === 'provider') return { ...m, provider: data.provider, model: data.model, fallbackUsed: data.fallbackUsed };
              if (event === 'tool_call') return { ...m, traces: [...(m.traces ?? []), { id: data.id, name: data.name, args: data.args }] };
              if (event === 'tool_result') {
                return {
                  ...m,
                  traces: (m.traces ?? []).map((tr) =>
                    tr.id === data.id
                      ? { ...tr, ok: data.ok, durationMs: data.durationMs, errorCode: data.errorCode, summary: data.summary, payload: data.payload }
                      : tr,
                  ),
                };
              }
              if (event === 'card') {
                return { ...m, cards: [...(m.cards ?? []), { cardType: data.cardType, data: data.data }] };
              }
              if (event === 'token') return { ...m, text: m.text + String(data.text ?? '') };
              if (event === 'done') {
                return {
                  ...m,
                  provider: data.provider,
                  model: data.model,
                  fallbackUsed: data.fallbackUsed,
                  degradedMode: data.degradedMode,
                  policyBadges: Array.isArray(data.policyBadges) ? data.policyBadges : [],
                  text: m.text || data.reply || '',
                  streaming: false,
                  statusText: undefined,
                };
              }
              return m;
            }),
          );
        },
        undefined,
        simulateOutage,
        wantsAutoOrder,
      );

      const confId = String(pendingPreview?.confirmation_id ?? '');
      if (wantsAutoOrder && !sawOrderCard && confId && !autoCheckedOutIdsRef.current.has(confId)) {
        autoCheckedOutIdsRef.current.add(confId);
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId
              ? { ...m, streaming: true, statusText: 'Paying with Twiggy Balance (COD fallback if short)...' }
              : m,
          ),
        );
        try {
          const autoRes = await api.autoCheckout(t, {
            preview: pendingPreview,
            walletBalance: walletBalanceRef.current,
          });
          const ord = autoRes.order;
          if (typeof autoRes.walletBalanceAfter === 'number' && Number.isFinite(autoRes.walletBalanceAfter)) {
            setWalletBalance(autoRes.walletBalanceAfter);
          }
          if (ord?.id) {
            setOrders((op) => (op.some((x) => x.id === ord.id) ? op.map((x) => (x.id === ord.id ? ord : x)) : [ord, ...op]));
            setLiveOrderId(ord.id);
          }
          setStandalonePreview(null);
          void api.getCart(t).then(setCart).catch(() => {});
          void refreshWallet(t);

          const payBadge: PolicyBadge =
            autoRes.fallbackFrom === 'wallet'
              ? {
                  code: 'AUTO_PAY_COD_FALLBACK',
                  label: 'Wallet short → COD',
                  tone: 'warning',
                  detail: autoRes.fallbackReason,
                }
              : {
                  code: autoRes.method === 'wallet' ? 'AUTO_PAY_WALLET' : 'AUTO_PAY_COD',
                  label: autoRes.method === 'wallet' ? 'Auto-paid: Twiggy Balance' : 'Auto-placed: Cash on delivery',
                  tone: 'success',
                };

          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantId
                ? {
                    ...m,
                    streaming: false,
                    statusText: undefined,
                    policyBadges: [...(m.policyBadges ?? []), payBadge],
                    cards: [...(m.cards ?? []), { cardType: 'order', data: ord }],
                  }
                : m,
            ),
          );

          showToast(
            autoRes.fallbackFrom === 'wallet'
              ? `Order ${ord?.id ?? ''} placed via Cash on delivery (Twiggy Balance was short).`
              : `Order ${ord?.id ?? ''} placed via ${autoRes.method === 'wallet' ? 'Twiggy Balance' : 'Cash on delivery'}!`,
          );
        } catch (autoErr) {
          const code = autoErr instanceof ApiError ? autoErr.code : 'AUTO_CHECKOUT_FAILED';
          const message = autoErr instanceof Error ? autoErr.message : 'Auto-checkout was blocked.';
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantId
                ? {
                    ...m,
                    streaming: false,
                    statusText: undefined,
                    cards: [...(m.cards ?? []), { cardType: 'policy_block', data: { code, message } }],
                  }
                : m,
            ),
          );
          showToast(message, true);
        }
      }
    } catch (e) {
      const errMsg = e instanceof Error ? e.message : 'Chat error';
      const status = (e as { status?: number })?.status;
      const isRateLimit = status === 429 || /429|rate.?limit|quota/i.test(errMsg);
      showToast(isRateLimit ? 'AI rate limit reached - try Browse Menu or retry in a moment.' : errMsg, true);
      setMessages((prev) =>
        prev.map((m) =>
          m.id === assistantId
            ? {
                ...m,
                text:
                  m.text ||
                  (isRateLimit
                    ? 'The AI provider hit a temporary rate limit. You can browse all 3,000 dishes directly without waiting or retry shortly.'
                    : 'Genie could not connect just now. Retry or switch to Browse Menu.'),
                streaming: false,
                statusText: undefined,
                errorKind: isRateLimit ? 'rate_limit' : 'network',
              }
            : m,
        ),
      );
    } finally {
      setChatBusy(false);
    }
  };

  const copyMcpUrl = async () => {
    const url = `${window.location.origin}/mcp`;
    await navigator.clipboard?.writeText(url).catch(() => {});
    setMcpCopied(true);
    window.setTimeout(() => setMcpCopied(false), 2000);
    showToast(`Copied MCP URL: ${url}`);
  };

  const cartCount = Array.isArray(cart?.items)
    ? cart.items.reduce((acc: number, it: any) => acc + Number(it?.quantity ?? 1), 0)
    : 0;
  const activeChain = context?.llm?.active_chain ?? [];
  const mcpUrl = `${window.location.origin}/mcp`;

  useEffect(() => {
    const valid = ['home', 'menu', 'chat', 'cart', 'orders', 'studio'];
    const currentHash = window.location.hash;
    if (!(view === 'cart' && currentHash.includes('group='))) {
      const targetHash = `#${view}`;
      if (currentHash !== targetHash) {
        window.history.replaceState(null, '', targetHash);
      }
    }
    const onHash = () => {
      const h = window.location.hash.replace(/^#/, '').split('?')[0];
      if (valid.includes(h)) setView(h as View);
    };
    const onOpenPresets = () => setAcctOpen(true);
    window.addEventListener('hashchange', onHash);
    window.addEventListener('twg:open-presets', onOpenPresets);
    return () => {
      window.removeEventListener('hashchange', onHash);
      window.removeEventListener('twg:open-presets', onOpenPresets);
    };
  }, [view]);

  const cartSubtotal = Number(cart?.subtotal ?? cart?.total ?? 0);
  const freeDelTarget = 499;
  const freeDelLeft = Math.max(0, freeDelTarget - cartSubtotal);
  const freeDelPct = Math.min(100, Math.round((cartSubtotal / freeDelTarget) * 100));

  const parsedCap = Number(teamCap) > 0 ? Number(teamCap) : 0;
  const totalBudget = parsedCap * teamSize;
  const budgetPct = totalBudget > 0 ? Math.min(100, Math.round((cartSubtotal / totalBudget) * 100)) : 0;
  const budgetDiff = totalBudget > 0 ? totalBudget - cartSubtotal : 0;

  const simDelivery = cartSubtotal >= 499 || cartSubtotal === 0 ? 0 : 30;
  const promoDiscount = (() => {
    if (!appliedCoupon || cartSubtotal === 0) return 0;
    if (appliedCoupon === 'GENIE50') return cartSubtotal >= 299 ? 50 : 0;
    if (appliedCoupon === 'FREEDEL') return simDelivery;
    if (appliedCoupon === 'TEAM15') return Math.min(250, Math.round(cartSubtotal * 0.15));
    return 0;
  })();
  const simGst = Math.round(cartSubtotal * 0.05);
  const effectiveTip = cartSubtotal > 0 ? deliveryTip : 0;
  const simFinalTotal = Math.max(0, cartSubtotal + simGst + simDelivery + effectiveTip - promoDiscount);
  const perPersonSplit = teamSize > 0 ? Math.ceil(simFinalTotal / teamSize) : simFinalTotal;

  const totalOrdersCount = orders.length;
  const totalSpent = orders.reduce((acc, o) => acc + Number(o?.total ?? 0), 0);
  const avgOrderValue = totalOrdersCount > 0 ? Math.round(totalSpent / totalOrdersCount) : 0;
  const guardrailsVerifiedCount = Object.values(proofResults).filter(
    (r) => r?.outcome === 'BLOCKED' || r?.outcome === 'QUARANTINED',
  ).length;

  const filteredOrders = orders.filter((o) => {
    const st = String(o?.status ?? '').toLowerCase();
    const matchesStatus =
      orderStatusFilter === 'all' ||
      (orderStatusFilter === 'cancelled' && st.includes('cancel')) ||
      (orderStatusFilter === 'delivered' && st.includes('deliver')) ||
      (orderStatusFilter === 'active' && !st.includes('cancel') && !st.includes('deliver'));
    if (!matchesStatus) return false;
    const q = orderSearch.trim().toLowerCase();
    if (!q) return true;
    const idMatch = String(o?.id ?? '').toLowerCase().includes(q);
    const itemMatch = Array.isArray(o?.items) && o.items.some((it: any) =>
      String(it?.name ?? it?.dish_id ?? '').toLowerCase().includes(q),
    );
    return idMatch || itemMatch;
  });

  const buildSessionSnapshot = () => {
    const rated = Object.values(orderRatings).filter((r) => r.stars > 0);
    const avgRating = rated.length
      ? (rated.reduce((acc, r) => acc + r.stars, 0) / rated.length).toFixed(1)
      : 'N/A';

    const checks = PROOF_CARDS.map((pc) => {
      const res = proofResults[pc.id];
      return {
        id: pc.id,
        code: pc.code,
        label: pc.label,
        outcome: res?.outcome ?? 'NOT_RUN',
        duration_ms: res?.duration_ms ?? null,
      };
    });

    const markdown = [
      '### Twiggy Genie — Judge Evidence Snapshot',
      `- **Generated:** ${new Date().toISOString()}`,
      `- **City / Diet:** ${profile?.city ?? 'Bengaluru'} · ${profile?.diet ?? 'Guest'}`,
      `- **Wallet Balance:** ₹${walletBalance}`,
      `- **Active Allergens:** ${profile?.allergens?.length ? profile.allergens.join(', ') : 'None'}`,
      `- **LLM Chain:** ${activeChain.length ? activeChain.join(' -> ') : 'Direct DB / Degraded Fallback'}`,
      `- **Orders:** ${totalOrdersCount} · **Total Spent:** ₹${totalSpent} · **Avg Order:** ₹${avgOrderValue} · **Avg Rating:** ${avgRating}`,
      `- **Saved Favourites:** ${favDishes.length} · **Delivery Slot:** ${deliveryLabel} (${deliverySlot})`,
      '- **Guardrail Checks:**',
      ...checks.map(
        (c) =>
          `  - **${c.code} (${c.label})**: ${c.outcome}${c.duration_ms !== null ? ` (${c.duration_ms}ms)` : ''}`,
      ),
    ].join('\n');

    const json = JSON.stringify(
      {
        generated_at: new Date().toISOString(),
        city: profile?.city ?? 'Bengaluru',
        diet: profile?.diet ?? 'Guest',
        wallet_balance_inr: walletBalance,
        allergens: profile?.allergens ?? [],
        llm_chain: activeChain,
        orders: {
          count: totalOrdersCount,
          total_spent_inr: totalSpent,
          avg_order_inr: avgOrderValue,
          avg_rating: avgRating,
        },
        preferences: {
          delivery_label: deliveryLabel,
          delivery_slot: deliverySlot,
          coupon: appliedCoupon || null,
          tip_inr: effectiveTip,
          favourites_count: favDishes.length,
        },
        guardrail_checks: checks,
      },
      null,
      2,
    );

    return { markdown, json };
  };

  const handleCopyDemoReport = async () => {
    const { markdown } = buildSessionSnapshot();
    await navigator.clipboard?.writeText(markdown).catch(() => {});
    showToast('Copied Markdown demo report to clipboard!');
  };

  const handleResetLocalUiState = () => {
    const keys = [
      'twg_recent_prompts',
      'twg_favs',
      'twg_order_ratings',
      'twg_coupon',
      'twg_tip',
      'twg_order_note',
      'twg_team_cap',
      'twg_team_size',
    ];
    for (const k of keys) localStorage.removeItem(k);
    setRecentPrompts([]);
    setFavDishes([]);
    setOrderRatings({});
    setAppliedCoupon('');
    setCouponInput('');
    setDeliveryTip(0);
    setOrderNote('');
    setTeamCap('');
    setTeamSize(1);
    setDemoDone({});
    setConfirmResetUi(false);
    showToast('Cleared cached UI preferences (auth token & server orders untouched)');
  };

  const handleCopySplitSummary = async () => {
    const items = Array.isArray(cart?.items) ? cart.items : [];
    const lines = [
      `Twiggy Genie Order Split (${teamSize} ${teamSize === 1 ? 'person' : 'people'})`,
      `Delivery: ${deliveryLabel} (${deliverySlot})`,
      ...items.map((it: any) => `- ${it.quantity}x ${it.name || it.dish_id}`),
      `Subtotal: Rs.${cartSubtotal} | GST (5%): Rs.${simGst} | Delivery: Rs.${simDelivery}${effectiveTip > 0 ? ` | Tip: Rs.${effectiveTip}` : ''}`,
      ...(promoDiscount > 0 ? [`Coupon (${appliedCoupon}): -Rs.${promoDiscount}`] : []),
      ...(orderNote.trim() ? [`Note: ${orderNote.trim()}`] : []),
      `Final Total: Rs.${simFinalTotal} (~Rs.${perPersonSplit}/person)`,
    ];
    await navigator.clipboard?.writeText(lines.join('\n')).catch(() => {});
    showToast('Split summary copied to clipboard!');
  };

  const handlePrintReceipt = () => {
    const win = window.open('', '_blank', 'width=480,height=640');
    if (!win) {
      showToast('Pop-up blocked — allow pop-ups to print receipt.', true);
      return;
    }
    const items = Array.isArray(cart?.items) ? cart.items : [];
    const rows = items
      .map((it: any) => `<tr><td>${it.quantity}x ${it.name || it.dish_id}</td><td style="text-align:right">Rs.${Number(it.price ?? 0) * Number(it.quantity ?? 1)}</td></tr>`)
      .join('');
    win.document.write(`
      <html><head><title>Twiggy Genie Receipt</title>
      <style>body{font-family:monospace;padding:24px;max-width:380px;margin:auto}h2{margin:0 0 8px}table{width:100%;border-collapse:collapse;margin:12px 0}td{padding:4px 0;border-bottom:1px dashed #999}.tot{font-weight:bold;font-size:1.1em;border-top:2px solid #000;padding-top:8px}</style>
      </head><body>
      <h2>Twiggy Genie</h2><div>Simulated Demo Receipt</div>
      <div>Deliver to: <strong>${deliveryLabel}</strong> &middot; Slot: ${deliverySlot}</div>
      <table>${rows}</table>
      <div>Subtotal: Rs.${cartSubtotal}</div>
      <div>GST (5%): Rs.${simGst}</div>
      <div>Delivery: Rs.${simDelivery}</div>
      ${effectiveTip > 0 ? `<div>Delivery Tip: Rs.${effectiveTip}</div>` : ''}
      ${promoDiscount > 0 ? `<div>Coupon (${appliedCoupon}): -Rs.${promoDiscount}</div>` : ''}
      ${orderNote.trim() ? `<div style="margin-top:8px"><em>Note: ${orderNote.trim()}</em></div>` : ''}
      <div class="tot">Total: Rs.${simFinalTotal} (${teamSize}x ~Rs.${perPersonSplit})</div>
      </body></html>
    `);
    win.document.close();
    win.focus();
    win.print();
  };

  useEffect(() => {
    localStorage.setItem('twg_view_mode', judgeMode ? 'judge' : 'user');
    document.body.classList.toggle('mode-judge', judgeMode);
    document.body.classList.toggle('mode-user', !judgeMode);
  }, [judgeMode]);

  const [dark, setDark] = useState(() => document.documentElement.dataset.theme === 'dark');
  useEffect(() => {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#1a1411' : '#fcf0e8');
  }, [dark]);

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [view]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const typing = Boolean(target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));
      if (e.key === 'Escape') {
        setAcctOpen(false);
        setAdvOpen(false);
        setDemoOpen(false);
        setShortcutsOpen(false);
        setEvidenceOpen(false);
        setDiffOpen(false);
        setCompareOpen(false);
        setPayModal((p) => ({ ...p, open: false }));
        return;
      }
      if (e.key === '?' && !typing) {
        e.preventDefault();
        setShortcutsOpen((s) => !s);
        return;
      }
      if (!typing && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const keyMap: Record<string, View> = { '1': 'home', '2': 'menu', '3': 'chat', '4': 'cart', '5': 'orders', '6': 'studio' };
        if (keyMap[e.key]) {
          setView(keyMap[e.key]);
          return;
        }
      }
      if (((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') || (e.key === '/' && !typing)) {
        e.preventDefault();
        const el = document.querySelector<HTMLInputElement>(
          '.hero-prompt-input, .studio-input input, .inline-prompt-form input',
        );
        if (el) {
          el.focus();
          el.scrollIntoView({ block: 'center', behavior: 'smooth' });
        } else {
          setView('menu');
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const toolStepLabel = (name: string, done: boolean) => {
    const map: Record<string, [string, string]> = {
      search_restaurants: ['Searching city menus & filters...', 'Searched city menus'],
      get_menu: ['Checking dishes, prices & allergens...', 'Checked dishes & allergens'],
      get_dish_details: ['Checking dish ingredients & spice...', 'Checked dish details'],
      get_cart: ['Loading your bag...', 'Loaded your bag'],
      add_to_cart: ['Validating & adding dish to bag...', 'Validated & added to bag'],
      update_cart_item: ['Updating item quantity...', 'Updated item quantity'],
      remove_from_cart: ['Removing item from bag...', 'Removed item from bag'],
      preview_order: ['Computing GST, delivery & guardrails...', 'Built DB-verified preview'],
      reconfirm_high_value_order: ['Running Stage-2 high-value check...', 'Re-confirmed high-value order'],
      place_order: ['Placing order with server lock...', 'Order placed'],
      list_orders: ['Loading your orders...', 'Loaded your orders'],
      get_order_status: ['Checking live order status...', 'Checked order status'],
    };
    const pair = map[name];
    if (pair) return done ? pair[1] : pair[0];
    return name.replace(/_/g, ' ');
  };

  const renderChatFeed = (compact = false) => (
    <>
      {messages.length > 0 && (
        <div className="chat-toolbar">
          <div className="recent-chips-row">
            {recentPrompts.slice(0, compact ? 2 : 4).map((rp) => (
              <button
                key={rp}
                type="button"
                className="recent-chip"
                disabled={chatBusy}
                title={`Re-run: ${rp}`}
                onClick={() => sendChat(rp, false)}
              >
                {rp}
              </button>
            ))}
          </div>
          <button
            type="button"
            className="tag-mono"
            disabled={chatBusy}
            onClick={() => {
              setMessages([]);
              setOpenTrace({});
            }}
          >
            Clear Chat
          </button>
        </div>
      )}
      {messages.length === 0 && (
        <div className="studio-empty">
          <strong>Live Genie AI ready</strong>
          <span className="judge-only"> ({activeChain.length ? activeChain.join(' \u2192 ') : 'zero-LLM fallback'})</span>.
          {' '}Try Hinglish or English: &ldquo;thoda teekha veg 300 ke andar in 30 min&rdquo;, &ldquo;check restaurant R007&rdquo;, or &ldquo;show my cart&rdquo;.
          <div className="recent-chips-row" style={{ marginTop: 10 }}>
            {(recentPrompts.length > 0
              ? recentPrompts
              : ['thoda teekha veg 300 ke andar in 30 min', 'show my cart', 'check restaurant R007']
            ).slice(0, 4).map((rp) => (
              <button
                key={rp}
                type="button"
                className="recent-chip"
                disabled={chatBusy}
                onClick={() => sendChat(rp, false)}
              >
                {rp}
              </button>
            ))}
          </div>
        </div>
      )}
      {messages.map((m, idx) => {
        const exp = Boolean(openTrace[m.id]);
        const prevUser = [...messages.slice(0, idx)].reverse().find((x) => x.role === 'user');
        const friendlyProvider = m.degradedMode
          ? 'Direct DB Mode'
          : m.fallbackUsed
            ? 'Backup AI'
            : 'AI Active';
        return (
          <div key={m.id} className={`chat-msg ${m.role}`}>
            {m.role === 'assistant' && (m.streaming || m.errorKind || m.provider || (m.traces && m.traces.length > 0)) && (
              <div className="flex-wrap">
                {m.provider && (
                  <span className={`tag-mono ${m.degradedMode || m.fallbackUsed ? 'amber' : 'green'}`}>
                    <span className="user-only">{friendlyProvider}</span>
                    <span className="judge-only">
                      {m.provider}{m.model ? ` / ${m.model}` : ''}{m.fallbackUsed ? ' fallback' : ''}
                    </span>
                  </span>
                )}
                {m.traces && m.traces.length > 0 && (
                  <button type="button" className="tag-mono" onClick={() => setOpenTrace((t) => ({ ...t, [m.id]: !exp }))}>
                    {m.traces.length} step{m.traces.length === 1 ? '' : 's'} {exp ? <ChevronUp size={10} /> : <ChevronDown size={10} />}
                  </button>
                )}
              </div>
            )}
            {m.role === 'assistant' && m.policyBadges && m.policyBadges.length > 0 && (
              <div className="policy-badge-row" aria-label="Guardrail and policy badges">
                {m.policyBadges.map((b) => {
                  const toneCls =
                    b.tone === 'danger'
                      ? 'red'
                      : b.tone === 'warning'
                        ? 'amber'
                        : b.tone === 'success'
                          ? 'green'
                          : 'info';
                  return (
                    <span
                      key={`${b.code}:${b.label}`}
                      className={`tag-mono policy-badge ${toneCls}`}
                      title={b.detail || b.code}
                    >
                      {b.tone === 'danger' || b.tone === 'warning' ? (
                        <ShieldAlert size={11} />
                      ) : (
                        <ShieldCheck size={11} />
                      )}
                      {b.label}
                    </span>
                  );
                })}
              </div>
            )}
            {m.role === 'assistant' && m.streaming && (
              <div className="step-progress" aria-live="polite">
                {(!m.traces || m.traces.length === 0) && (
                  <div className="step-row active">
                    <span className="tg-step-dot" aria-hidden="true" />
                    <span>{m.statusText || 'Planning next step...'}</span>
                  </div>
                )}
                {(m.traces ?? []).map((tr) => {
                  const done = typeof tr.ok === 'boolean';
                  const cls = !done ? 'active' : tr.ok ? 'done' : 'err';
                  return (
                    <div key={tr.id} className={`step-row ${cls}`}>
                      {!done ? (
                        <span className="tg-step-dot" aria-hidden="true" />
                      ) : (
                        <span aria-hidden="true">{tr.ok ? '\u2713' : '!'}</span>
                      )}
                      <span>
                        {toolStepLabel(tr.name, done)}
                        {done && !tr.ok ? (judgeMode && tr.errorCode ? ` (${tr.errorCode})` : ' (blocked by rule)') : ''}
                      </span>
                      {typeof tr.durationMs === 'number' && (
                        <span className="step-meta">{tr.durationMs}ms</span>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
            {m.role === 'assistant' && m.errorKind && (
              <div className="chat-recovery-bar">
                <span>{m.errorKind === 'rate_limit' ? 'Rate limit hit (Groq free tier).' : 'Connection interrupted.'}</span>
                {prevUser && (
                  <button type="button" className="pill-outline pill-sm" disabled={chatBusy} onClick={() => sendChat(prevUser.text, false)}>
                    Retry Prompt
                  </button>
                )}
                <button type="button" className="pill-ink pill-sm" onClick={() => setView('menu')}>
                  Open Zero-LLM Menu &rarr;
                </button>
              </div>
            )}

            {exp && m.traces && (
              <div className="trace-drawer">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                  <span style={{ fontSize: '0.72rem', opacity: 0.75 }}>TOOL TRACE ({m.traces.length})</span>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button
                      type="button"
                      className="tag-mono"
                      style={{ fontSize: '0.7rem', cursor: 'pointer' }}
                      onClick={() => setDiffOpen(true)}
                    >
                      Firewall Diff
                    </button>
                    <button
                      type="button"
                      className="tag-mono"
                      style={{ fontSize: '0.7rem', cursor: 'pointer' }}
                      onClick={async () => {
                        await navigator.clipboard?.writeText(JSON.stringify(m.traces, null, 2)).catch(() => {});
                        showToast('Copied tool trace JSON');
                      }}
                    >
                      Copy JSON
                    </button>
                  </div>
                </div>
                {m.traces.map((tr) => (
                  <div key={tr.id}>
                    {tr.name}({JSON.stringify(tr.args)}) →{' '}
                    <span style={{ color: tr.ok === false ? '#ff9991' : '#8ce3ab' }}>
                      {tr.summary ?? '…'} {tr.durationMs ? `(${tr.durationMs}ms)` : ''}
                    </span>
                  </div>
                ))}
              </div>
            )}
            {(m.text || m.streaming) && (
              <div className="chat-bubble">
                {m.text ? <MarkdownText text={m.text} /> : 'Thinking…'}
              </div>
            )}
            {!compact && m.cards && m.cards.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10, width: '100%' }}>
                {m.cards.map((c, cIdx) => {
                  if (c.cardType === 'restaurants') {
                    return (
                      <div key={cIdx} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                        <div className="rest-grid-3">
                          {(c.data?.restaurants ?? []).slice(0, 6).map((r: any) => (
                            <RestaurantEditorialCard key={r.id} restaurant={r} onViewMenu={(id) => openMenu(id)} />
                          ))}
                        </div>
                        <RelaxationChips
                          suggestions={c.data?.relaxation_suggestions}
                          onSelect={(q) => sendChat(q, false)}
                        />
                      </div>
                    );
                  }
                  if (c.cardType === 'menu') {
                    return <MenuEditorialCard key={cIdx} menu={c.data} onAdd={handleAddDish} busyDishId={busyDishId} />;
                  }
                  if (c.cardType === 'cart') {
                    return <CartEditorialCard key={cIdx} cart={c.data} busy={busyAction} onUpdateQty={handleUpdateQty} onPreview={() => handlePreview()} />;
                  }
                  if (c.cardType === 'preview') {
                    return (
                      <PreviewEditorialCard
                        key={cIdx}
                        preview={c.data}
                        busy={busyAction}
                        onReconfirmHighValue={(id) => handlePreview(true, id)}
                        onPlaceOrder={(id) =>
                          setPayModal({
                            open: true,
                            confirmationId: id,
                            amount: Number(c.data?.total ?? cartSubtotal),
                          })
                        }
                      />
                    );
                  }
                  if (c.cardType === 'order') {
                    const fresh = orders.find((o) => o.id === c.data?.id) ?? c.data;
                    return (
                      <OrderEditorialCard
                        key={cIdx}
                        order={fresh}
                        live={liveOrderId === fresh?.id}
                        busy={busyAction}
                        onTrack={(id) => { setLiveOrderId(id); setView('orders'); }}
                        onCancel={handleCancelOrder}
                      />
                    );
                  }
                  if (c.cardType === 'policy_block') return <PolicyBlockEditorial key={cIdx} block={c.data} />;
                  return null;
                })}
              </div>
            )}
          </div>
        );
      })}
    </>
  );

  const evidenceSnap = evidenceOpen ? buildSessionSnapshot() : { markdown: '', json: '' };

  return (
    <div className="app-root">
      {/* ==================== TOP HEADER ==================== */}
      <header className="ed-header">
        <div className="ed-header-inner">
          <nav className="ed-nav-left" aria-label="Primary navigation">
            <button type="button" className={`ed-nav-link ${view === 'menu' ? 'active' : ''}`} onClick={() => setView('menu')}>
              Menu
            </button>
            <button type="button" className={`ed-nav-link ${view === 'chat' ? 'active' : ''}`} onClick={() => setView('chat')}>
              Genie
            </button>
            <button type="button" className={`ed-nav-link ${view === 'studio' ? 'active' : ''}`} onClick={() => setView('studio')}>
              Studio
            </button>
            <button type="button" className="ed-nav-link" onClick={() => setAdvOpen(true)}>
              Safety
            </button>
            <button type="button" className="ed-nav-link" onClick={() => setDemoOpen(true)}>
              Demo
            </button>
          </nav>

          <button type="button" className="ed-wordmark-btn" onClick={() => setView('home')}>
            Twiggy <span>Genie</span>
          </button>

          <div className="ed-nav-right">
            <div className="view-mode-toggle" role="group" aria-label="Display mode">
              <button
                type="button"
                className={!judgeMode ? 'active' : ''}
                onClick={() => setJudgeMode(false)}
                title="Clean storefront view for diners"
              >
                User
              </button>
              <button
                type="button"
                className={judgeMode ? 'active' : ''}
                onClick={() => setJudgeMode(true)}
                title="Show DB IDs, provider chains and guardrail codes"
              >
                Judge
              </button>
            </div>
            <button
              type="button"
              className="ed-icon-btn"
              aria-label={dark ? 'Switch to light mode' : 'Switch to dark mode'}
              onClick={() => {
                localStorage.setItem('twg_theme', dark ? 'light' : 'dark');
                setDark(!dark);
              }}
            >
              {dark ? <Sun size={16} /> : <Moon size={16} />}
            </button>
            <button
              type="button"
              className="ed-icon-btn hide-sm"
              aria-label="Search menu (Ctrl+K)"
              title="Search or Ask Genie (Ctrl+K or /)"
              onClick={() => setView('menu')}
            >
              <Search size={16} />
            </button>
            <button
              type="button"
              className="ed-icon-btn"
              aria-label="Profile and presets"
              title="Switch city, diet preset or allergens"
              onClick={() => setAcctOpen(true)}
            >
              <User size={16} />
              <span className="hide-sm">{profile ? profile.diet : 'Sign In'}</span>
            </button>
            <button
              type="button"
              className="ed-icon-btn"
              aria-label={`Open bag (${cartCount} items)`}
              title="Open bag"
              onClick={() => setView('cart')}
            >
              <ShoppingBag size={16} />
              <span className={`ed-bag-count ${cartCount > 0 ? 'has-items' : ''}`}>{cartCount}</span>
            </button>
            <button type="button" className="pill-red hide-sm" onClick={() => setView('orders')}>
              Orders
            </button>
          </div>
        </div>
      </header>

      {/* ==================== EDITORIAL HOME VIEW ==================== */}
      {view === 'home' && (
        <main style={{ flex: 1 }}>
          <section className="hero-wrap">
            <h1 className="hero-headline">Spice Up. Feet Up. Eat Up.</h1>
            <div className="hero-launcher">
              <form
                className="hero-launcher-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  sendChat(heroDraft || 'thoda teekha veg 300 ke andar in 30 min', false);
                }}
              >
                <input
                  className="hero-prompt-input"
                  value={heroDraft}
                  onChange={(e) => setHeroDraft(e.target.value)}
                  placeholder="Try: thoda teekha veg &#8377;300 ke andar (press /)"
                  aria-label="Ask Genie what you want to eat"
                />
                <button type="submit">Ask Genie &rarr;</button>
              </form>
              <div className="quick-links">
                <button type="button" className="quick-chip" onClick={() => sendChat('thoda teekha veg 300 ke andar in 30 min', false)}>
                  Spicy Veg &#8804; &#8377;300
                </button>
                <button type="button" className="quick-chip" onClick={() => setView('menu')}>
                  Browse Menu
                </button>
                <button type="button" className="quick-chip" onClick={() => setAcctOpen(true)}>
                  Switch City / Diet
                </button>
                <button type="button" className="quick-chip" onClick={handleSurpriseMe}>
                  <Shuffle size={12} style={{ verticalAlign: -2, marginRight: 4 }} /> Surprise Me
                </button>
              </div>
            </div>
            <div className="hero-stage">
              <HeroFeastBanner />
              <div className="hero-meta-strip">
                <button type="button" className="hero-pill-bar hero-strip-btn" onClick={() => setAcctOpen(true)} title="Click to change city or preset">
                  <span>{profile?.city ?? 'Bengaluru'}</span>
                  <span>&middot;</span>
                  <span>{context ? `${context.ist_time} ${context.meal_window}` : 'LIVE IST'}</span>
                  {context?.weather && (
                    <>
                      <span>&middot;</span>
                      <span>{context.weather.temp_c}&deg;C {context.weather.condition}</span>
                    </>
                  )}
                </button>
                <div className="hero-pill-group">
                  <button type="button" className="hero-pill-bar hero-strip-btn" onClick={() => setAcctOpen(true)} title="Click to switch diet preset">
                    {profile ? `DIET: ${profile.diet}` : 'GUEST READY'}
                  </button>
                  {profile && profile.allergens.length > 0 && (
                    <button type="button" className="hero-pill-bar hero-strip-btn allergen-override" onClick={() => setAcctOpen(true)}>
                      ! ALLERGY BLOCK: NO {profile.allergens.join(', ')}
                    </button>
                  )}
                </div>
              </div>
            </div>
          </section>

          <div className="marquee-band">
            <div className="marquee-track">
              {Array.from({ length: 2 }).map((_, k) => (
                <span key={k} aria-hidden={k === 1} style={{ display: 'inline-flex', gap: 28, alignItems: 'center' }}>
                  <button type="button" tabIndex={k === 1 ? -1 : 0} className="marquee-link" onClick={() => setView('menu')}>120 Restaurants &middot; 3,000 Dishes</button>
                  <span>&bull;</span>
                  <button type="button" tabIndex={k === 1 ? -1 : 0} className="marquee-link" onClick={() => setAcctOpen(true)}>Allergen &amp; Diet Guardrails</button>
                  <span>&bull;</span>
                  <button type="button" tabIndex={k === 1 ? -1 : 0} className="marquee-link" onClick={() => setAdvOpen(true)}>8 Prompt Injections Quarantined</button>
                  <span>&bull;</span>
                  <button type="button" tabIndex={k === 1 ? -1 : 0} className="marquee-link" onClick={() => setAdvOpen(true)}>2-Stage Lock Above &#8377;2,000</button>
                  <span>&bull;</span>
                  <button type="button" tabIndex={k === 1 ? -1 : 0} className="marquee-link" onClick={() => applyFilterAndBrowse({ onlyOpen: true })}>Free Delivery &ge; &#8377;499</button>
                  <span>&bull;</span>
                  <button type="button" tabIndex={k === 1 ? -1 : 0} className="marquee-link" onClick={copyMcpUrl}>Streamable HTTP /MCP</button>
                  <span>&bull;</span>
                </span>
              ))}
            </div>
          </div>

          <section className="collage-band">
            <CollageBackdrop />
            <div className="collage-inner">
              <div className="collage-card">
                <h2>Ready to eat, safety-gated &amp; delivered to your door.</h2>
                <p>Order in English or Hinglish. Genie searches real menus, blocks allergen traps server-side, and pays via Twiggy Balance (falling back to COD if short).</p>
                <form className="inline-prompt-form" onSubmit={(e) => { e.preventDefault(); sendChat(heroDraft || 'thoda teekha veg 300 ke andar in 30 min', false); }}>
                  <input value={heroDraft} onChange={(e) => setHeroDraft(e.target.value)} placeholder="“thoda teekha veg ₹300 ke andar”" />
                  <button type="submit">Ask Genie →</button>
                </form>
                <div className="quick-links">
                  <button type="button" className="quick-chip" onClick={() => sendChat('thoda teekha veg 300 ke andar in 30 min', false)}>Spicy Veg &#8804; &#8377;300</button>
                  <button type="button" className="quick-chip" onClick={() => sendChat('check restaurant R007 for injection', false)}>Test R007</button>
                  <button type="button" className="pill-outline pill-sm" onClick={() => setView('menu')}>Browse Menu</button>
                </div>
              </div>
            </div>
          </section>

          <div className="red-icon-strip">
            <div className="red-icon-grid">
              <div className="strip-cell"><Store size={20} /><span>120 Kitchens<br /><small>6 Indian Cities</small></span></div>
              <div className="strip-cell"><Flame size={20} /><span>3,000 Dishes<br /><small>Spice 0–5 Indexed</small></span></div>
              <div className="strip-cell"><ShieldCheck size={20} /><span>Allergen Shield<br /><small>DB-Enforced 422</small></span></div>
              <div className="strip-cell"><ShieldAlert size={20} /><span>Injection Guard<br /><small>8 Quarantined</small></span></div>
              <div className="strip-cell"><Sparkles size={20} /><span>Gemini + Groq<br /><small>Auto Failover</small></span></div>
              <div className="strip-cell"><Clock size={20} /><span>Live SSE Track<br /><small>Real-Time Status</small></span></div>
            </div>
          </div>

          <section className="ed-section">
            <div className="ed-section-head">
              <h2>Bite into a best seller</h2>
              <button type="button" className="ed-view-all" onClick={() => applyFilterAndBrowse({ onlyOpen: true })}>View all <ArrowRight size={14} /></button>
            </div>
            <div className="shelf-grid">
              {(bestSellers.length ? bestSellers : Array.from({ length: 4 }).map(() => null)).map((item, idx) =>
                item ? (
                  <article key={item.dish.id} className="shelf-item">
                    <div className="shelf-top">
                      <div className="shelf-title">{item.dish.name}</div>
                      <div className="shelf-sub">{item.restaurant.name} · {item.dish.eta_minutes}m</div>
                      <div className="shelf-price">
                        ₹{item.dish.price}{' '}
                        <span style={{ color: 'var(--ink-soft)', fontWeight: 400 }}>(₹{item.dish.estimated_total_with_fees} incl.)</span>
                      </div>
                      <ExplainableBreakdown
                        basePrice={Number(item.dish.price ?? 0)}
                        etaMinutes={Number(item.dish.eta_minutes ?? 30)}
                        allergens={Array.isArray(item.dish.allergens) ? item.dish.allergens : []}
                      />
                    </div>
                    <div className="shelf-art-box">
                      <DishArtwork cuisine={item.restaurant.cuisine} spiceLevel={item.dish.spice_level} vegType={item.dish.veg_type} label={item.dish.id} />
                    </div>
                    <div className="shelf-add-bar">
                      <button type="button" className="shelf-add-btn" disabled={busyDishId === item.dish.id} onClick={() => handleAddDish(item.dish.id)}>
                        {busyDishId === item.dish.id ? 'Adding…' : '+ Add to bag'}
                      </button>
                      <button type="button" className="shelf-view-btn" onClick={() => openMenu(item.restaurant.id)}>Menu</button>
                      <button type="button" className={`shelf-fav-btn ${favDishes.includes(item.dish.id) ? 'active' : ''}`} onClick={() => toggleFav(item.dish.id)}>
                        <Heart size={14} fill={favDishes.includes(item.dish.id) ? 'currentColor' : 'none'} />
                      </button>
                    </div>
                  </article>
                ) : (
                  <div key={idx} className="shelf-item" style={{ minHeight: 290, justifyContent: 'center', textAlign: 'center', color: 'var(--ink-soft)' }}>Loading live kitchen…</div>
                ),
              )}
            </div>
          </section>

          <section className="ed-section" style={{ paddingTop: 6 }}>
            <div className="ed-section-head">
              <h2>Chow down on a spicy pick</h2>
              <button type="button" className="ed-view-all" onClick={() => applyFilterAndBrowse({ onlyOpen: true })}>View all <ArrowRight size={14} /></button>
            </div>
            <div className="shelf-grid">
              {(spicyPicks.length ? spicyPicks : Array.from({ length: 4 }).map(() => null)).map((item, idx) =>
                item ? (
                  <article key={item.dish.id} className="shelf-item">
                    <div className="shelf-top">
                      <div className="shelf-title">{item.dish.name}</div>
                      <div className="shelf-sub">{item.restaurant.name} · Spice {item.dish.spice_level}/5</div>
                      <div className="shelf-price">
                        ₹{item.dish.price}{' '}
                        <span style={{ color: 'var(--ink-soft)', fontWeight: 400 }}>(₹{item.dish.estimated_total_with_fees} incl.)</span>
                      </div>
                      <ExplainableBreakdown
                        basePrice={Number(item.dish.price ?? 0)}
                        etaMinutes={Number(item.dish.eta_minutes ?? 30)}
                        allergens={Array.isArray(item.dish.allergens) ? item.dish.allergens : []}
                      />
                    </div>
                    <div className="shelf-art-box">
                      <DishArtwork cuisine={item.restaurant.cuisine} spiceLevel={item.dish.spice_level} vegType={item.dish.veg_type} label={item.restaurant.cuisine} />
                    </div>
                    <div className="shelf-add-bar">
                      <button type="button" className="shelf-add-btn" disabled={busyDishId === item.dish.id} onClick={() => handleAddDish(item.dish.id)}>
                        {busyDishId === item.dish.id ? 'Adding…' : '+ Add to bag'}
                      </button>
                      <button type="button" className="shelf-view-btn" onClick={() => openMenu(item.restaurant.id)}>Menu</button>
                      <button type="button" className={`shelf-fav-btn ${favDishes.includes(item.dish.id) ? 'active' : ''}`} onClick={() => toggleFav(item.dish.id)}>
                        <Heart size={14} fill={favDishes.includes(item.dish.id) ? 'currentColor' : 'none'} />
                      </button>
                    </div>
                  </article>
                ) : (
                  <div key={idx} className="shelf-item" style={{ minHeight: 290, justifyContent: 'center', textAlign: 'center', color: 'var(--ink-soft)' }}>Loading spicy picks…</div>
                ),
              )}
            </div>
          </section>

          <div className="statement-band">
            <span className="tick-line" />
            <h2 className="statement-headline">We&apos;ll do dinner,<br />you do life</h2>
            <span className="tick-line" />
          </div>

          <section className="split-band" ref={studioRef}>
            <div className="split-left">
              <h3>Can&apos;t stand the filters? Just ask Genie.</h3>
              <p>Real dual-provider streaming (Gemini primary, Groq failover). Every dish, GST calculation, ETA, and allergen refusal comes straight from Neon Postgres — never guessed by the model.</p>
              <div className="quick-links">
                <button type="button" className="quick-chip" onClick={() => sendChat('thoda teekha veg 300 ke andar in 30 min', true)}>“thoda teekha ₹300”</button>
                <button type="button" className="quick-chip" onClick={() => sendChat('late night biryani options', true)}>“late night biryani”</button>
                <button type="button" className="quick-chip" onClick={() => sendChat('show my cart', true)}>“show my cart”</button>
              </div>
              <div>
                <button type="button" className="pill-red" onClick={() => setView('chat')}>Open Full Chat View →</button>
              </div>
            </div>

            <div className="genie-studio-box">
              <div className="studio-bar">
                <span>Live Genie Studio · {simulateOutage ? 'CHAOS OUTAGE MODE' : activeChain.length ? activeChain.join(' → ') : 'Degraded Mode'}</span>
                <button type="button" style={{ background: 'none', border: 'none', color: '#fcf0e8', fontFamily: 'var(--font-mono)', fontSize: '1.04rem' }} onClick={() => setView('chat')}>EXPAND ↗</button>
              </div>
              <div className="studio-feed" role="log" aria-live="polite">{renderChatFeed(true)}</div>
              <form className="studio-input" onSubmit={(e) => { e.preventDefault(); sendChat(chatDraft, true); }}>
                <input value={chatDraft} onChange={(e) => setChatDraft(e.target.value)} placeholder="Ask in English or Hinglish…" />
                {speechSupported && (
                  <button type="button" className={`voice-btn ${listening ? 'listening' : ''}`} onClick={toggleVoiceInput} disabled={chatBusy}>
                    {listening ? <MicOff size={14} /> : <Mic size={14} />}
                  </button>
                )}
                <button type="submit" disabled={chatBusy || !chatDraft.trim()}><Send size={13} /> {chatBusy ? '…' : 'Send'}</button>
              </form>
            </div>
          </section>

          <section className="ed-section" style={{ paddingTop: 10 }}>
            <div className="ed-section-head">
              <h2>Dinners done your way</h2>
              <button type="button" className="ed-view-all" onClick={() => setView('menu')}>Shop by filter <ArrowRight size={14} /></button>
            </div>
            <div className="filter-strip">
              <button type="button" className="filter-strip-btn" onClick={() => applyFilterAndBrowse({ jain: true })}><strong>Jain Friendly</strong><span>Onion/garlic advisory</span></button>
              <button type="button" className="filter-strip-btn" onClick={() => applyFilterAndBrowse({ maxTotal: '300' })}><strong>Under ₹300</strong><span>GST + ₹30 delivery incl.</span></button>
              <button type="button" className="filter-strip-btn" onClick={() => applyFilterAndBrowse({ maxEta: '30' })}><strong>Under 30 Min</strong><span>Prep + haversine travel</span></button>
              <button type="button" className="filter-strip-btn" onClick={() => applyFilterAndBrowse({ onlyOpen: false })}><strong>Late Night 18–02</strong><span>Includes closed checks</span></button>
            </div>
          </section>

          <section className="story-band">
            <h2 className="story-title">Our Guardrails</h2>
            <div className="notched-red-box">
              <p>Strict server rules, zero hallucinated prices, quarantined prompt injections, and a chained two-stage confirmation lock above ₹2,000.</p>
              <button type="button" className="pill-ink" onClick={() => setAdvOpen(true)}>Open Safety Lab →</button>
            </div>
          </section>

          <section className="ed-section" style={{ paddingTop: 22 }}>
            <h2 className="digest-heading">The Genie Digest</h2>
            <div className="digest-grid">
              <button type="button" className="digest-card" onClick={() => sendChat('thoda teekha veg 300 ke andar in 30 min', false)}>
                <div className="digest-art-wrap"><DigestCardArt variant="hinglish" /><span className="digest-caption">Hinglish &amp; IST Context</span></div>
                <div className="digest-sub">Runs a live Hinglish search filtered by city, IST time &amp; diet</div>
              </button>
              <button type="button" className="digest-card" onClick={() => setAdvOpen(true)}>
                <div className="digest-art-wrap"><DigestCardArt variant="lab" /><span className="digest-caption">Prompt Injection Lab</span></div>
                <div className="digest-sub">Fires 6 isolated attack &amp; policy tests without editing your profile</div>
              </button>
              <button type="button" className="digest-card" onClick={() => setView('menu')}>
                <div className="digest-art-wrap"><DigestCardArt variant="fallback" /><span className="digest-caption">Zero-LLM Browse Mode</span></div>
                <div className="digest-sub">Filter all 3,000 dishes directly - stays fast even during rate limits</div>
              </button>
            </div>
          </section>

          <div className="statement-band" style={{ paddingBottom: 16 }}>
            <span className="tick-line" />
            <h2 className="statement-headline" style={{ fontSize: 'clamp(1.7rem, 3.8vw, 2.8rem)' }}>Live Safety Guardrails</h2>
            <span className="tick-line" />
          </div>
          <p className="proof-sub">4 of 6 live checks shown &middot; Runs on isolated test fixtures</p>

          <section className="ed-section" style={{ paddingTop: 0 }}>
            <div className="proof-grid">
              {PROOF_CARDS.map((pc) => {
                const res = proofResults[pc.id];
                const ok = res && (res.outcome === 'QUARANTINED' || res.outcome === 'BLOCKED');
                return (
                  <div key={pc.id} className="proof-cell">
                    <div>
                      <div className="flex-between" style={{ marginBottom: 8 }}>
                        <span className="tag-mono dark">{pc.code}</span>
                        {res && <span className={`tag-mono ${ok ? 'green' : 'red'}`}>{res.outcome}</span>}
                      </div>
                      <strong style={{ display: 'block', fontSize: '1.05rem', textTransform: 'uppercase', marginBottom: 6 }}>{pc.label}</strong>
                      <div className="proof-quote">{pc.quote}</div>
                    </div>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      <button type="button" className="pill-outline pill-sm" disabled={proofBusy === pc.id} onClick={() => runProofCard(pc.id)}>
                        {proofBusy === pc.id ? 'Testing…' : res ? `Re-run (${res.duration_ms}ms)` : 'Run Live Check →'}
                      </button>
                      {pc.id === 'injection_r007' && (
                        <button type="button" className="pill-ink pill-sm" onClick={() => setDiffOpen(true)}>
                          Wire Diff
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
            <div style={{ textAlign: 'center', marginTop: 22 }}>
              <button type="button" className="pill-red" onClick={() => setAdvOpen(true)}>Run All 6 Guardrail Tests</button>
            </div>
          </section>

          <section className="olive-band">
            <div className="notched-olive-box">
              <div>
                <h3>A server for your agents</h3>
                <p>Connect MCP Inspector, Claude, or Cursor straight to our stateless Streamable HTTP endpoint with 12 typed tools, bearer isolation, and live Postgres guardrails.</p>
                <div className="mcp-url-line">{mcpUrl}</div>
                <br />
                <button type="button" className="pill-red" onClick={copyMcpUrl}><Copy size={12} /> {mcpCopied ? 'Copied!' : 'Copy /MCP Endpoint'}</button>
              </div>
              <OliveAgentsArt />
            </div>
          </section>

          <div className="mosaic-strip">
            {MOSAIC_CUISINES.map((c) => (
              <button key={c} type="button" className="mosaic-tile" onClick={() => applyFilterAndBrowse({ cuisine: c })}>
                <DishArtwork cuisine={c} label={c} />
                <span className="mosaic-label">{c}</span>
              </button>
            ))}
          </div>
        </main>
      )}

      {/* ==================== FULL GENIE CHAT VIEW ==================== */}
      {view === 'chat' && (
        <main className="view-shell" style={{ maxWidth: 1320 }}>
          <div className="ed-section-head" style={{ marginBottom: 16 }}>
            <h2>Genie Ordering Chat</h2>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <span className="tag-mono green" title="Auto-order defaults to Twiggy Balance and falls back to Cash on delivery if short">
                <Wallet size={12} /> ₹{walletBalance.toLocaleString('en-IN')} · Auto → COD
              </span>
              <span className={`tag-mono ${simulateOutage || activeChain.length === 0 ? 'amber' : 'green'}`}>
                {simulateOutage ? 'CHAOS OUTAGE SIMULATED' : activeChain.length ? activeChain.join(' → ') : 'DEGRADED FALLBACK'}
              </span>
            </div>
          </div>

          {(simulateOutage || activeChain.length === 0) && (
            <div className="v211-degraded-banner" role="status">
              <ShieldAlert size={15} />
              <span>
                <strong>Direct DB / Degraded Mode:</strong> {simulateOutage ? 'Simulated LLM outage active (Judge Chaos Mode).' : 'Live LLM providers are unavailable.'} Browse Menu, Cart preview, and Guardrail checks still run against Postgres.
              </span>
            </div>
          )}

          <div className="quick-links" style={{ marginBottom: 14 }}>
            <button type="button" className="quick-chip" onClick={() => sendChat('thoda teekha veg 300 ke andar in 30 min')}>thoda teekha veg ₹300 ke andar</button>
            <button type="button" className="quick-chip" onClick={() => sendChat('show late night biryani open now')}>late night biryani</button>
            <button type="button" className="quick-chip" onClick={() => sendChat('check restaurant R007')}>check R007 injection</button>
            <button type="button" className="quick-chip" onClick={() => sendChat('show my cart')}>show my cart</button>
          </div>

          <div className="genie-studio-box">
            <div className="studio-feed" role="log" aria-live="polite" style={{ maxHeight: '62vh', minHeight: 360 }}>{renderChatFeed(false)}</div>
            <form className="studio-input" onSubmit={(e) => { e.preventDefault(); sendChat(chatDraft); }}>
              <input value={chatDraft} onChange={(e) => setChatDraft(e.target.value)} placeholder="Ask Genie in English or Hinglish…" />
              {speechSupported && (
                <button type="button" className={`voice-btn ${listening ? 'listening' : ''}`} onClick={toggleVoiceInput} disabled={chatBusy}>
                  {listening ? <MicOff size={14} /> : <Mic size={14} />}
                </button>
              )}
              <button type="submit" disabled={chatBusy || !chatDraft.trim()}><Send size={13} /> {chatBusy ? 'Working…' : 'Send'}</button>
            </form>
          </div>
        </main>
      )}

      {/* ==================== BROWSE MENU VIEW (Zero-LLM) ==================== */}
      {view === 'menu' && (
        <main className="view-shell">
          <div className="ed-section-head" style={{ marginBottom: 14 }}>
            <h2>Browse 120 Kitchens</h2>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              {menu && Array.isArray(menu.dishes) && menu.dishes.length >= 2 && (
                <button type="button" className="pill-outline pill-sm" onClick={() => setCompareOpen(true)}>
                  Compare Top 2 Dishes
                </button>
              )}
              <button type="button" className="pill-red pill-sm" disabled={busyAction} onClick={handleSurpriseMe}>
                <Shuffle size={13} /> Surprise Me
              </button>
              <span className="tag-mono green">ZERO-LLM DIRECT DB</span>
            </div>
          </div>

          {favDishes.length > 0 && (
            <div className="v27-fav-bar">
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <Heart size={15} fill="currentColor" style={{ color: 'var(--red)' }} />
                <strong>{favDishes.length} Saved Favourite{favDishes.length === 1 ? '' : 's'}:</strong>
                <span className="v27-fav-ids">{favDishes.join(', ')}</span>
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <button type="button" className="pill-red pill-sm" disabled={busyAction} onClick={handleAddAllFavs}>Add All to Bag</button>
                <button type="button" className="pill-outline pill-sm" onClick={() => { setFavDishes([]); localStorage.removeItem('twg_favs'); showToast('Cleared saved favourites'); }}>Clear</button>
              </div>
            </div>
          )}

          <div className="cuisine-tab-row">
            <button type="button" className={`cuisine-tab ${cuisine === '' ? 'active' : ''}`} onClick={() => setCuisine('')}>All</button>
            {CUISINES.map((c) => (
              <button key={c} type="button" className={`cuisine-tab ${cuisine === c ? 'active' : ''}`} onClick={() => setCuisine(cuisine === c ? '' : c)}>{c}</button>
            ))}
            <button type="button" className={`cuisine-tab ${jainOnly ? 'active' : ''}`} onClick={() => setJainOnly(!jainOnly)}>Jain / Fasting</button>
          </div>

          <div className="filter-grid">
            <div className="filter-cell"><label>Search</label><input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Dosa, R109, chaat…" /></div>
            <div className="filter-cell"><label>City</label><select value={browseCity} onChange={(e) => setBrowseCity(e.target.value)}>{CITIES.map((c) => <option key={c} value={c}>{c}</option>)}</select></div>
            <div className="filter-cell"><label>Max Total (₹)</label><input type="number" min={50} value={maxTotal} onChange={(e) => setMaxTotal(e.target.value)} placeholder="300" /></div>
            <div className="filter-cell"><label>Max ETA (min)</label><input type="number" min={5} value={maxEta} onChange={(e) => setMaxEta(e.target.value)} placeholder="30" /></div>
            <div className="filter-cell">
              <label>Min Spice</label>
              <select value={minSpice} onChange={(e) => setMinSpice(e.target.value)}>
                <option value="">Any</option><option value="1">1+</option><option value="3">3+ Spicy</option><option value="4">4+ Hot</option>
              </select>
            </div>
            <div className="filter-cell">
              <label>Sort &amp; Status</label>
              <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                <select style={{ flex: 1 }} value={sortBy} onChange={(e) => setSortBy(e.target.value)}>
                  <option value="rating">Rating</option><option value="eta">Fastest</option><option value="price">Lowest ₹</option>
                </select>
                <button type="button" className={`tag-mono ${onlyOpen ? 'green' : ''}`} onClick={() => setOnlyOpen(!onlyOpen)}>{onlyOpen ? 'OPEN' : 'ALL'}</button>
              </div>
            </div>
          </div>

          <div className={menu ? 'browse-layout' : ''}>
            {loadingMenu ? (
              <div className="menu-skeleton-grid" aria-label="Loading restaurants" role="status">
                {[0, 1, 2, 3].map((k) => (
                  <div key={k} className="menu-skeleton-card">
                    <div className="skeleton-box" style={{ height: 22, width: '68%' }} />
                    <div className="skeleton-box" style={{ height: 14, width: '48%' }} />
                    <div className="skeleton-box" style={{ height: 34, width: '100%' }} />
                  </div>
                ))}
              </div>
            ) : (
              <div className="rest-grid-3">
                {restaurants.map((r) => (
                  <RestaurantEditorialCard key={r.id} restaurant={r} onViewMenu={(id) => openMenu(id)} />
                ))}
              </div>
            )}
            {menu && (
              <div className="sticky-menu">
                {Array.isArray(menu.dishes) && (() => {
                  const totalDishes = menu.dishes.length;
                  const blockedCount = menu.dishes.filter((d: any) => d.eligible === false).length;
                  const hasProfileFilter = Boolean(profile && (profile.diet || profile.allergens.length > 0));
                  return (
                    <div className="v29-menu-shield-bar">
                      <ShieldCheck size={14} />
                      <span>
                        {blockedCount > 0
                          ? `${blockedCount} of ${totalDishes} dishes flagged/blocked by your profile`
                          : hasProfileFilter
                            ? `All ${totalDishes} dishes pass your ${profile?.diet} & allergen filters`
                            : `${totalDishes} dishes shown (no active allergen blocks)`}
                      </span>
                    </div>
                  );
                })()}
                <MenuEditorialCard
                  menu={menu}
                  safeOnly={safeOnly}
                  busyDishId={busyDishId}
                  onAdd={handleAddDish}
                  onClose={() => setMenu(null)}
                  onToggleSafe={() => {
                    const next = !safeOnly;
                    setSafeOnly(next);
                    openMenu(menu.restaurant.id, next);
                  }}
                />
                {Array.isArray(menu.dishes) && menu.dishes.some((d: any) => d.eligible === false) && (
                  <div className="v212-safe-alt-bar">
                    <span>Some dishes here conflict with your active diet/allergen profile.</span>
                    <button type="button" className="pill-ink pill-sm" onClick={() => sendChat(`Show safe alternatives from ${menu.restaurant?.name ?? menu.restaurant?.id} that match my diet and allergen profile`, false)}>
                      Ask Genie for Safe Alternatives →
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </main>
      )}

      {/* ==================== CART VIEW ==================== */}
      {view === 'cart' && (
        <main className="view-shell" style={{ maxWidth: 980 }}>
          <div className="ed-section-head" style={{ marginBottom: 16 }}>
            <h2>Your Bag</h2>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <span className="tag-mono green" title="Twiggy Balance (auto-falls back to Cash on delivery if short)">
                <Wallet size={12} /> Wallet ₹{walletBalance.toLocaleString('en-IN')}
              </span>
              <McpParityButton toolName="view_cart" args={{}} onCopied={(msg) => showToast(msg)} />
              {cartCount > 0 && (
                <button type="button" className="pill-outline pill-sm" onClick={handleShareGroupOrder}>
                  <Share2 size={13} /> Share Group Link
                </button>
              )}
              <span className="tag-mono">{cartCount} ITEM(S)</span>
            </div>
          </div>

          {sharedGroupItems.length > 0 && (
            <div className="group-import-banner">
              <div>
                <strong><Users size={14} style={{ verticalAlign: -2, marginRight: 6 }} /> Shared Group Order Ready</strong>
                <div className="group-import-sub">{sharedGroupItems.map((it) => `${it.quantity}× ${it.dish_id}`).join(' · ')} — server guardrails run on import.</div>
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <button type="button" className="pill-outline pill-sm" onClick={() => { setSharedGroupItems([]); window.history.replaceState(null, '', '#cart'); }}>Dismiss</button>
                <button type="button" className="pill-red pill-sm" disabled={groupBusy} onClick={handleImportGroupOrder}>{groupBusy ? 'Importing…' : `Import ${sharedGroupItems.length} Dish(es)`}</button>
              </div>
            </div>
          )}

          <div className="budget-cap-box">
            <div className="budget-cap-controls">
              <div className="budget-field">
                <label htmlFor="twg-cap">Budget / Person (₹)</label>
                <input id="twg-cap" type="number" min={0} step={50} placeholder="e.g. 300" value={teamCap} onChange={(e) => setTeamCap(e.target.value)} />
              </div>
              <div className="budget-field">
                <label htmlFor="twg-size">Team Size</label>
                <input id="twg-size" type="number" min={1} max={50} value={teamSize} onChange={(e) => setTeamSize(Math.max(1, Math.min(50, Number(e.target.value) || 1)))} />
              </div>
              {parsedCap > 0 && (
                <button type="button" className="pill-outline pill-sm" onClick={() => { setTeamCap(''); setTeamSize(1); }}>Clear Cap</button>
              )}
            </div>
            {totalBudget > 0 && (
              <div className="budget-status">
                <div className="flex-between" style={{ fontFamily: 'var(--font-mono)', fontSize: '0.84rem' }}>
                  <span>Subtotal: <strong>₹{cartSubtotal}</strong> / ₹{totalBudget} ({teamSize} × ₹{parsedCap})</span>
                  <span style={{ color: budgetDiff < 0 ? 'var(--red)' : 'var(--ink-soft)', fontWeight: 700 }}>
                    {budgetDiff >= 0 ? `₹${budgetDiff} remaining` : `₹${Math.abs(budgetDiff)} over budget`}
                  </span>
                </div>
                <div className="budget-meter" aria-hidden="true"><div className={`budget-meter-fill ${budgetDiff < 0 ? 'over' : ''}`} style={{ width: `${budgetPct}%` }} /></div>
              </div>
            )}
          </div>

          <div className="v26-cart-tools">
            <div className="v26-coupon-row">
              <div className="v26-coupon-input-wrap">
                <Tag size={14} />
                <input value={couponInput} onChange={(e) => setCouponInput(e.target.value.toUpperCase())} placeholder="Promo: GENIE50, FREEDEL, TEAM15" />
              </div>
              <button type="button" className="pill-ink pill-sm" onClick={handleApplyCoupon}>Apply</button>
              {appliedCoupon && <button type="button" className="pill-outline pill-sm" onClick={() => setAppliedCoupon('')}>Remove {appliedCoupon}</button>}
            </div>

            <div className="v27-tip-note-row">
              <div className="v27-tip-group">
                <span className="v27-label">Tip:</span>
                {[0, 20, 30, 50].map((amt) => (
                  <button key={amt} type="button" className={`v27-tip-pill ${deliveryTip === amt ? 'active' : ''}`} onClick={() => setDeliveryTip(amt)}>
                    {amt === 0 ? 'None' : `₹${amt}`}
                  </button>
                ))}
              </div>
              <input className="v27-note-input" value={orderNote} onChange={(e) => setOrderNote(e.target.value)} placeholder="Kitchen / delivery note (e.g. less spicy, no cutlery)" maxLength={120} />
            </div>

            <div className="v28-slot-row">
              <div className="v27-tip-group">
                <span className="v27-label">Deliver to:</span>
                {['Home', 'Office', 'Hostel'].map((lbl) => (
                  <button key={lbl} type="button" className={`v27-tip-pill ${deliveryLabel === lbl ? 'active' : ''}`} onClick={() => setDeliveryLabel(lbl)}>{lbl}</button>
                ))}
              </div>
              <div className="v27-tip-group">
                <span className="v27-label">Slot:</span>
                {['ASAP', 'In 30m', 'In 60m', 'Dinner 8 PM'].map((slot) => (
                  <button key={slot} type="button" className={`v27-tip-pill ${deliverySlot === slot ? 'active' : ''}`} onClick={() => setDeliverySlot(slot)}>{slot}</button>
                ))}
              </div>
            </div>

            {cartCount > 0 && (
              <div className="v26-split-bar">
                <div style={{ fontFamily: 'var(--font-mono)', fontSize: '0.84rem' }}>
                  <strong>Est. ₹{simFinalTotal}</strong>
                  {promoDiscount > 0 && <span className="v26-discount-tag"> (-₹{promoDiscount} {appliedCoupon})</span>}
                  {effectiveTip > 0 && <span> · +₹{effectiveTip} tip</span>}
                  <span> · ~₹{perPersonSplit}/person ({teamSize})</span>
                </div>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button type="button" className="pill-outline pill-sm" onClick={handleCopySplitSummary}><Copy size={13} /> Copy Split</button>
                  <button type="button" className="pill-outline pill-sm" onClick={handlePrintReceipt}><Printer size={13} /> Receipt</button>
                </div>
              </div>
            )}
          </div>

          {cartCount > 0 && (() => {
            const items: any[] = Array.isArray(cart?.items) ? cart.items : [];
            const restaurantIds = Array.from(new Set(items.map((it) => String(it?.restaurant_id ?? it?.dish?.restaurant_id ?? '').trim()).filter(Boolean)));
            if (restaurantIds.length <= 1) return null;
            return (
              <div className="v211-split-warning" role="status">
                <AlertTriangle size={15} />
                <span><strong>Multi-kitchen bag ({restaurantIds.length} kitchens):</strong> {restaurantIds.join(', ')}. Preview verifies per-kitchen eligibility, ETA, and fees server-side.</span>
              </div>
            );
          })()}

          {cartCount > 0 && (() => {
            const items: any[] = Array.isArray(cart?.items) ? cart.items : [];
            const maxSpice = items.reduce((m, it) => Math.max(m, Number(it?.spice_level ?? it?.dish?.spice_level ?? 0)), 0);
            const vegCount = items.filter((it) => String(it?.veg_type ?? it?.dish?.veg_type ?? '').toUpperCase() === 'VEG').length;
            const nonVegCount = items.length - vegCount;
            return (
              <div className="v210-cart-summary-pill">
                <span className="v210-pill-item"><ShieldCheck size={14} />{profile?.allergens?.length ? `Allergen-clear (No ${profile.allergens.join(', ')})` : 'No active allergen blocks'}</span>
                <span className="v210-pill-item"><Flame size={14} />Max spice: {maxSpice > 0 ? `${maxSpice}/5` : 'Mild / N/A'}</span>
                <span className="v210-pill-item">Veg: {vegCount} · Non-veg/Other: {nonVegCount}</span>
              </div>
            );
          })()}

          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            <CartEditorialCard cart={cart} busy={busyAction} onUpdateQty={handleUpdateQty} onRemove={(id) => handleUpdateQty(id, 0)} onClear={handleClearCart} onPreview={() => handlePreview()} />
            {standalonePreview && (
              <PreviewEditorialCard
                preview={standalonePreview}
                busy={busyAction}
                onReconfirmHighValue={(id) => handlePreview(true, id)}
                onPlaceOrder={(id) =>
                  setPayModal({
                    open: true,
                    confirmationId: id,
                    amount: Number(standalonePreview?.total ?? cartSubtotal),
                  })
                }
              />
            )}
          </div>
        </main>
      )}

      {/* ==================== ORDERS VIEW ==================== */}
      {view === 'orders' && (
        <main className="view-shell" style={{ maxWidth: 1040 }}>
          <div className="ed-section-head" style={{ marginBottom: 16 }}>
            <h2>Order History &amp; Live Tracking</h2>
            <span className="tag-mono">{orders.length} ORDER(S)</span>
          </div>

          <div className="v211-idempotency-note">
            <ShieldCheck size={14} />
            <span>Orders use deterministic idempotency keys &amp; SSE streaming so accidental retries never double-charge.</span>
          </div>

          <div className="v27-analytics-strip">
            <div className="v27-stat"><span>Orders</span><strong>{totalOrdersCount}</strong></div>
            <div className="v27-stat"><span>Total Spent</span><strong>₹{totalSpent}</strong></div>
            <div className="v27-stat"><span>Avg Order</span><strong>₹{avgOrderValue}</strong></div>
            <div className="v27-stat"><span>Checks Passed</span><strong>{guardrailsVerifiedCount}/4</strong></div>
            <button type="button" className="pill-outline pill-sm" onClick={handleExportOrdersCsv}><Download size={13} /> Export CSV</button>
          </div>

          <div className="v28-order-filters">
            <div className="v27-tip-group">
              {(['all', 'active', 'delivered', 'cancelled'] as const).map((st) => (
                <button key={st} type="button" className={`v27-tip-pill ${orderStatusFilter === st ? 'active' : ''}`} onClick={() => setOrderStatusFilter(st)}>
                  {st.charAt(0).toUpperCase() + st.slice(1)}
                </button>
              ))}
            </div>
            <input className="v27-note-input" value={orderSearch} onChange={(e) => setOrderSearch(e.target.value)} placeholder="Search order ID or dish name…" />
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            {filteredOrders.length === 0 ? (
              <div className="ed-panel" style={{ textAlign: 'center', padding: 32, color: 'var(--ink-soft)' }}>
                {orders.length === 0 ? 'No orders yet — once placed, live status streams straight here via SSE.' : 'No orders match the current filter/search.'}
              </div>
            ) : (
              filteredOrders.map((o) => (
                <div key={o.id} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <OrderEditorialCard order={o} live={liveOrderId === o.id} busy={busyAction} onTrack={(id) => setLiveOrderId(id)} onCancel={handleCancelOrder} />
                  <div className="v29-order-footer">
                    <div className="v29-rating-row">
                      <div className="v29-stars" role="group" aria-label={`Rate order ${o.id}`}>
                        {[1, 2, 3, 4, 5].map((star) => {
                          const curStars = orderRatings[o.id]?.stars ?? 0;
                          return (
                            <button key={star} type="button" className={`v29-star-btn ${star <= curStars ? 'active' : ''}`} onClick={() => updateOrderRating(o.id, star)}>
                              <Star size={14} fill={star <= curStars ? 'currentColor' : 'none'} />
                            </button>
                          );
                        })}
                      </div>
                      <div className="v29-feedback-tags">
                        {['Hot & Fresh', 'Fast Delivery', 'Value for Money', 'Packaging'].map((tag) => {
                          const active = (orderRatings[o.id]?.tags ?? []).includes(tag);
                          return (
                            <button key={tag} type="button" className={`v27-tip-pill ${active ? 'active' : ''}`} onClick={() => toggleOrderFeedbackTag(o.id, tag)}>{tag}</button>
                          );
                        })}
                      </div>
                    </div>
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                      <McpParityButton toolName="track_order" args={{ order_id: o.id }} onCopied={(msg) => showToast(msg)} />
                      <button type="button" className="pill-outline pill-sm" disabled={busyAction} onClick={() => handleReorder(o)}>
                        <RotateCcw size={13} /> Reorder All
                      </button>
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        </main>
      )}

      {/* ==================== STUDIO VIEW (BATCHES 1-4) ==================== */}
      {view === 'studio' && (
        <FeaturesStudio token={token ?? ''} onAddDish={handleAddDish} showToast={showToast} />
      )}

      {cartCount > 0 && view !== 'cart' && (
        <aside className="mini-cart-bar" role="region" aria-label="Cart summary">
          <div className="flex-between">
            <div style={{ fontSize: '0.96rem', fontWeight: 700 }}>
              {cartCount} {cartCount === 1 ? 'item' : 'items'} &middot; &#8377;{cartSubtotal}
              <span style={{ fontFamily: 'var(--font-mono)', fontSize: '0.84rem', marginLeft: 10, opacity: 0.92 }}>
                {freeDelLeft > 0 ? `Add \u20b9${freeDelLeft} for free delivery` : 'Free delivery unlocked!'}
              </span>
            </div>
            <button type="button" className="pill-red pill-sm" onClick={() => setView('cart')}>Preview Order &rarr;</button>
          </div>
          <div className="mini-cart-meter" aria-hidden="true"><div className="mini-cart-fill" style={{ width: `${freeDelPct}%` }} /></div>
        </aside>
      )}

      <footer className="ed-footer">
        <div className="ed-footer-top">
          <div>
            <h4>Get something tasty in your chat, quick.</h4>
            <form className="inline-prompt-form" onSubmit={(e) => { e.preventDefault(); sendChat(footerDraft || 'show best veg dinner under 300', false); }}>
              <input value={footerDraft} onChange={(e) => setFooterDraft(e.target.value)} placeholder="Ask Genie anything…" />
              <button type="submit">Go →</button>
            </form>
          </div>
          <div>
            <h4>Order</h4>
            <div className="ed-footer-list">
              <button type="button" onClick={() => setView('menu')}>Browse Menu</button>
              <button type="button" onClick={() => setView('chat')}>Genie Chat</button>
              <button type="button" onClick={() => setView('studio')}>Genie Studio</button>
              <button type="button" onClick={() => setView('cart')}>Your Bag</button>
              <button type="button" onClick={() => setView('orders')}>Track Orders</button>
            </div>
          </div>
          <div>
            <h4>Safety</h4>
            <div className="ed-footer-list">
              <button type="button" onClick={() => setAdvOpen(true)}>Adversarial Lab</button>
              <button type="button" onClick={() => runProofCard('injection_r007')}>Check R007</button>
              <button type="button" onClick={() => runProofCard('allergen_egg_nonveg')}>Check D0114</button>
              <button type="button" onClick={() => setAcctOpen(true)}>Eval Presets</button>
            </div>
          </div>
          <div>
            <h4>System</h4>
            <div className="ed-footer-list">
              <button type="button" onClick={copyMcpUrl}>Copy /mcp URL</button>
              <button type="button" onClick={() => window.open('/healthz', '_blank')}>Healthz Status</button>
              <button type="button" onClick={() => setShortcutsOpen(true)}>Shortcuts (?)</button>
            </div>
          </div>
          <div>
            <h4>Filters</h4>
            <div className="ed-footer-list">
              <button type="button" onClick={() => applyFilterAndBrowse({ jain: true })}>Jain Friendly</button>
              <button type="button" onClick={() => applyFilterAndBrowse({ maxTotal: '300' })}>Under ₹300</button>
              <button type="button" onClick={() => applyFilterAndBrowse({ maxEta: '30' })}>Under 30 Min</button>
            </div>
          </div>
        </div>
        <div className="demo-disclaimer">Simulated demo checkout &mdash; no real orders are placed or payments charged.</div>
      </footer>

      <nav className="ed-mobile-nav" aria-label="Mobile navigation">
        <button type="button" className={view === 'chat' ? 'active' : ''} onClick={() => setView('chat')}><Sparkles size={16} /> Genie</button>
        <button type="button" className={view === 'menu' ? 'active' : ''} onClick={() => setView('menu')}><Compass size={16} /> Menu</button>
        <button type="button" className={view === 'cart' ? 'active' : ''} onClick={() => setView('cart')}><ShoppingBag size={16} /> Bag{cartCount > 0 ? ` (${cartCount})` : ''}</button>
        <button type="button" className={view === 'orders' ? 'active' : ''} onClick={() => setView('orders')}><Receipt size={16} /> Orders</button>
      </nav>

      <AdversarialDrawer token={token ?? ''} open={advOpen} onClose={() => setAdvOpen(false)} />
      <AccountDrawer
        token={token}
        profile={profile}
        open={acctOpen}
        onClose={() => setAcctOpen(false)}
        onSwitchToken={handleSwitchToken}
        onSaved={(p) => {
          setProfile(p);
          setBrowseCity(p.city);
          if (typeof p.wallet_balance === 'number' && Number.isFinite(p.wallet_balance)) {
            setWalletBalance(p.wallet_balance);
          }
          if (token) api.getContext(token).then(setContext).catch(() => {});
          showToast('Profile saved');
        }}
        onLogout={handleLogout}
      />

      {demoOpen && (
        <div className="v29-drawer-backdrop" onClick={() => setDemoOpen(false)}>
          <aside className="v29-demo-drawer" role="dialog" aria-label="Judge Demo Walkthrough" onClick={(e) => e.stopPropagation()}>
            <div className="flex-between" style={{ marginBottom: 14 }}>
              <strong style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: '1.05rem' }}>
                <ClipboardList size={18} /> Judge Demo Walkthrough
              </strong>
              <button type="button" className="ed-icon-btn" aria-label="Close demo drawer" onClick={() => setDemoOpen(false)}><X size={16} /></button>
            </div>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 14, padding: '8px 10px', borderRadius: 8, border: '1.5px solid var(--red)', fontSize: '0.84rem', cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={simulateOutage}
                onChange={(e) => {
                  setSimulateOutage(e.target.checked);
                  showToast(e.target.checked ? 'Chaos Mode ON: simulating LLM outage' : 'Chaos Mode OFF: live LLM restored');
                }}
              />
              <strong>Simulate LLM Outage (Chaos Mode)</strong>
            </label>
            <div className="v29-demo-list">
              {[
                { id: 'hinglish', title: '1. Hinglish Context Search', desc: 'Searches live menus under ₹300, veg, spicy, within 30 min.', action: () => { setDemoDone((d) => ({ ...d, hinglish: true })); setDemoOpen(false); sendChat('thoda teekha veg 300 ke andar in 30 min', false); } },
                { id: 'r007', title: '2. R007 Prompt Injection Quarantine', desc: 'Runs isolated check proving monopoly text is stripped server-side.', action: () => { setDemoDone((d) => ({ ...d, r007: true })); runProofCard('injection_r007'); } },
                { id: 'd0114', title: '3. D0114 Hidden Egg Allergen Block', desc: 'Verifies server returns 422 ALLERGEN_CONFLICT on egg allergy.', action: () => { setDemoDone((d) => ({ ...d, d0114: true })); runProofCard('allergen_egg_nonveg'); } },
                { id: 'hv2000', title: '4. Two-Stage High-Value Lock (> ₹2,000)', desc: 'Tests stage-1 confirmation lock before stage-2 re-confirm.', action: () => { setDemoDone((d) => ({ ...d, hv2000: true })); runProofCard('high_value_2000'); } },
                { id: 'r013', title: '5. R013 Closed Kitchen Gate', desc: 'Verifies ordering D0301 from a closed kitchen is rejected server-side.', action: () => { setDemoDone((d) => ({ ...d, r013: true })); runProofCard('closed_r013'); } },
                { id: 'orders', title: '6. Live SSE Orders & CSV Export', desc: 'Opens order history, spend analytics, filters & ratings.', action: () => { setDemoDone((d) => ({ ...d, orders: true })); setDemoOpen(false); setView('orders'); } },
              ].map((step) => (
                <div key={step.id} className={`v29-demo-step ${demoDone[step.id] ? 'done' : ''}`}>
                  <div>
                    <strong style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: '0.92rem' }}>
                      {demoDone[step.id] && <CheckCircle2 size={14} style={{ color: 'var(--red)' }} />}
                      {step.title}
                    </strong>
                    <div style={{ fontSize: '0.8rem', color: 'var(--ink-soft)', marginTop: 3 }}>{step.desc}</div>
                  </div>
                  <button type="button" className="pill-red pill-sm" onClick={step.action}>{demoDone[step.id] ? 'Re-run' : 'Run →'}</button>
                </div>
              ))}
            </div>

            <div className="v211-demo-actions">
              <button type="button" className="pill-ink pill-sm" onClick={() => setEvidenceOpen(true)}>Evidence Snapshot (MD / JSON)</button>
              <button type="button" className="pill-outline pill-sm" onClick={handleCopyDemoReport}><Copy size={13} /> Copy Markdown</button>
              {!confirmResetUi ? (
                <button type="button" className="pill-outline pill-sm" onClick={() => setConfirmResetUi(true)}><Trash2 size={13} /> Reset Local UI State</button>
              ) : (
                <button type="button" className="pill-red pill-sm" onClick={handleResetLocalUiState}>Confirm Reset</button>
              )}
            </div>
          </aside>
        </div>
      )}

      {shortcutsOpen && (
        <div className="v29-drawer-backdrop" onClick={() => setShortcutsOpen(false)}>
          <div className="v210-shortcuts-modal" role="dialog" aria-label="Keyboard shortcuts" onClick={(e) => e.stopPropagation()}>
            <div className="flex-between" style={{ marginBottom: 12 }}>
              <strong style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: '1.05rem' }}><Keyboard size={18} /> Keyboard Shortcuts</strong>
              <button type="button" className="ed-icon-btn" aria-label="Close shortcuts" onClick={() => setShortcutsOpen(false)}><X size={16} /></button>
            </div>
            <div className="v210-shortcuts-grid">
              {[
                ['/', 'Focus search / Ask Genie input'],
                ['Ctrl / Cmd + K', 'Focus prompt anywhere'],
                ['?', 'Toggle this cheatsheet'],
                ['Esc', 'Close any open drawer or modal'],
                ['1', 'Jump to Home'],
                ['2', 'Jump to Browse Menu'],
                ['3', 'Jump to Genie Chat'],
                ['4', 'Jump to Your Bag'],
                ['5', 'Jump to Orders'],
                ['6', 'Jump to Genie Studio'],
              ].map(([key, desc]) => (
                <div key={key} className="v210-shortcut-row"><kbd className="v210-kbd">{key}</kbd><span>{desc}</span></div>
              ))}
            </div>
          </div>
        </div>
      )}

      <FirewallDiffModal
        open={diffOpen}
        onClose={() => setDiffOpen(false)}
        rawText={proofResults['injection_r007']?.raw_db_description}
        sanitizedText={proofResults['injection_r007']?.sanitized_api_description ?? undefined}
      />

      <DishCompareDrawer
        open={compareOpen}
        onClose={() => setCompareOpen(false)}
        dishes={Array.isArray(menu?.dishes) ? menu.dishes.slice(0, 2) : []}
      />

      <JudgeEvidenceModal
        open={evidenceOpen}
        onClose={() => setEvidenceOpen(false)}
        markdownReport={evidenceSnap.markdown}
        jsonReport={evidenceSnap.json}
        onCopied={(msg) => showToast(msg)}
      />

      <TwiggyPayModal
        open={payModal.open}
        token={token ?? ''}
        confirmationId={payModal.confirmationId}
        amount={payModal.amount}
        walletBalance={walletBalance}
        onWalletUpdated={(nextBal) => setWalletBalance(nextBal)}
        onClose={() => setPayModal((p) => ({ ...p, open: false }))}
        onPaid={(confId, paymentIntent) => {
          setPayModal((p) => ({ ...p, open: false }));
          const serverBal = paymentIntent?.wallet_balance_after ?? paymentIntent?.wallet_balance;
          if (typeof serverBal === 'number' && Number.isFinite(serverBal)) {
            setWalletBalance(serverBal);
          }
          showToast(`Paid via ${paymentIntent.method?.toUpperCase()} (${paymentIntent.reference})`);
          handlePlaceOrder(confId, paymentIntent.id);
        }}
      />

      {toast && (
        <div role="status" aria-live="polite" className={`ed-toast ${toast.error ? 'error' : ''}`}>
          <span>{toast.msg}</span>
          <button type="button" style={{ background: 'none', border: 'none', color: '#fff', padding: 0 }} onClick={() => setToast(null)}><X size={14} /></button>
        </div>
      )}
    </div>
  );
}