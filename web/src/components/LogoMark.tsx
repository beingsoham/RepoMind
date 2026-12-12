// The RepoMind logo: a magnifier looking into a git branch. Same artwork as assets/repomind-logo.svg.
export function LogoMark({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      <defs>
        <linearGradient id="rm-bg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#7cf0bd" />
          <stop offset="1" stopColor="#8ea6ff" />
        </linearGradient>
        <linearGradient id="rm-shine" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffffff" stopOpacity=".45" />
          <stop offset=".5" stopColor="#ffffff" stopOpacity="0" />
        </linearGradient>
      </defs>
      <rect x="2" y="2" width="60" height="60" rx="16" fill="url(#rm-bg)" />
      <rect x="2" y="2" width="60" height="60" rx="16" fill="url(#rm-shine)" />
      <path d="M40.5 40.5 L51 51" stroke="#141519" strokeWidth="7" strokeLinecap="round" />
      <circle cx="28" cy="28" r="16" fill="#141519" />
      <circle cx="28" cy="28" r="16" fill="none" stroke="#141519" strokeWidth="4" />
      <path d="M23 19.5 V36.5 M23 31 C23 26 33 28 33 22" fill="none" stroke="#7cf0bd" strokeWidth="2.6" strokeLinecap="round" />
      <circle cx="23" cy="19.5" r="3.2" fill="#7cf0bd" />
      <circle cx="23" cy="36.5" r="3.2" fill="#8ea6ff" />
      <circle cx="33" cy="21" r="3.2" fill="#f3c86b" />
    </svg>
  );
}
