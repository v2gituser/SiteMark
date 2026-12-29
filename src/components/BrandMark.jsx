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
      {/* Symmetric 5-line waveform (short -> long -> medium -> long -> short) */}
      <g
        stroke="var(--md-on-primary)"
        strokeWidth="7.5"
        strokeLinecap="round"
        fill="none"
      >
        <line x1="32" y1="55.75" x2="32" y2="72.25" />
        <line x1="48" y1="31.75" x2="48" y2="96.25" />
        <line x1="64" y1="44.75" x2="64" y2="83.25" />
        <line x1="80" y1="31.75" x2="80" y2="96.25" />
        <line x1="96" y1="55.75" x2="96" y2="72.25" />
      </g>
    </svg>
  );
}

export function BrandLockup({
  size = 28,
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
