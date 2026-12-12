// The RepoMind logo: the letter R drawn as a git graph. Same artwork as assets/repomind-logo.svg.
export function LogoMark({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      <defs>
        <linearGradient id="rm-g" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#7cf0bd" />
          <stop offset="1" stopColor="#67c8e8" />
        </linearGradient>
      </defs>
      <rect x="2" y="2" width="60" height="60" rx="17" fill="#121317" />
      <rect x="2.75" y="2.75" width="58.5" height="58.5" rx="16.3" fill="none" stroke="#2a2c32" strokeWidth="1.5" />
      <path d="M22 46 V18 H34 a8 8 0 0 1 0 16 H22 M33 34 L43 46" fill="none" stroke="url(#rm-g)" strokeWidth="4.4" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="22" cy="18" r="4.4" fill="#121317" stroke="#7cf0bd" strokeWidth="3" />
      <circle cx="22" cy="46" r="4.4" fill="#121317" stroke="#7cf0bd" strokeWidth="3" />
      <circle cx="43" cy="46" r="4.4" fill="#f3c86b" />
    </svg>
  );
}
