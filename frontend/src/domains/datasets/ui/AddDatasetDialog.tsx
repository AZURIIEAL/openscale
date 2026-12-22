import { FileUp } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { formatBytes } from '@/domains/data-catalog/domain/rules';
import { apiErrorMessage } from '@/shared/auth/rules';
import { Button } from '@/shared/design-system/Button';
import { Dialog } from '@/shared/design-system/Dialog';
import { Field } from '@/shared/design-system/Field';
import { Notice } from '@/shared/design-system/Notice';
import { RunButton } from '@/shared/design-system/RunButton';
import { ProgressMeter } from '@/shared/design-system/ProgressMeter';
import { SegmentedToggle } from '@/shared/design-system/SegmentedToggle';
import { useCreateDatasetFromUrl, useUploadDataset } from '../application/useDatasets';
import { isSupportedFilename, isValidDatasetName, nameFromFilename, SUPPORTED_EXTENSIONS } from '../domain/rules';
import type { DatasetLayer } from '../domain/entities';

type Mode = 'upload' | 'url';

interface AddDatasetDialogProps {
  onClose: () => void;
  onCreated: (name: string) => void;
}

/**
 * Two ways in: a file from disk (CSV, TSV, Parquet or JSON, optionally
 * gzipped) streamed to the lake with a progress bar, or a URL the worker
 * downloads. Either way the dataset shows up in the list as "ingesting"
 * and flips to "ready" when the worker is done.
 */
export function AddDatasetDialog({ onClose, onCreated }: AddDatasetDialogProps) {
  const [mode, setMode] = useState<Mode>('upload');
  const [file, setFile] = useState<File | null>(null);
  const [url, setUrl] = useState('');
  const [name, setName] = useState('');
  const [nameTouched, setNameTouched] = useState(false);
  const [layer, setLayer] = useState<DatasetLayer>('bronze');
  const [progress, setProgress] = useState<number | null>(null);
  const [over, setOver] = useState(false);

  const upload = useUploadDataset();
  const fromUrl = useCreateDatasetFromUrl();
  const pending = upload.isPending || fromUrl.isPending;
  const error = upload.error ?? fromUrl.error;

  const suggested = mode === 'upload' ? (file ? nameFromFilename(file.name) : '') : url ? nameFromFilename(url.split('?')[0]) : '';
  const effectiveName = nameTouched ? name : suggested;
  const nameOk = isValidDatasetName(effectiveName);
  const fileOk = file !== null && isSupportedFilename(file.name);
  const canSubmit = !pending && nameOk && (mode === 'upload' ? fileOk : url.trim().length > 0);

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!canSubmit) return;
    const done = (res: { dataset: { name: string } }) => onCreated(res.dataset.name);
    if (mode === 'upload' && file) {
      setProgress(0);
      upload.mutate({ file, name: effectiveName, layer, onProgress: setProgress }, { onSuccess: done, onSettled: () => setProgress(null) });
    } else {
      fromUrl.mutate({ url: url.trim(), name: effectiveName, layer }, { onSuccess: done });
    }
  }

  return (
    <Dialog title="Add data" onClose={onClose} busy={pending}>
      <form className="flex flex-col gap-4" onSubmit={submit}>
        <div><SegmentedToggle<Mode>
          value={mode}
          onChange={setMode}
          items={[
            { value: 'upload', label: 'Upload a file' },
            { value: 'url', label: 'From a URL' },
          ]}
        /></div>

        {mode === 'upload' ? (
          <div className="flex flex-col gap-1.5">
            <label
              className="os-drop"
              data-over={over}
              onDragOver={(e) => {
                e.preventDefault();
                setOver(true);
              }}
              onDragLeave={() => setOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setOver(false);
                if (!pending && e.dataTransfer.files[0]) setFile(e.dataTransfer.files[0]);
              }}
            >
              <input
                type="file"
                className="sr-only"
                accept={SUPPORTED_EXTENSIONS.join(',')}
                onChange={(e) => e.target.files?.[0] && setFile(e.target.files[0])}
                disabled={pending}
              />
              <FileUp size={22} strokeWidth={1.5} aria-hidden="true" style={{ color: 'var(--text-muted)' }} />
              <span className="font-semibold" style={{ color: 'var(--text-heading)', overflowWrap: 'anywhere' }}>
                {file ? file.name : 'Drop a file here, or choose one'}
              </span>
              <span className="text-[12px]" style={{ color: 'var(--text-muted)' }}>
                {file ? `${formatBytes(file.size)}. Choose another file to replace it.` : 'CSV, TSV, Parquet or JSON lines; .gz is fine.'}
              </span>
            </label>
            {file && !fileOk && <Notice>That file type isn’t supported. Use CSV, TSV, Parquet or JSON lines; .gz is fine.</Notice>}
          </div>
        ) : (
          <Field label="URL" hint="The worker downloads it; public http(s) addresses only.">
            <input
              className="os-field os-font-mono w-full"
              type="url"
              placeholder="https://example.com/export.csv"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              disabled={pending}
              spellCheck={false}
              autoFocus
            />
          </Field>
        )}

        <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-3">
          <Field
            label="Name"
            hint="This is the table name in SQL."
            error={effectiveName && !nameOk ? 'Use lowercase letters, digits and underscores, starting with a letter.' : null}
          >
            <input
              className="os-field os-font-mono w-full"
              aria-invalid={effectiveName !== '' && !nameOk}
              value={effectiveName}
              onChange={(e) => {
                setNameTouched(true);
                setName(e.target.value);
              }}
              placeholder={mode === 'upload' ? 'taken from the file name' : 'taken from the URL'}
              maxLength={63}
              spellCheck={false}
              disabled={pending}
            />
          </Field>
          <Field label="Layer">
            <select className="os-field" value={layer} onChange={(e) => setLayer(e.target.value as DatasetLayer)} disabled={pending}>
              <option value="bronze">bronze</option>
              <option value="silver">silver</option>
              <option value="gold">gold</option>
            </select>
          </Field>
        </div>

        {progress !== null && <ProgressMeter value={Math.round(progress * 100)} leftLabel="Uploading" rightLabel={`${Math.round(progress * 100)}%`} />}
        {error && <Notice>{apiErrorMessage(error)}</Notice>}

        <div className="flex justify-end gap-2">
          <Button onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <RunButton type="submit" disabled={!canSubmit}>
            {pending ? (mode === 'upload' ? 'Uploading…' : 'Queuing…') : mode === 'upload' ? 'Upload' : 'Fetch'}
          </RunButton>
        </div>
      </form>
    </Dialog>
  );
}
