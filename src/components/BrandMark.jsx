export function BrandMark({ size = 28, className = '' }) {
  return (
    <svg
      viewBox="0 0 128 128"
      width={size}
      height={size}
      className={`sm-brand-mark${className ? ` ${className}` : ''}`}
      aria-hidden="true"
      focusable="false"
    >
      <rect
        x="4"
        y="4"
        width="120"
        height="120"
        rx="28"
        fill="var(--md-primary)"
      />
      <rect
        x="4"
        y="4"
        width="120"
        height="60"
        rx="28"
        fill="var(--md-on-primary)"
        fillOpacity="0.12"
      />
      <g
        fill="none"
        stroke="var(--md-on-primary)"
        strokeOpacity="0.58"
        strokeWidth="7"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M26 44V32a6 6 0 0 1 6-6h12" />
        <path d="M84 26h12a6 6 0 0 1 6 6v12" />
        <path d="M102 84v12a6 6 0 0 1-6 6H84" />
        <path d="M44 102H32a6 6 0 0 1-6-6V84" />
      </g>
      <circle
        cx="43"
        cy="43"
        r="5"
        fill="var(--md-on-primary)"
        fillOpacity="0.82"
      />
      <path
        d="M40 66l16 16 32-36"
        fill="none"
        stroke="var(--md-on-primary)"
        strokeWidth="12"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function BrandLockup({
  size = 26,
  subtitle = '',
  compact = false,
  className = '',
}) {
  return (
    <span
      className={`sm-brand${compact ? ' is-compact' : ''}${className ? ` ${className}` : ''}`}
    >
      <BrandMark size={size} />
      <span className="sm-brand-text">
        <span className="sm-wordmark">
          <span className="sm-word-site">Site</span>
          <span className="sm-word-mark">Mark</span>
        </span>
        {subtitle ? <span className="sm-word-sub">{subtitle}</span> : null}
      </span>
    </span>
  );
}
