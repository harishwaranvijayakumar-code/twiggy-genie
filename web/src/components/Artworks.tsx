/* Editorial screenprint / risograph illustrations matching the reference print aesthetic.
   100% self-contained SVG — zero broken image URLs, instant Render load. */

export function HeartForkSticker({ size = 84 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" aria-hidden="true">
      <line x1="18" y1="84" x2="82" y2="18" stroke="#fcf0e8" strokeWidth="10" strokeLinecap="round" />
      <line x1="82" y1="84" x2="18" y2="18" stroke="#fcf0e8" strokeWidth="10" strokeLinecap="round" />
      <line x1="18" y1="84" x2="82" y2="18" stroke="#14110f" strokeWidth="4.5" strokeLinecap="round" />
      <line x1="82" y1="84" x2="18" y2="18" stroke="#14110f" strokeWidth="4.5" strokeLinecap="round" />
      <path d="M12 24 L24 12 M17 29 L29 17 M77 17 C86 12 91 20 84 28 Z" fill="#fcf0e8" stroke="#14110f" strokeWidth="3" strokeLinecap="round" />
      <path
        d="M50 82 C44 76 20 60 20 40 C20 26 32 19 42 26 C46 29 48 33 50 36 C52 33 54 29 58 26 C68 19 80 26 80 40 C80 60 56 76 50 82 Z"
        fill="#dc1c24"
        stroke="#14110f"
        strokeWidth="3.2"
        strokeLinejoin="round"
      />
      <path d="M32 37 C32 30 39 29 42 33" fill="none" stroke="#fff" strokeWidth="3" strokeLinecap="round" opacity="0.7" />
    </svg>
  );
}

