interface AvatarProps {
  name: string;
  size?: number;
}

/** Initials: there is no photo upload. */
export function Avatar({ name, size = 32 }: AvatarProps) {
  const initials = name
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join('');
  return (
    <span
      aria-hidden="true"
      className="inline-flex flex-none items-center justify-center rounded-full"
      style={{ width: size, height: size, background: 'var(--border-default)', color: 'var(--text-heading)', fontSize: size * 0.37, fontWeight: 600 }}
    >
      {initials}
    </span>
  );
}
