import { describe, expect, it } from 'vitest';
import { leavesFor, providerFor, requestMessages, stepLabel } from './rules';

describe('requestMessages', () => {
  it('sends the conversation plus the new question', () => {
    expect(
      requestMessages(
        [
          { role: 'user', text: 'How many rows?' },
          { role: 'assistant', text: '1,704.', steps: [{ tool: 'run_query', input: {}, error: false }] },
        ],
        '  And per year? ',
      ),
    ).toEqual([
      { role: 'user', text: 'How many rows?' },
      { role: 'assistant', text: '1,704.' },
      { role: 'user', text: 'And per year?' },
    ]);
  });

  it('drops a failed exchange and keeps only the newest turns', () => {
    const failed = requestMessages([{ role: 'user', text: 'lost' }], 'again');
    expect(failed).toEqual([{ role: 'user', text: 'again' }]);
    const long = Array.from({ length: 60 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', text: `t${i}` }) as const);
    const sent = requestMessages(long, 'next');
    expect(sent.length).toBeLessThanOrEqual(39);
    expect(sent[0].role).toBe('user');
    expect(sent.at(-1)).toEqual({ role: 'user', text: 'next' });
  });
});

describe('stepLabel', () => {
  it('says what each tool did', () => {
    expect(stepLabel({ tool: 'run_query', input: { sql: 'SELECT 1' }, error: false })).toBe('Ran a query');
    expect(stepLabel({ tool: 'describe_dataset', input: { dataset: 'orders' }, error: false })).toBe('Read “orders”');
    expect(stepLabel({ tool: 'propose_change', input: { title: 'Monthly revenue' }, error: false })).toBe('Proposed “Monthly revenue”');
    expect(stepLabel({ tool: 'list_datasets', input: {}, error: true })).toBe('Listed datasets (failed)');
    expect(stepLabel({ tool: 'mystery', input: {}, error: false })).toBe('mystery');
  });
});

describe('providers', () => {
  const claude = { id: 'claude', name: 'Claude', model: 'claude-opus-5-5' };
  const groq = { id: 'groq', name: 'Groq', model: 'openai/gpt-oss-120b' };
  it('asks the one picked, or the first when it is gone', () => {
    expect(providerFor([claude, groq], 'groq')).toBe(groq);
    expect(providerFor([claude, groq], undefined)).toBe(claude);
    expect(providerFor([claude], 'groq')).toBe(claude);
    expect(providerFor([], 'groq')).toBeUndefined();
  });
  it('names who the data goes to', () => {
    expect(leavesFor(claude)).toBe('the Claude API (claude-opus-5-5)');
    expect(leavesFor(groq)).toBe('Groq (openai/gpt-oss-120b)');
  });
});
