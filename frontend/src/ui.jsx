import { initials, hueFor } from './utils.js';

/** Two overlapping speech bubbles on a teal tile. */
export function Logo({ size = 36 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" className="logo">
      <rect width="32" height="32" rx="9" fill="var(--tide)" />
      <rect x="6" y="7" width="14" height="10" rx="4" fill="#fff" />
      <path d="M9 17l-1 4 5-4z" fill="#fff" />
      <rect x="12" y="13" width="14" height="10" rx="4" fill="#fff" fillOpacity=".6" />
      <path d="M23 23l1 4-5-4z" fill="#fff" fillOpacity=".6" />
    </svg>
  );
}

export function Avatar({ name, online = false, size = 44 }) {
  return (
    <span className="avatar" aria-hidden="true" style={{ width: size, height: size, fontSize: Math.round(size * 0.36), '--h': hueFor(name) }}>
      {initials(name)}
      {online && <i className="dot" />}
    </span>
  );
}

export const TypingDots = () => <span className="dots" aria-hidden="true"><i /><i /><i /></span>;
