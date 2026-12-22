const TILES = [
  {
    name: 'South Indian',
    bg: '#fff3da',
    svg: (
      <svg viewBox="0 0 48 48" width="38" height="38" aria-hidden="true">
        <ellipse cx="24" cy="30" rx="18" ry="8" fill="#6b8e23" />
        <path d="M12 28 L36 28 L24 12 Z" fill="#d99345" stroke="#8a4f16" strokeWidth="1.5" strokeLinejoin="round" />
        <circle cx="17" cy="31" r="3" fill="#fffdf7" stroke="#ddd" />
        <circle cx="24" cy="33" r="3" fill="#c31b22" />
        <circle cx="31" cy="31" r="3" fill="#7fa63c" />
      </svg>
    ),
  },
  {
    name: 'North Indian',
    bg: '#fde9dc',
    svg: (
      <svg viewBox="0 0 48 48" width="38" height="38" aria-hidden="true">
        <ellipse cx="24" cy="28" rx="15" ry="9" fill="#c31b22" />
        <ellipse cx="24" cy="25" rx="12" ry="5" fill="#ea7c2a" />
        <path d="M9 28 Q24 41 39 28" fill="#8b2c25" />
        <ellipse cx="24" cy="24" rx="5" ry="2.2" fill="#fff2d6" opacity="0.85" />
        <circle cx="21" cy="24" r="1.4" fill="#2d7a3e" />
        <circle cx="28" cy="25" r="1.4" fill="#2d7a3e" />
      </svg>
    ),
  },
  {
    name: 'Biryani',
    bg: '#fff0d4',
    svg: (
      <svg viewBox="0 0 48 48" width="38" height="38" aria-hidden="true">
        <path d="M11 24 C11 36 37 36 37 24 Z" fill="#b45309" />
        <ellipse cx="24" cy="23" rx="13" ry="5.5" fill="#f7c85c" />
        <path d="M16 22 Q20 18 24 22 T32 22" stroke="#c31b22" strokeWidth="2" fill="none" strokeLinecap="round" />
        <path d="M19 14 Q17 11 20 9" stroke="#9c5a33" strokeWidth="1.5" fill="none" strokeLinecap="round" />
        <path d="M27 14 Q29 11 26 9" stroke="#9c5a33" strokeWidth="1.5" fill="none" strokeLinecap="round" />
      </svg>
    ),
  },
  {
    name: 'Desserts',
    bg: '#fde8f0',
    svg: (
      <svg viewBox="0 0 48 48" width="38" height="38" aria-hidden="true">
        <path d="M12 26 Q24 39 36 26 Z" fill="#e5d0c5" stroke="#a77d6a" strokeWidth="1.2" />
        <circle cx="19" cy="23" r="5" fill="#b95218" />
        <circle cx="29" cy="23" r="5" fill="#c95b1b" />
        <circle cx="24" cy="18" r="5" fill="#a84410" />
        <circle cx="23" cy="16" r="1.4" fill="#ffdf9e" opacity="0.8" />
      </svg>
    ),
  },
  {
    name: 'Street Food',
    bg: '#ffe9dc',
    svg: (
      <svg viewBox="0 0 48 48" width="38" height="38" aria-hidden="true">
        <circle cx="17" cy="27" r="7" fill="#d98c3f" stroke="#8a4f16" strokeWidth="1.3" />
        <circle cx="31" cy="27" r="7" fill="#d98c3f" stroke="#8a4f16" strokeWidth="1.3" />
        <circle cx="24" cy="19" r="7" fill="#e49e4b" stroke="#8a4f16" strokeWidth="1.3" />
        <circle cx="17" cy="25" r="3" fill="#5e9638" />
        <circle cx="31" cy="25" r="3" fill="#b3471f" />
        <circle cx="24" cy="17" r="3" fill="#78aa42" />
      </svg>
    ),
  },
  {
    name: 'Chinese',
    bg: '#fce8e4',
    svg: (
      <svg viewBox="0 0 48 48" width="38" height="38" aria-hidden="true">
        <path d="M10 24 C10 37 38 37 38 24 Z" fill="#c31b22" />
        <path d="M13 24 Q24 19 35 24" stroke="#f7cf6c" strokeWidth="2.4" fill="none" />
        <path d="M15 21 Q24 15 33 21" stroke="#f7cf6c" strokeWidth="2.2" fill="none" />
        <line x1="28" y1="9" x2="20" y2="23" stroke="#5a341b" strokeWidth="2" strokeLinecap="round" />
        <line x1="34" y1="11" x2="24" y2="23" stroke="#5a341b" strokeWidth="2" strokeLinecap="round" />
      </svg>
    ),
  },
  {
    name: 'Healthy',
    bg: '#e8f6ec',
    svg: (
      <svg viewBox="0 0 48 48" width="38" height="38" aria-hidden="true">
        <path d="M10 25 C10 37 38 37 38 25 Z" fill="#3a5a40" />
        <circle cx="18" cy="22" r="5" fill="#76b041" />
        <circle cx="29" cy="22" r="5" fill="#a3c95c" />
        <circle cx="24" cy="18" r="4" fill="#e04f3e" />
        <circle cx="22" cy="24" r="3" fill="#f5c542" />
      </svg>
    ),
  },
  {
    name: 'Seafood',
    bg: '#e5f2f8',
    svg: (
      <svg viewBox="0 0 48 48" width="38" height="38" aria-hidden="true">
        <path d="M11 25 Q24 13 35 25 Q24 37 11 25 Z" fill="#e06d3c" />
        <path d="M35 25 L41 19 L41 31 Z" fill="#c34b24" />
        <circle cx="18" cy="23.5" r="1.8" fill="#1e1b18" />
        <path d="M24 20 Q27 25 24 30" stroke="#fff3e8" strokeWidth="1.5" fill="none" />
      </svg>
    ),
  },
];

export function CuisineTiles({
  selected,
  onSelect,
}: {
  selected: string;
  onSelect: (cuisine: string) => void;
}) {
  return (
    <div className="tiles-grid" role="group" aria-label="Filter by cuisine">
      {TILES.map((t) => {
        const active = selected === t.name;
        return (
          <button
            key={t.name}
            type="button"
            className={`tile-btn ${active ? 'active' : ''}`}
            onClick={() => onSelect(active ? '' : t.name)}
          >
            <span
              style={{
                width: 48,
                height: 48,
                borderRadius: 12,
                background: t.bg,
                display: 'grid',
                placeItems: 'center',
              }}
            >
              {t.svg}
            </span>
            <span>{t.name}</span>
          </button>
        );
      })}
    </div>
  );
}