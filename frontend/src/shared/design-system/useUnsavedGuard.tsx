import { useEffect, useState, type ReactNode } from 'react';
import { useBlocker } from 'react-router-dom';
import { Button } from './Button';
import { Dialog } from './Dialog';
import { RunButton } from './RunButton';

/**
 * Asks before unsaved work is thrown away: by a link, the Back button or
 * closing the tab while `dirty`, and by whatever calls `leave`. `what` names
 * the work ("your changes to split_regions"). Render `dialog` anywhere; one
 * guard per screen, since the router holds one blocker at a time.
 */
export function useUnsavedGuard(dirty: boolean, what: string): { leave: (go: () => void) => void; dialog: ReactNode } {
  const [asking, setAsking] = useState<{ go: () => void } | null>(null);
  const blocker = useBlocker(
    ({ currentLocation: from, nextLocation: to }) => dirty && (from.pathname !== to.pathname || from.search !== to.search),
  );

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const blocked = blocker.state === 'blocked';
  const stay = () => {
    setAsking(null);
    if (blocked) blocker.reset();
  };
  const discard = () => {
    setAsking(null);
    if (blocked) blocker.proceed();
    else asking?.go();
  };

  return {
    leave: (go) => (dirty ? setAsking({ go }) : go()),
    dialog: (asking || blocked) && (
      <Dialog title="Discard unsaved changes?" onClose={stay}>
        <p className="m-0" style={{ overflowWrap: 'anywhere' }}>
          If you leave now, {what} will be lost.
        </p>
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <Button danger onClick={discard}>
            Discard changes
          </Button>
          <RunButton onClick={stay}>
            Keep editing
          </RunButton>
        </div>
      </Dialog>
    ),
  };
}
