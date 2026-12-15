export function AgwIcon({ size = 12 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className="agw-star"
    >
      <path
        d="M15.6 14.5L19.8 18.7L18.1 20.4L13.9 16.2C13.4 15.7 12.7 15.4 12 15.4C11.3 15.4 10.6 15.7 10.1 16.2L5.9 20.4L4.2 18.7L8.4 14.5L2.7 13L3.3 10.7L9 12.2C9.7 12.4 10.3 12 10.5 11.4L10.8 4H13.2L13.5 11.4C13.7 12 14.3 12.4 15 12.2L20.7 10.7L21.3 13L15.6 14.5Z"
        fill="currentColor"
      />
    </svg>
  );
}

export function AgwBadge({ compact = false }: { compact?: boolean }) {
  return (
    <span
      className={compact ? "agw-badge compact" : "agw-badge"}
      title="Abstract Global Wallet (AGW) — smart account on Abstract. Must bridge to a separate Ethereum EOA."
      aria-label="Abstract Global Wallet"
    >
      <AgwIcon size={12} />
      {!compact && <span>AGW</span>}
    </span>
  );
}
