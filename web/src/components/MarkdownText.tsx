import type { ReactNode } from 'react';

function renderInline(text: string, keyPrefix: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  const rx = /(\*\*[^*\n]+\*\*|`[^`\n]+`|\[[^\]\n]+\]\((?:https?:\/\/[^\s)]+|\/[^\s)]*)\)|\*[^*\s](?:[^*\n]*[^*\s])?\*)/g;
  let last = 0;
  let idx = 0;
  let match: RegExpExecArray | null;

  while ((match = rx.exec(text)) !== null) {
    if (match.index > last) {
      nodes.push(text.slice(last, match.index));
    }
    const token = match[0];
    const k = `${keyPrefix}_${idx++}`;

    if (token.startsWith('**') && token.endsWith('**')) {
      nodes.push(<strong key={k}>{token.slice(2, -2)}</strong>);
    } else if (token.startsWith('`') && token.endsWith('`')) {
      nodes.push(
        <code key={k} className="md-inline-code">
          {token.slice(1, -1)}
        </code>,
      );
    } else if (token.startsWith('[')) {
      const linkMatch = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(token);
      if (linkMatch) {
        const [, label, href] = linkMatch;
        const external = /^https?:\/\//i.test(href);
        nodes.push(
          <a
            key={k}
            href={href}
            className="md-link"
            {...(external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
          >
            {label}
          </a>,
        );
      } else {
        nodes.push(token);
      }
    } else if (token.startsWith('*') && token.endsWith('*')) {
      nodes.push(<em key={k}>{token.slice(1, -1)}</em>);
    } else {
      nodes.push(token);
    }

    last = match.index + token.length;
  }

  if (last < text.length) {
    nodes.push(text.slice(last));
  }
  return nodes;
}

function splitTableRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((cell) => cell.trim());
}

function isTableSeparator(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes('|')) return false;
  return /^\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?$/.test(trimmed);
}

function parseAlignments(line: string): Array<'left' | 'center' | 'right'> {
  return splitTableRow(line).map((cell) => {
    const left = cell.startsWith(':');
    const right = cell.endsWith(':');
    if (left && right) return 'center';
    if (right) return 'right';
    return 'left';
  });
}

function isNumericCell(cell: string): boolean {
  const plain = cell.replace(/\*\*/g, '').replace(/`/g, '').trim();
  if (!plain) return false;
  return /^(?:\u20b9\s*)?\d+(?:[.,\u2013-]\d+)*(?:\s*(?:min|m|\/5|%))?$/i.test(plain);
}

export function MarkdownText({ text }: { text: string }) {
  const lines = String(text ?? '').replace(/\r\n/g, '\n').split('\n');
  const blocks: ReactNode[] = [];
  let i = 0;
  let bIdx = 0;

  while (i < lines.length) {
    const line = lines[i];

    if (!line.trim()) {
      i++;
      continue;
    }

    // Fenced code block
    if (line.trim().startsWith('```')) {
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      blocks.push(
        <pre key={`b_${bIdx++}`} className="md-code-block">
          <code>{codeLines.join('\n')}</code>
        </pre>,
      );
      continue;
    }

    // Horizontal rule
    if (/^\s*(?:---|\*\*\*)\s*$/.test(line)) {
      blocks.push(<hr key={`b_${bIdx++}`} className="md-hr" />);
      i++;
      continue;
    }

    // Heading
    const headingMatch = /^(#{1,4})\s+(.+)$/.exec(line.trim());
    if (headingMatch) {
      const level = headingMatch[1].length;
      const content = renderInline(headingMatch[2], `h_${bIdx}`);
      blocks.push(
        <div key={`b_${bIdx++}`} className={`md-h md-h${level}`}>
          {content}
        </div>,
      );
      i++;
      continue;
    }

    // GFM pipe table
    if (line.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const headers = splitTableRow(line);
      const rawAligns = parseAlignments(lines[i + 1]);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim() !== '' && lines[i].includes('|')) {
        const parsed = splitTableRow(lines[i]);
        while (parsed.length < headers.length) parsed.push('');
        rows.push(parsed.slice(0, headers.length));
        i++;
      }

      const colIsNum = headers.map((_, ci) => {
        if (rawAligns[ci] === 'right') return true;
        const sample = rows.map((r) => r[ci]).filter((c) => c.trim().length > 0);
        return sample.length > 0 && sample.every(isNumericCell);
      });

      const tableKey = `t_${bIdx++}`;
      blocks.push(
        <div key={tableKey} className="md-table-wrap">
          <table className="md-table">
            <thead>
              <tr>
                {headers.map((h, ci) => (
                  <th
                    key={ci}
                    style={{ textAlign: colIsNum[ci] ? 'right' : (rawAligns[ci] ?? 'left') }}
                  >
                    {renderInline(h, `${tableKey}_h_${ci}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, ri) => (
                <tr key={ri}>
                  {row.map((cell, ci) => (
                    <td
                      key={ci}
                      className={colIsNum[ci] ? 'md-num' : undefined}
                      style={{ textAlign: colIsNum[ci] ? 'right' : (rawAligns[ci] ?? 'left') }}
                    >
                      {renderInline(cell, `${tableKey}_${ri}_${ci}`)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }

    // Unordered list
    if (/^\s*[-*]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*[-*]\s+/, ''));
        i++;
      }
      const listKey = `ul_${bIdx++}`;
      blocks.push(
        <ul key={listKey} className="md-list">
          {items.map((item, li) => (
            <li key={li}>{renderInline(item, `${listKey}_${li}`)}</li>
          ))}
        </ul>,
      );
      continue;
    }

    // Ordered list
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*\d+\.\s+/, ''));
        i++;
      }
      const listKey = `ol_${bIdx++}`;
      blocks.push(
        <ol key={listKey} className="md-list">
          {items.map((item, li) => (
            <li key={li}>{renderInline(item, `${listKey}_${li}`)}</li>
          ))}
        </ol>,
      );
      continue;
    }

    // Paragraph (stop before another block element)
    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !lines[i].trim().startsWith('```') &&
      !/^\s*(?:---|\*\*\*)\s*$/.test(lines[i]) &&
      !/^#{1,4}\s+/.test(lines[i].trim()) &&
      !/^\s*[-*]\s+/.test(lines[i]) &&
      !/^\s*\d+\.\s+/.test(lines[i]) &&
      !(lines[i].includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1]))
    ) {
      paraLines.push(lines[i]);
      i++;
    }
    const pKey = `p_${bIdx++}`;
    blocks.push(
      <p key={pKey} className="md-p">
        {paraLines.map((pl, pi) => (
          <span key={pi}>
            {pi > 0 && <br />}
            {renderInline(pl, `${pKey}_${pi}`)}
          </span>
        ))}
      </p>,
    );
  }

  return <div className="md-root">{blocks}</div>;
}