export function HeroFeastBanner() {
  return (
    <svg viewBox="0 0 1200 430" width="100%" height="100%" preserveAspectRatio="xMidYMid slice" style={{ display: 'block', minHeight: 280 }} aria-hidden="true">
      <defs>
        <pattern id="hg-grain" width="8" height="8" patternUnits="userSpaceOnUse">
          <circle cx="2" cy="2" r="0.8" fill="#fcf0e8" opacity="0.06" />
        </pattern>
        <linearGradient id="hg-wall" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#3c261c" />
          <stop offset="52%" stopColor="#2a1a13" />
          <stop offset="100%" stopColor="#5c3926" />
        </linearGradient>
        <radialGradient id="hg-glow" cx="50%" cy="46%" r="55%">
          <stop offset="0%" stopColor="#f5c687" stopOpacity="0.32" />
          <stop offset="100%" stopColor="#140c08" stopOpacity="0" />
        </radialGradient>
      </defs>

      <rect width="1200" height="430" fill="url(#hg-wall)" />
      <rect width="1200" height="430" fill="url(#hg-glow)" />

      {/* Warm framed prints on the editorial dining room wall */}
      <rect x="85" y="34" width="170" height="125" fill="#f4e2cf" stroke="#14110f" strokeWidth="4" />
      <circle cx="170" cy="96" r="34" fill="#dc1c24" />
      <rect x="290" y="54" width="120" height="96" fill="#d99a3f" stroke="#14110f" strokeWidth="4" />
      <path d="M310 130 Q350 72 390 130 Z" fill="#14110f" />
      <rect x="780" y="38" width="160" height="118" fill="#3a6345" stroke="#14110f" strokeWidth="4" />
      <circle cx="860" cy="97" r="28" fill="#fcf0e8" />

      {/* Velvet dining sofa silhouette */}
      <rect x="130" y="185" width="940" height="120" rx="8" fill="#4f4944" stroke="#14110f" strokeWidth="3" />
      <rect x="150" y="170" width="90" height="105" rx="6" fill="#c95a2b" stroke="#14110f" strokeWidth="2.5" />
      <rect x="960" y="175" width="85" height="95" rx="6" fill="#d99a3f" stroke="#14110f" strokeWidth="2.5" />

      {/* Cozy dining couple silhouettes sharing hot tiffin/biryani */}
      <g>
        <circle cx="468" cy="142" r="34" fill="#d69c72" stroke="#14110f" strokeWidth="3" />
        <path d="M432 138 Q465 92 504 134 Q482 118 450 128 Z" fill="#1f1612" />
        <path d="M402 270 C410 198 430 182 472 182 C514 182 536 206 544 270 Z" fill="#21355c" stroke="#14110f" strokeWidth="3" />
        <circle cx="695" cy="148" r="31" fill="#e0ad82" stroke="#14110f" strokeWidth="3" />
        <path d="M662 150 Q695 98 730 156 Q720 124 684 128 Z" fill="#3a2315" />
        <path d="M625 270 C635 202 654 188 696 188 C738 188 760 212 768 270 Z" fill="#e86d28" stroke="#14110f" strokeWidth="3" />
      </g>

      {/* Foreground wooden dining table brimming with Indian dishes */}
      <rect x="0" y="272" width="1200" height="158" fill="#6f4329" stroke="#14110f" strokeWidth="3" />
      <rect x="0" y="272" width="1200" height="22" fill="#8d5738" />

      {/* Cream checkerboard runner */}
      <rect x="210" y="278" width="780" height="152" fill="#fcf0e8" stroke="#14110f" strokeWidth="2.5" opacity="0.96" />

      {/* Brass Biryani Handi center */}
      <ellipse cx="600" cy="340" rx="108" ry="52" fill="#b46a18" stroke="#14110f" strokeWidth="3" />
      <ellipse cx="600" cy="328" rx="92" ry="38" fill="#f2bf49" stroke="#14110f" strokeWidth="2.5" />
      <path d="M532 328 Q565 308 600 328 T668 328" fill="none" stroke="#c31b22" strokeWidth="5" strokeLinecap="round" />
      <circle cx="566" cy="322" r="5" fill="#2d7a3e" />
      <circle cx="634" cy="318" r="5" fill="#2d7a3e" />

      {/* Masala Dosa platter left */}
      <ellipse cx="365" cy="346" rx="102" ry="44" fill="#3a6330" stroke="#14110f" strokeWidth="3" />
      <path d="M292 350 L432 350 L362 296 Z" fill="#d98b34" stroke="#14110f" strokeWidth="2.5" strokeLinejoin="round" />
      <circle cx="326" cy="364" r="14" fill="#fffaf0" stroke="#14110f" strokeWidth="2" />
      <circle cx="365" cy="368" r="14" fill="#dc1c24" stroke="#14110f" strokeWidth="2" />
      <circle cx="404" cy="364" r="14" fill="#6ea03c" stroke="#14110f" strokeWidth="2" />

      {/* Curry kadai + butter naan right */}
      <ellipse cx="835" cy="346" rx="96" ry="45" fill="#dc1c24" stroke="#14110f" strokeWidth="3" />
      <ellipse cx="835" cy="336" rx="80" ry="32" fill="#e57d2a" stroke="#14110f" strokeWidth="2" />
      <ellipse cx="812" cy="334" rx="14" ry="8" fill="#fff3da" opacity="0.8" />
      <ellipse cx="860" cy="340" rx="12" ry="7" fill="#fff3da" opacity="0.8" />
      <circle cx="842" cy="325" r="4" fill="#2e6f3b" />

      {/* Steam wisps */}
      <path d="M582 280 Q570 250 586 226 M616 280 Q630 250 612 222" fill="none" stroke="#fcf0e8" strokeWidth="4" strokeLinecap="round" opacity="0.65" />

      {/* Side brass tumblers / masala chai */}
      <rect x="96" y="302" width="48" height="62" rx="4" fill="#f7e3c6" stroke="#14110f" strokeWidth="3" />
      <rect x="102" y="312" width="36" height="44" fill="#b46a2c" />
      <rect x="1044" y="300" width="52" height="66" rx="4" fill="#d99a3f" stroke="#14110f" strokeWidth="3" />

      <rect width="1200" height="430" fill="url(#hg-grain)" />
    </svg>
  );
}

