/** Says on every screen that this is the recorded demo. */
export function DemoBar() {
  return (
    <aside
      aria-label="About this demo"
      className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 px-4 py-2 text-center"
      style={{ background: 'var(--surface-rail)', borderBottom: '1px solid var(--border-default)', color: 'var(--text-muted)' }}
    >
      <span>
        <strong style={{ color: 'var(--text-heading)' }}>Recorded demo.</strong> Real screens playing back a real install. Nothing you do here is saved.
      </span>
      <a className="os-link" href="https://github.com/AZURIIEAL/openscale">
        Get OpenScale on GitHub
      </a>
    </aside>
  );
}
