import { Badge } from '../components/Badge';
import { useState, type ReactNode } from 'react';
import { copyText } from '../phase2/util';
import { useApp } from '../app/context';
import { safeHttpUrl } from '../lib/url';
import { BENEFIT_STATUS_TONE, benefitStatusLabel, COMPANY_STATUS_TONE, companyStatusLabel } from './labels';
import type { BenefitStatus, CompanyStatus } from './types';

export function CompanyStatusBadge({ status }: { status: string }) {
  const tone = COMPANY_STATUS_TONE[status as CompanyStatus] ?? COMPANY_STATUS_TONE.unverified;
  return <Badge tone={tone}>{companyStatusLabel(status)}</Badge>;
}

export function BenefitStatusBadge({ status }: { status: string | undefined }) {
  const tone = BENEFIT_STATUS_TONE[(status ?? 'not_disclosed') as BenefitStatus] ?? BENEFIT_STATUS_TONE.not_disclosed;
  return <Badge tone={tone}>{benefitStatusLabel(status)}</Badge>;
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
    <Badge tone="danger" title="Never auto-filled: answer it yourself each time">
      Sensitive — never auto-filled
    </Badge>
  );
}
