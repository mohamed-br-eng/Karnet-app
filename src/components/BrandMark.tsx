export function BrandMark({ size = 36 }: { size?: number }) {
  return (
    <svg className="mk" viewBox="0 0 64 64" width={size} height={size} aria-hidden="true">
      <rect width="64" height="64" rx="16" fill="var(--accent)" />
      <rect x="19" y="15" width="7.5" height="34" rx="3.75" fill="#fff" />
      <path d="M26 33L43 17M30 33l14 15" stroke="#fff" strokeWidth="7.5" strokeLinecap="round" fill="none" />
      <circle cx="47" cy="17" r="4.5" fill="#4ADE80" />
    </svg>
  );
}
