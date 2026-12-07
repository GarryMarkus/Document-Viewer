import { useId } from 'react';

interface AppLogoProps {
  size?: number;
  className?: string;
}

export default function AppLogo({ size = 24, className = '' }: AppLogoProps) {
  const uid = useId().replace(/:/g, '');
  const bgId = `app-logo-bg-${uid}`;
  const sheetId = `app-logo-sheet-${uid}`;
  const foldId = `app-logo-fold-${uid}`;
  const ribbonId = `app-logo-ribbon-${uid}`;

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 512 512"
      fill="none"
      className={`shrink-0 ${className}`}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={bgId} x1="48" y1="32" x2="464" y2="480" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#1E88E5" />
          <stop offset="55%" stopColor="#0B63CE" />
          <stop offset="100%" stopColor="#074393" />
        </linearGradient>
        <linearGradient id={sheetId} x1="136" y1="112" x2="376" y2="404" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFFFFF" />
          <stop offset="100%" stopColor="#EFF6FF" />
        </linearGradient>
        <linearGradient id={foldId} x1="296" y1="112" x2="376" y2="192" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#BAE6FD" />
          <stop offset="100%" stopColor="#7DD3FC" />
        </linearGradient>
        <linearGradient id={ribbonId} x1="176" y1="112" x2="216" y2="196" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#38BDF8" />
          <stop offset="100%" stopColor="#0284C7" />
        </linearGradient>
      </defs>

      <rect x="24" y="24" width="464" height="464" rx="108" fill={`url(#${bgId})`} />
      <rect x="27" y="27" width="458" height="458" rx="105" stroke="#93C5FD" strokeOpacity="0.35" strokeWidth="6" />
      <rect x="162" y="96" width="218" height="284" rx="28" fill="#BAE6FD" fillOpacity="0.22" />
      <path
        d="M136 140C136 124.536 148.536 112 164 112H296L376 192V376C376 391.464 363.464 404 348 404H164C148.536 404 136 391.464 136 376V140Z"
        fill={`url(#${sheetId})`}
      />
      <path
        d="M174 112H214V192L194 176L174 192V112Z"
        fill={`url(#${ribbonId})`}
      />
      <path
        d="M296 112L376 192H316C304.954 192 296 183.046 296 172V112Z"
        fill={`url(#${foldId})`}
      />
      <rect x="174" y="232" width="114" height="20" rx="10" fill="#0B63CE" />
      <rect x="174" y="274" width="164" height="18" rx="9" fill="#94A3B8" fillOpacity="0.65" />
      <rect x="174" y="314" width="132" height="18" rx="9" fill="#94A3B8" fillOpacity="0.45" />
    </svg>
  );
}
