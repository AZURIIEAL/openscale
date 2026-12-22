/** The [OpenScale] wordmark. The brackets are part of the mark. */
export function Wordmark({ size = 20 }: { size?: number }) {
  const bracket = { color: 'var(--brand)', fontWeight: 500 };
  return (
    <span style={{ fontSize: size, fontWeight: 700, letterSpacing: '-0.03em', lineHeight: 1, color: 'var(--text-heading)' }}>
      <span style={bracket}>[</span>OpenScale<span style={bracket}>]</span>
    </span>
  );
}