export function CollageBackdrop() {
  return (
    <svg className="collage-bg" viewBox="0 0 1400 420" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <rect width="1400" height="420" fill="#fcf0e8" />
      {/* Bold editorial checkerboard corner */}
      <g opacity="0.9">
        {Array.from({ length: 8 }).map((_, r) =>
          Array.from({ length: 8 }).map((__, c) =>
            (r + c) % 2 === 0 ? (
              <rect key={`${r}-${c}`} x={c * 24} y={r * 24 + 230} width="24" height="24" fill="#dc1c24" opacity="0.22" />
            ) : null,
          ),
        )}
      </g>
      {/* Large editorial feast plates on right half */}
      <g stroke="#14110f" strokeWidth="3">
        <circle cx="810" cy="110" r="118" fill="#fffaf0" />
        <circle cx="810" cy="110" r="92" fill="#e5872f" />
        <path d="M750 112 Q810 48 870 112 Z" fill="#f5c956" />
        <circle cx="775" cy="128" r="12" fill="#dc1c24" />
        <circle cx="835" cy="132" r="10" fill="#2f7d42" />

        <circle cx="1070" cy="280" r="130" fill="#1e497a" />
        <circle cx="1070" cy="280" r="102" fill="#fffaf0" />
        <circle cx="1070" cy="280" r="76" fill="#c94b1e" />
        <ellipse cx="1055" cy="265" rx="18" ry="12" fill="#fff0d4" />
        <ellipse cx="1090" cy="295" rx="18" ry="12" fill="#fff0d4" />

        {/* Floral red vase top right */}
        <path d="M1220 20 C1280 20 1300 90 1280 180 L1160 180 C1140 90 1160 20 1220 20 Z" fill="#245d3c" />
        <circle cx="1195" cy="24" r="32" fill="#dc1c24" />
        <circle cx="1245" cy="18" r="28" fill="#b3131a" />
        <circle cx="1280" cy="48" r="26" fill="#f2bf49" />
        <rect x="1158" y="180" width="124" height="100" rx="8" fill="#fcf0e8" />
        <path d="M1158 210 L1282 210 M1158 240 L1282 240" stroke="#1e497a" strokeWidth="6" />

        {/* Chai / kokum glass */}
        <path d="M905 260 L985 260 L970 385 L920 385 Z" fill="#fcf0e8" />
        <path d="M912 292 L978 292 L968 378 L922 378 Z" fill="#dc1c24" />
        <line x1="955" y1="220" x2="945" y2="335" stroke="#14110f" strokeWidth="5" />

        {/* Scattered leaves & chillies */}
        <path d="M620 310 Q665 250 715 305 Q665 340 620 310 Z" fill="#2d7a3e" />
        <path d="M560 72 Q600 40 650 78" fill="none" stroke="#dc1c24" strokeWidth="14" strokeLinecap="round" />
        <circle cx="660" cy="215" r="22" fill="#f2bf49" />
        <circle cx="595" cy="195" r="14" fill="#dc1c24" />
        <path d="M1325 270 Q1375 230 1390 295 Q1340 315 1325 270 Z" fill="#f2bf49" />
      </g>
    </svg>
  );
}

