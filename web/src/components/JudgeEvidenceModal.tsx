import { Check, Copy, Download, X } from 'lucide-react';
import { useState } from 'react';

interface JudgeEvidenceModalProps {
  open: boolean;
  onClose: () => void;
  markdownReport: string;
  jsonReport: string;
  onCopied?: (msg: string) => void;
}

export function JudgeEvidenceModal({
  open,
  onClose,
  markdownReport,
  jsonReport,
  onCopied,
}: JudgeEvidenceModalProps) {
  const [format, setFormat] = useState<'md' | 'json'>('md');
  const [copied, setCopied] = useState(false);

  if (!open) return null;

  const activeText = format === 'md' ? markdownReport : jsonReport;

  const handleCopy = async () => {
    await navigator.clipboard?.writeText(activeText).catch(() => {});
    setCopied(true);
    onCopied?.(`Copied ${format.toUpperCase()} judge evidence snapshot`);
    window.setTimeout(() => setCopied(false), 1800);
  };

  const handleDownload = () => {
    const ext = format === 'md' ? 'md' : 'json';
    const mime = format === 'md' ? 'text/markdown;charset=utf-8' : 'application/json;charset=utf-8';
    const blob = new Blob([activeText], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `twiggy-genie-evidence-${new Date().toISOString().slice(0, 10)}.${ext}`;
    a.click();
    URL.revokeObjectURL(url);
    onCopied?.(`Downloaded evidence.${ext}`);
  };

  return (
    <div className="v29-drawer-backdrop" onClick={onClose}>
      <div
        className="v211-evidence-modal"
        role="dialog"
        aria-label="Judge evidence snapshot"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex-between" style={{ marginBottom: 12 }}>
          <div>
            <strong style={{ fontSize: '1.05rem' }}>Judge Evidence Snapshot</strong>
            <div style={{ fontSize: '0.8rem', color: 'var(--ink-soft)' }}>
              Session guardrails, profile constraints, order totals, and ratings
            </div>
          </div>
          <button type="button" className="ed-icon-btn" aria-label="Close evidence modal" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div className="v211-evidence-toolbar">
          <div className="v27-tip-group">
            <button
              type="button"
              className={`v27-tip-pill ${format === 'md' ? 'active' : ''}`}
              onClick={() => setFormat('md')}
            >
              Markdown
            </button>
            <button
              type="button"
              className={`v27-tip-pill ${format === 'json' ? 'active' : ''}`}
              onClick={() => setFormat('json')}
            >
              JSON
            </button>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="pill-outline pill-sm" onClick={handleCopy}>
              {copied ? <Check size={13} /> : <Copy size={13} />}
              {copied ? 'Copied' : 'Copy'}
            </button>
            <button type="button" className="pill-ink pill-sm" onClick={handleDownload}>
              <Download size={13} /> Download
            </button>
          </div>
        </div>

        <pre className="v211-evidence-pre">{activeText}</pre>
      </div>
    </div>
  );
}