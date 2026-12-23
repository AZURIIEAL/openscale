import { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { apiErrorMessage } from '@/shared/auth/rules';
import { Button } from '@/shared/design-system/Button';
import { Field } from '@/shared/design-system/Field';
import { IconButton } from '@/shared/design-system/IconButton';
import { Empty, Loading, Notice } from '@/shared/design-system/Notice';
import { RunButton } from '@/shared/design-system/RunButton';
import { useSaveRules, useTestRules } from '../application/useDatasets';
import type { Dataset, QualityRule, RuleStat, RulesTestResult } from '../domain/entities';
import { RULE_TIERS, describeStat, flagColumn, moveRule, nextRuleId, normalizeRules, ruleErrors, sameRules } from '../domain/qualityRules';
import { useCanWrite } from '@/shared/project/useCurrentProject';

const code = 'os-field os-font-mono w-full';

interface RulesEditorProps {
  dataset: Dataset;
  /** The rules as edited so far. */
  draft: QualityRule[];
  /** Null puts the saved rules back. */
  onDraft: (rules: QualityRule[] | null) => void;
}

/**
 * The dataset's quality rules as an editable list. Order is priority: a row
 * removed by one rule is not removed again by a later one. Save checks every
 * condition against the data on the server; Test counts what a validate run
 * would keep, remove and flag, per rule, without writing anything.
 */
export function RulesEditor({ dataset, draft, onDraft }: RulesEditorProps) {
  const [tested, setTested] = useState<{ rules: QualityRule[]; result: RulesTestResult } | null>(null);
  const save = useSaveRules();
  const canWrite = useCanWrite();
  const test = useTestRules();

  const errors = useMemo(() => ruleErrors(draft, dataset.columns), [draft, dataset.columns]);
  const valid = Object.keys(errors).length === 0;
  const dirty = !sameRules(draft, dataset.rules);
  const ready = dataset.status === 'ready';
  // A test describes the rules it ran; once they change it no longer applies.
  const current = tested && sameRules(tested.rules, draft) ? tested.result : null;
  const stats = new Map<string, RuleStat>((current?.rules ?? []).map((s) => [s.id, s]));

  // An edit makes the last save's outcome (error or "Saved") out of date.
  const setDraft = (next: QualityRule[] | null) => {
    if (!save.isIdle) save.reset();
    onDraft(next);
  };
  const update = (i: number, patch: Partial<QualityRule>) => setDraft(draft.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  const addRule = () => setDraft([...draft, { id: nextRuleId(draft), tier: 'reject', when: '' }]);

  function onTest() {
    const rules = normalizeRules(draft);
    test.mutate({ name: dataset.name, rules }, { onSuccess: (result) => setTested({ rules, result }) });
  }

  function onSave() {
    save.mutate({ name: dataset.name, rules: normalizeRules(draft) }, { onSuccess: (saved) => onDraft(saved.rules) });
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="max-w-[75ch]" style={{ color: 'var(--text-muted)' }}>
        <p className="m-0">
          Rules run in order when you validate this dataset. Each condition is SQL over the dataset’s columns; a row removed by one rule isn’t removed
          again by a later one.
        </p>
        {dataset.columns.length > 0 && (
          <p className="m-0 mt-2 text-[12px]" style={{ overflowWrap: 'anywhere' }}>
            Columns: <span className="os-font-mono">{dataset.columns.map((c) => c.name).join(', ')}</span>
          </p>
        )}
      </div>

      {draft.length === 0 ? (
        <Empty
          title="No rules yet"
          action={
            <Button onClick={addRule}>
              <Plus size={16} strokeWidth={1.75} aria-hidden="true" /> Add rule
            </Button>
          }
        >
          Add one, for example reject rows where <span className="os-font-mono text-[13px]">amount &lt; 0</span>.
        </Empty>
      ) : (
        <ol className="m-0 flex list-none flex-col gap-3 p-0">
          {draft.map((rule, i) => (
            <RuleRow
              key={i}
              index={i}
              count={draft.length}
              rule={rule}
              error={errors[i]}
              stat={stats.get(rule.id.trim())}
              onChange={(patch) => update(i, patch)}
              onMove={(by) => setDraft(moveRule(draft, i, by))}
              onRemove={() => setDraft(draft.filter((_, j) => j !== i))}
            />
          ))}
        </ol>
      )}
      {errors[-1] && <Notice>{errors[-1]}</Notice>}

      {(draft.length > 0 || dirty) && (
        <div className="flex flex-wrap items-center gap-2">
          {canWrite && (
            <RunButton onClick={onSave} disabled={!dirty || !valid || save.isPending}>
              {save.isPending ? 'Saving…' : 'Save rules'}
            </RunButton>
          )}
          <Button
            onClick={onTest}
            disabled={!ready || !valid || draft.length === 0 || test.isPending}
            title={ready ? 'Count what these rules would do, without saving' : 'Available once the dataset is ready'}
          >
            {test.isPending ? 'Testing…' : 'Test'}
          </Button>
          {dirty && <Button onClick={() => setDraft(null)}>Discard changes</Button>}
          {draft.length > 0 && (
            <Button className="sm:ml-auto" onClick={addRule}>
              <Plus size={16} strokeWidth={1.75} aria-hidden="true" /> Add rule
            </Button>
          )}
        </div>
      )}

      {save.isError && <Notice>{cleanError(save.error)}</Notice>}
      {save.isSuccess && !dirty && <Notice tone="success">Saved. The next validate run uses these rules.</Notice>}
      {test.isPending && <Loading>Counting over every row…</Loading>}
      {test.isError && <Notice>{cleanError(test.error)}</Notice>}
      {current && <TestSummary result={current} />}
      {tested && !current && !test.isPending && <Notice tone="info">The rules changed since the last test.</Notice>}
    </div>
  );
}

interface RuleRowProps {
  index: number;
  count: number;
  rule: QualityRule;
  error?: string;
  stat?: RuleStat;
  onChange: (patch: Partial<QualityRule>) => void;
  onMove: (by: -1 | 1) => void;
  onRemove: () => void;
}

function RuleRow({ index, count, rule, error, stat, onChange, onMove, onRemove }: RuleRowProps) {
  const tier = RULE_TIERS.find((t) => t.value === rule.tier);
  return (
    <li className="os-well rule-row" aria-label={`Rule ${index + 1}`}>
      <div className="flex items-center gap-1">
        <span className="os-tabular-nums mr-auto font-semibold" style={{ color: 'var(--text-heading)' }}>
          Rule {index + 1}
        </span>
        <IconButton label="Move rule up (earlier rules win)" onClick={() => onMove(-1)} disabled={index === 0}>
          <ArrowUp size={16} strokeWidth={1.75} aria-hidden="true" />
        </IconButton>
        <IconButton label="Move rule down" onClick={() => onMove(1)} disabled={index === count - 1}>
          <ArrowDown size={16} strokeWidth={1.75} aria-hidden="true" />
        </IconButton>
        <IconButton label="Remove rule" variant="crit" onClick={onRemove}>
          <Trash2 size={16} strokeWidth={1.75} aria-hidden="true" />
        </IconButton>
      </div>
      <Field label="Condition that marks a bad row">
        <textarea
          className={code}
          style={{ minHeight: 40, resize: 'vertical' }}
          spellCheck={false}
          rows={1}
          placeholder="fare < 0"
          value={rule.when}
          onChange={(e) => onChange({ when: e.target.value })}
        />
      </Field>
      <div className="rule-fields">
        <Field label="Matching rows" hint={tier?.description}>
          <select className="os-field" value={rule.tier} onChange={(e) => onChange({ tier: e.target.value as QualityRule['tier'] })}>
            {RULE_TIERS.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </select>
        </Field>
        {rule.tier === 'flag' && (
          <Field label="Flag column">
            <input
              className={code}
              title="The true/false column added to kept rows"
              spellCheck={false}
              placeholder={flagColumn({ id: rule.id })}
              value={rule.column ?? ''}
              onChange={(e) => onChange({ column: e.target.value })}
            />
          </Field>
        )}
        <Field label="Rule id">
          <input className={code} spellCheck={false} value={rule.id} onChange={(e) => onChange({ id: e.target.value })} />
        </Field>
        <Field label="Note (optional)">
          <input className="os-field w-full" placeholder="What this rule catches" value={rule.note ?? ''} onChange={(e) => onChange({ note: e.target.value })} />
        </Field>
      </div>
      {error ? (
        <Notice>{error}</Notice>
      ) : (
        stat && (
          <p className="os-tabular-nums m-0" style={{ color: 'var(--text-heading)' }}>
            {describeStat(stat)}
          </p>
        )
      )}
    </li>
  );
}

function TestSummary({ result }: { result: RulesTestResult }) {
  if (result.error) return <Notice>{result.error}</Notice>;
  const n = (v?: number) => (v ?? 0).toLocaleString();
  return (
    <p className="os-tabular-nums m-0" role="status">
      Of {n(result.rowsIn)} rows, <strong style={{ color: 'var(--text-heading)' }}>{n(result.rowsOut)} would be kept</strong>, {n(result.rejected)} rejected and{' '}
      {n(result.quarantined)} quarantined. <span style={{ color: 'var(--text-muted)' }}>Counted in {n(result.durationMs)} ms; nothing was changed.</span>
    </p>
  );
}

/** "PUT /api/... failed: 400 invalid rules: rule x: ..." -> "rule x: ..." */
function cleanError(err: unknown): string {
  return apiErrorMessage(err).replace(/^invalid rules: /, '');
}
