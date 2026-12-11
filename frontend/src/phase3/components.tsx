import { useState, type ReactNode } from 'react';
import { copyText } from '../phase2/util';
import { useApp } from '../app/context';
import { safeHttpUrl } from '../lib/url';
import { BENEFIT_STATUS_CLASS, benefitStatusLabel, COMPANY_STATUS_CLASS, companyStatusLabel } from './labels';
import type { BenefitStatus, CompanyStatus } from './types';

export function CompanyStatusBadge({ status }: { status: string }) {
  const cls = COMPANY_STATUS_CLASS[status as CompanyStatus] ?? COMPANY_STATUS_CLASS.unverified;
  return <span className={`chip ${cls}`}>{companyStatusLabel(status)}</span>;
}

export function BenefitStatusBadge({ status }: { status: string | undefined }) {
  const cls = BENEFIT_STATUS_CLASS[(status ?? 'not_disclosed') as BenefitStatus] ?? BENEFIT_STATUS_CLASS.not_disclosed;
  return <span className={`chip ${cls}`}>{benefitStatusLabel(status)}</span>;
}

/** External link that renders only for http(s) URLs; otherwise plain text (or nothing). */
export function SafeLink({ href, children, className = 'text-indigo-600 underline tap-link break-all dark:text-indigo-400' }: { href: string | null | undefined; children: ReactNode; className?: string }) {
  const safe = safeHttpUrl(href);
  if (!safe) return <span className="break-all">{children}</span>;
  return (
    <a href={safe} target="_blank" rel="noopener noreferrer" className={className}>
      {children}
    </a>
  );
}

export function CopyButton({ text, label = 'Copy', className = 'btn-ghost' }: { text: string; label?: string; className?: string }) {
  const { toast } = useApp();
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className={className}
      onClick={() =>
        copyText(text).then(
          () => {
            setDone(true);
            setTimeout(() => setDone(false), 1500);
          },
          () => toast('Copy failed', 'error'),
        )
      }
    >
      {done ? 'Copied' : label}
    </button>
  );
}

export function SensitiveChip() {
  return (
    <span className="chip bg-rose-100 text-rose-800 dark:bg-rose-900/50 dark:text-rose-200" title="Never auto-filled: answer it yourself each time">
      Sensitive — never auto-filled
    </span>
  );
}
