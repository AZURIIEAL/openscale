import { useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { Button } from '@/shared/design-system/Button';
import { Dialog } from '@/shared/design-system/Dialog';
import { IconButton } from '@/shared/design-system/IconButton';
import { Loading, Notice } from '@/shared/design-system/Notice';
import { Panel } from '@/shared/design-system/Panel';
import { PanelHeader } from '@/shared/design-system/PanelHeader';
import { RunButton } from '@/shared/design-system/RunButton';
import { SegmentedToggle } from '@/shared/design-system/SegmentedToggle';
import { apiErrorMessage } from '@/shared/auth/rules';
import { useAssistantSettings, useRemoveAssistantKey, useRevealAssistantKey, useSaveAssistantSettings } from '../application/useAssistant';
import { leavesFor } from '../domain/rules';
import type { AssistantSettings, ProviderSetting } from '../domain/entities';

const GET_KEY: Record<string, string> = { claude: 'https://platform.claude.com', groq: 'https://console.groq.com/keys' };

/** Settings: which company's model answers, and its API key. For instance
 * admins; the server refuses anyone else. */
export function AssistantSettingsPanel() {
  const settings = useAssistantSettings();
  if (settings.isPending) return <Loading>Loading the AI settings</Loading>;
  if (settings.isError) return <Notice>Couldn’t load the AI settings. {apiErrorMessage(settings.error)}</Notice>;
  return <Form settings={settings.data} />;
}

function Form({ settings }: { settings: AssistantSettings }) {
  const [picked, setPicked] = useState(settings.provider || settings.providers[0].id);
  const provider = settings.providers.find((p) => p.id === picked) ?? settings.providers[0];
  const save = useSaveAssistantSettings();
  return (
    <Panel className="flex max-w-3xl flex-col gap-5 p-5">
      <PanelHeader title="AI provider" intro="Whose model answers in the Assistant and writes its suggestions, for everyone on this install." />
      <div role="group" aria-label="Provider">
        <SegmentedToggle
          items={settings.providers.map((p) => ({ value: p.id, label: p.name }))}
          value={provider.id}
          onChange={(id) => {
            save.reset();
            setPicked(id);
          }}
        />
      </div>
      <KeyForm key={provider.id} provider={provider} isDefault={settings.provider === provider.id} save={save} />
      <Notice tone="info">
        Leaves this install: questions, and the data read to answer them, are sent to {leavesFor(provider)}. A project’s admins can keep
        their project out of it on its Home screen.
      </Notice>
    </Panel>
  );
}

function KeyForm({ provider, isDefault, save }: { provider: ProviderSetting; isDefault: boolean; save: ReturnType<typeof useSaveAssistantSettings> }) {
  // What was typed; null until the field is touched.
  const [typed, setTyped] = useState<string | null>(null);
  const [saved, setSaved] = useState('');
  const [shown, setShown] = useState(false);
  const [removing, setRemoving] = useState(false);
  const reveal = useRevealAssistantKey();
  const remove = useRemoveAssistantKey();

  const newKey = (typed ?? '').trim();
  const value = typed ?? saved;
  const canShow = provider.key === 'saved' || newKey !== '';
  const reset = () => {
    setTyped(null);
    setSaved('');
    setShown(false);
  };
  const toggle = () => {
    if (shown) {
      setSaved('');
      setShown(false);
    } else if (newKey || provider.key !== 'saved') setShown(true);
    else
      reveal.mutate(provider.id, {
        onSuccess: (key) => {
          setTyped(null);
          setSaved(key);
          setShown(true);
        },
      });
  };
  const hint = {
    saved: 'Saved in this install’s database.',
    server: 'A key is set on the server (its .env file) and can’t be shown here. A key saved here is used instead.',
    '': 'Saved in this install’s database. Only instance admins can see it.',
  }[provider.key];
  const error = save.error ?? reveal.error ?? remove.error;

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate({ provider: provider.id, apiKey: newKey }, { onSuccess: reset });
      }}
    >
      <div className="flex flex-col gap-1.5">
        <label className="os-label" htmlFor="assistant-key">
          {provider.name} API key
        </label>
        <div className="relative max-w-xl">
          <input
            id="assistant-key"
            className="os-field os-font-mono w-full"
            style={{ paddingRight: 44 }}
            type={shown ? 'text' : 'password'}
            autoComplete="new-password"
            spellCheck={false}
            aria-describedby="assistant-key-hint"
            placeholder={provider.key === 'saved' ? `••••••••••••${provider.ending ?? ''}` : 'Paste a key'}
            value={value}
            onChange={(e) => {
              save.reset();
              setTyped(e.target.value);
            }}
          />
          {canShow && (
            <IconButton
              label={shown ? 'Hide the key' : 'Show the key'}
              aria-pressed={shown}
              className="absolute right-1 top-1/2 -translate-y-1/2"
              onClick={toggle}
              disabled={reveal.isPending}
            >
              {shown ? <EyeOff size={16} strokeWidth={1.75} aria-hidden /> : <Eye size={16} strokeWidth={1.75} aria-hidden />}
            </IconButton>
          )}
        </div>
        <span id="assistant-key-hint" className="text-[12px]" style={{ color: 'var(--text-muted)' }}>
          {hint}{' '}
          <a className="os-link" href={GET_KEY[provider.id]} target="_blank" rel="noopener noreferrer">
            Get a {provider.name} key
          </a>
        </span>
      </div>
      {error && <Notice>{apiErrorMessage(error)}</Notice>}
      {save.isSuccess && !newKey && <Notice tone="success">Saved. The Assistant now uses {provider.name}.</Notice>}
      <div className="flex flex-wrap items-center gap-2">
        <RunButton type="submit" disabled={save.isPending || (newKey ? false : isDefault || !provider.key)}>
          {save.isPending ? 'Checking…' : newKey || isDefault || !provider.key ? 'Save' : `Use ${provider.name}`}
        </RunButton>
        {provider.key === 'saved' && (
          <Button danger onClick={() => setRemoving(true)}>
            Remove key
          </Button>
        )}
      </div>
      {removing && (
        <Dialog
          title={`Remove the ${provider.name} key?`}
          onClose={() => setRemoving(false)}
        >
          <p className="m-0">The Assistant stops using it at once, unless the server has a key of its own. {provider.name} keeps the key active until you revoke it there.</p>
          <div className="mt-4 flex flex-wrap gap-2">
            <Button
              danger
              onClick={() =>
                remove.mutate(provider.id, {
                  onSettled: () => setRemoving(false),
                  onSuccess: () => {
                    save.reset();
                    reset();
                  },
                })
              }
              disabled={remove.isPending}
            >
              Remove key
            </Button>
            <Button onClick={() => setRemoving(false)}>Cancel</Button>
          </div>
        </Dialog>
      )}
    </form>
  );
}
