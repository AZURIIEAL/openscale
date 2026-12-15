import { ansiSegments, collapseCarriageReturns, pickMime, type Output } from '../domain/notebook';
import { HtmlOutput, MarkdownOutput } from './RichText';

/** A code cell's outputs: printed text, tables, plots, errors. */
export function OutputArea({ outputs }: { outputs: Output[] }) {
  if (outputs.length === 0) return null;
  return (
    <div className="nb-outputs">
      {outputs.map((o, i) => (
        <OutputView key={i} output={o} />
      ))}
    </div>
  );
}

function OutputView({ output: o }: { output: Output }) {
  switch (o.output_type) {
    case 'stream':
      return (
        <pre className="nb-stream" data-name={o.name}>
          <Ansi text={collapseCarriageReturns(o.text)} />
        </pre>
      );
    case 'error':
      return (
        <pre className="nb-error">
          <Ansi text={o.traceback.length ? o.traceback.join('\n') : `${o.ename}: ${o.evalue}`} />
        </pre>
      );
    case 'display_data':
    case 'execute_result': {
      const mime = pickMime(o.data);
      const value = mime ? String(o.data[mime]) : '';
      switch (mime) {
        case 'image/png':
        case 'image/jpeg':
          return <img className="nb-image" alt="Output" src={`data:${mime};base64,${value.replace(/\s/g, '')}`} />;
        case 'image/svg+xml':
          // As an <img>, an SVG can't run script.
          return <img className="nb-image" alt="Output" src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(value)}`} />;
        case 'text/html':
          return <HtmlOutput html={value} />;
        case 'text/markdown':
          return <MarkdownOutput source={value} />;
        case 'text/plain':
          return (
            <pre className="nb-stream">
              <Ansi text={value} />
            </pre>
          );
        default:
          return (
            <span className="text-[12px]" style={{ color: 'var(--text-subtle)' }}>
              This output ({Object.keys(o.data).join(', ') || 'empty'}) can’t be shown here.
            </span>
          );
      }
    }
  }
}

function Ansi({ text }: { text: string }) {
  return (
    <>
      {ansiSegments(text).map((s, i) =>
        s.color || s.bold ? (
          <span key={i} className={s.color ? `nb-ansi-${s.color}` : undefined} style={s.bold ? { fontWeight: 700 } : undefined}>
            {s.text}
          </span>
        ) : (
          s.text
        ),
      )}
    </>
  );
}