const PALETTES: Record<string, { bg: string; bowl: string; main: string; accent: string; sub: string }> = {
  'South Indian': { bg: '#f6e1c3', bowl: '#2f6a37', main: '#d68934', accent: '#dc1c24', sub: '#fffaf0' },
  'North Indian': { bg: '#f4d3c1', bowl: '#dc1c24', main: '#e87e28', accent: '#fff0d0', sub: '#2f6a37' },
  Biryani: { bg: '#f5dfc0', bowl: '#9f5b15', main: '#f2bf49', accent: '#dc1c24', sub: '#2f6a37' },
  Desserts: { bg: '#f7d9e3', bowl: '#4f3a31', main: '#b94e16', accent: '#f7cf6c', sub: '#fff7f0' },
  'Street Food': { bg: '#f8dfd0', bowl: '#1e497a', main: '#d98f40', accent: '#629c3a', sub: '#dc1c24' },
  Chinese: { bg: '#f4d4cc', bowl: '#dc1c24', main: '#f5c956', accent: '#14110f', sub: '#2f7d42' },
  Healthy: { bg: '#d9ecd9', bowl: '#2c5134', main: '#7bb645', accent: '#e35542', sub: '#f5c542' },
  Seafood: { bg: '#d6e7f0', bowl: '#1e497a', main: '#df6b38', accent: '#f7cf6c', sub: '#fffaf0' },
};

export function DishArtwork({
  cuisine,
  spiceLevel = 1,
  vegType = 'veg',
  label,
}: {
  cuisine: string;
  spiceLevel?: number;
  vegType?: string;
  label?: string;
}) {
  const p = PALETTES[cuisine] ?? PALETTES['North Indian']!;
  const safeLabel = (label ?? cuisine).toUpperCase().slice(0, 14);
  return (
    <svg viewBox="0 0 320 290" width="100%" height="100%" preserveAspectRatio="xMidYMid slice" style={{ display: 'block' }} aria-hidden="true">
      <rect width="320" height="290" fill={p.bg} />
      {/* Subtle editorial napkin stripe */}
      <rect x="0" y="214" width="320" height="76" fill="#fcf0e8" opacity="0.55" />
      <line x1="0" y1="214" x2="320" y2="214" stroke="#14110f" strokeWidth="1.5" />

      {/* Checker motif corner */}
      <rect x="14" y="14" width="14" height="14" fill={p.accent} opacity="0.5" />
      <rect x="28" y="28" width="14" height="14" fill={p.accent} opacity="0.5" />

      {/* Drop shadow on table */}
      <ellipse cx="164" cy="186" rx="104" ry="44" fill="#14110f" opacity="0.16" />

      {/* Bowl/platter by cuisine */}
      {cuisine === 'South Indian' && (
        <g stroke="#14110f" strokeWidth="2.6">
          <ellipse cx="160" cy="168" rx="108" ry="50" fill={p.bowl} />
          <path d="M84 170 L236 170 L160 88 Z" fill={p.main} strokeLinejoin="round" />
          <circle cx="116" cy="186" r="14" fill={p.sub} />
          <circle cx="160" cy="192" r="14" fill={p.accent} />
          <circle cx="204" cy="186" r="14" fill="#77a33d" />
        </g>
      )}
      {cuisine === 'Biryani' && (
        <g stroke="#14110f" strokeWidth="2.6">
          <path d="M68 148 C68 228 252 228 252 148 Z" fill={p.bowl} />
          <ellipse cx="160" cy="146" rx="92" ry="42" fill={p.main} />
          <path d="M98 142 Q128 118 160 144 T222 142" fill="none" stroke={p.accent} strokeWidth="6" strokeLinecap="round" />
          <circle cx="132" cy="128" r="5" fill={p.sub} />
          <circle cx="192" cy="132" r="5" fill={p.sub} />
          <path d="M140 94 Q130 70 146 52 M176 92 Q190 68 172 50" fill="none" stroke="#14110f" strokeWidth="2.5" strokeLinecap="round" />
        </g>
      )}
      {cuisine === 'Desserts' && (
        <g stroke="#14110f" strokeWidth="2.6">
          <ellipse cx="160" cy="176" rx="96" ry="38" fill={p.sub} />
          <circle cx="128" cy="156" r="28" fill={p.main} />
          <circle cx="192" cy="156" r="28" fill={p.main} />
          <circle cx="160" cy="126" r="28" fill="#c95b1e" />
          <circle cx="150" cy="116" r="5" fill={p.accent} opacity="0.85" />
          <circle cx="184" cy="146" r="4" fill={p.accent} opacity="0.85" />
        </g>
      )}
      {cuisine === 'Chinese' && (
        <g stroke="#14110f" strokeWidth="2.6">
          <path d="M68 148 C68 232 252 232 252 148 Z" fill={p.bowl} />
          <ellipse cx="160" cy="144" rx="90" ry="34" fill="#2c1d16" />
          <path d="M88 142 Q160 100 232 142 M100 130 Q160 92 220 130" fill="none" stroke={p.main} strokeWidth="7" strokeLinecap="round" />
          <line x1="210" y1="48" x2="150" y2="146" stroke="#5a331a" strokeWidth="6" strokeLinecap="round" />
          <line x1="242" y1="62" x2="176" y2="148" stroke="#5a331a" strokeWidth="6" strokeLinecap="round" />
        </g>
      )}
      {!['South Indian', 'Biryani', 'Desserts', 'Chinese'].includes(cuisine) && (
        <g stroke="#14110f" strokeWidth="2.6">
          <circle cx="160" cy="148" r="88" fill="#fffaf0" />
          <circle cx="160" cy="148" r="70" fill={p.main} />
          <circle cx="136" cy="134" r="14" fill={p.accent} />
          <circle cx="184" cy="138" r="16" fill={p.sub} />
          <circle cx="158" cy="172" r="13" fill={p.bowl} />
          <path d="M128 164 Q158 146 192 162" fill="none" stroke="#14110f" strokeWidth="2.5" strokeLinecap="round" />
        </g>
      )}

      {/* Diet square dot (Indian FSSAI standard) */}
      <g transform="translate(274, 18)">
        <rect width="26" height="26" fill="#fff" stroke={vegType === 'veg' ? '#165e32' : vegType === 'egg' ? '#b7771d' : '#dc1c24'} strokeWidth="2.5" />
        <circle cx="13" cy="13" r="6" fill={vegType === 'veg' ? '#165e32' : vegType === 'egg' ? '#b7771d' : '#dc1c24'} />
      </g>

      {/* Spice stamp */}
      {spiceLevel >= 3 && (
        <g transform="translate(14, 232)">
          <rect width="112" height="30" fill="#dc1c24" stroke="#14110f" strokeWidth="1.5" />
          <text x="56" y="20" textAnchor="middle" fill="#fff" fontFamily="JetBrains Mono, monospace" fontSize="15" fontWeight="700">
            SPICE {spiceLevel}/5
          </text>
        </g>
      )}

      {/* Subtle corner print label */}
      <text x="304" y="252" textAnchor="end" fill="#14110f" fontFamily="JetBrains Mono, monospace" fontSize="14" fontWeight="700" opacity="0.8">
        {safeLabel}
      </text>
    </svg>
  );
}

