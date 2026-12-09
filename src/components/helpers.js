export function formatDateTime(iso) {
  if (!iso) return '–';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
}

export function formatDateOnly(iso) {
  if (!iso) return '–';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export function getResultBadgeClass(result) {
  switch (result) {
    case 'EPR Eligible':
    case 'PAN Eligible':
    case 'GST Available':
      return 'bg-emerald-100 text-emerald-800 border-emerald-200';
    case 'EPR Not Eligible':
    case 'PAN Not Eligible':
      return 'bg-rose-100 text-rose-800 border-rose-200';
    case 'Review Required':
    case 'PAN Review Required':
    case 'To Be Confirmed':
    case 'Insufficient Data':
      return 'bg-amber-100 text-amber-800 border-amber-200';
    case 'Not Registered':
    case 'GST Not Available':
      return 'bg-slate-100 text-slate-600 border-slate-200';
    case 'Not Registered – Expected Source':
      return 'bg-slate-100 text-slate-700 border-slate-300';
    default:
      return 'bg-slate-100 text-slate-600 border-slate-200';
  }
}

export function buildEmailDraft(run, userName = 'Operations Team') {
  if (!run) return { subject: '', body: '' };
  const ref = run.internalRefNo || 'CSS';
  const clientName = run.entityName || 'Client';
  const fy = run.financialYear || '2026-27';
  const ov = run.overallSummary || { total: 0, eligible: 0 };
  const byTx = run.summaryByTx || {};

  const txReviewed = ['Purchase', 'Sales']
    .filter((tx) => (byTx[tx]?.total || 0) > 0)
    .join(' / ') || 'Purchase / Sales';

  const summaryLines = ['Data Type | Total Parties | EPR Eligible | EPR Not Eligible | Review Required | Not Registered'];
  summaryLines.push('--- | --- | --- | --- | --- | ---');
  for (const tx of ['Purchase', 'Sales']) {
    const b = byTx[tx];
    if (!b || b.total === 0) continue;
    summaryLines.push(
      `${tx} | ${b.total} | ${b.eligible} | ${b.notEligible} | ${b.reviewRequired} | ${b.notRegistered}`
    );
  }

  const subject = `Registration Status of Business Partners – ${clientName} – FY ${fy} – Ref: ${ref}`;
  const body = `Dear Sir/Madam,

As part of your Plastic EPR compliance, we have reviewed the registration status of your business partners on the CPCB plastic EPR portal, based on the data shared by you.

Entity name: ${clientName}
Financial year of data: ${fy}
Data reviewed: ${txReviewed}
Parties reviewed: ${ov.total || 0}; EPR Eligible (at GST level): ${ov.eligible || 0}

Summary by Transaction Type:
${summaryLines.join('\n')}

The detailed party-wise report is attached. We request you to review it and confirm the status of each party, or share any corrections, at the earliest.

Parties that are not registered, or are registered under a type that does not fit the transaction, may affect your EPR compliance, and our team will be glad to guide you on the next steps.

CSS Internal Reference No.: ${ref}

Regards,
${userName}
Climeto Sustainable Services`;

  return { subject, body };
}