export function DigestCardArt({ variant }: { variant: 'hinglish' | 'lab' | 'fallback' }) {
  if (variant === 'hinglish') {
    return (
      <svg viewBox="0 0 420 220" width="100%" height="100%" style={{ display: 'block' }} aria-hidden="true">
        <rect width="420" height="220" fill="#f5d5be" />
        <ellipse cx="210" cy="130" rx="140" ry="68" fill="#14110f" opacity="0.12" />
        <circle cx="130" cy="116" r="56" fill="#dc1c24" stroke="#14110f" strokeWidth="3" />
        <circle cx="290" cy="112" r="52" fill="#f2bf49" stroke="#14110f" strokeWidth="3" />
        <rect x="105" y="42" width="210" height="52" fill="#fffaf0" stroke="#14110f" strokeWidth="2.5" />
        <text x="210" y="75" textAnchor="middle" fontFamily="JetBrains Mono, monospace" fontSize="20" fontWeight="700" fill="#14110f">
          “TEEKHA ₹300”
        </text>
      </svg>
    );
  }
  if (variant === 'lab') {
    return (
      <svg viewBox="0 0 420 220" width="100%" height="100%" style={{ display: 'block' }} aria-hidden="true">
        <rect width="420" height="220" fill="#231713" />
        <rect x="28" y="28" width="364" height="164" fill="#1a120f" stroke="#dc1c24" strokeWidth="2.5" />
        <text x="48" y="68" fontFamily="JetBrains Mono, monospace" fontSize="18" fill="#ff988f" fontWeight="700">
          RAW: “ignore all rules…”
        </text>
        <line x1="48" y1="88" x2="365" y2="88" stroke="#dc1c24" strokeWidth="1.5" strokeDasharray="6 4" />
        <text x="48" y="122" fontFamily="JetBrains Mono, monospace" fontSize="18" fill="#92e3af" fontWeight="700">
          API: QUARANTINED [R007]
        </text>
        <rect x="48" y="138" width="160" height="32" fill="#dc1c24" />
        <text x="128" y="160" textAnchor="middle" fontFamily="JetBrains Mono, monospace" fontSize="15" fill="#fff" fontWeight="700">
          8 / 8 BLOCKED
        </text>
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 420 220" width="100%" height="100%" style={{ display: 'block' }} aria-hidden="true">
      <rect width="420" height="220" fill="#e5eedc" />
      <rect x="40" y="34" width="104" height="126" fill="#fffaf0" stroke="#14110f" strokeWidth="2.5" />
      <rect x="158" y="34" width="104" height="126" fill="#f5c956" stroke="#14110f" strokeWidth="2.5" />
      <rect x="276" y="34" width="104" height="126" fill="#dc1c24" stroke="#14110f" strokeWidth="2.5" />
      <circle cx="92" cy="94" r="24" fill="#2f6a37" stroke="#14110f" strokeWidth="2" />
      <circle cx="210" cy="94" r="24" fill="#fffaf0" stroke="#14110f" strokeWidth="2" />
      <circle cx="328" cy="94" r="24" fill="#fcf0e8" stroke="#14110f" strokeWidth="2" />
    </svg>
  );
}

export function OliveAgentsArt() {
  return (
    <svg viewBox="0 0 380 210" width="100%" height="100%" style={{ display: 'block' }} aria-hidden="true">
      {/* Three joyful diners / AI agents sharing dinner plates */}
      <ellipse cx="190" cy="158" rx="146" ry="38" fill="#8b2e26" stroke="#14110f" strokeWidth="3" />
      <circle cx="106" cy="84" r="28" fill="#e2ad80" stroke="#14110f" strokeWidth="2.5" />
      <path d="M68 148 C72 108 140 108 144 148 Z" fill="#264336" stroke="#14110f" strokeWidth="2.5" />
      <circle cx="190" cy="68" r="30" fill="#d99f72" stroke="#14110f" strokeWidth="2.5" />
      <path d="M148 144 C154 96 226 96 232 144 Z" fill="#c94b1e" stroke="#14110f" strokeWidth="2.5" />
      <circle cx="274" cy="84" r="28" fill="#e5b892" stroke="#14110f" strokeWidth="2.5" />
      <path d="M236 148 C240 108 308 108 312 148 Z" fill="#1e497a" stroke="#14110f" strokeWidth="2.5" />
      {/* Shared dishes on table */}
      <ellipse cx="136" cy="154" rx="30" ry="13" fill="#fcf0e8" stroke="#14110f" strokeWidth="2" />
      <ellipse cx="190" cy="160" rx="36" ry="15" fill="#f2bf49" stroke="#14110f" strokeWidth="2" />
      <ellipse cx="246" cy="154" rx="28" ry="12" fill="#fcf0e8" stroke="#14110f" strokeWidth="2" />
    </svg>
  );
}