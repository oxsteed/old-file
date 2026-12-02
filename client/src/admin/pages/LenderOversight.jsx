import React, { useEffect, useState } from 'react';
import api from '../../api/axios';

export default function LenderOversight() {
  const [snapshot, setSnapshot] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    api.get('/admin/lender/oversight')
      .then((r) => setSnapshot(r.data))
      .catch((e) => setError(e?.response?.data?.error || e.message));
  }, []);

  if (error) return <p className="p-4 text-sm text-red-300">{error}</p>;
  if (!snapshot) return <p className="p-4 text-sm text-gray-400">Loading lender oversight…</p>;

  const sections = [
    ['Invite send approvals', snapshot.inviteQueue],
    ['Raise open approvals', snapshot.raiseOpenQueue],
    ['Proof funding confirmations', snapshot.proofFundingQueue],
    ['Payout releases', snapshot.payoutQueue],
    ['Withdrawals', snapshot.withdrawalQueue],
  ];

  return (
    <main className="p-4 text-white">
      <h1 className="text-2xl font-bold">Lender oversight</h1>
      <p className="mt-2 text-sm text-gray-400">Total raised and outstanding by status are derived live from the lender raise ledger.</p>
      <ul className="mt-4 grid gap-2 text-sm md:grid-cols-2">
        {(snapshot.raiseSummary || []).map((row) => (
          <li key={row.status} className="rounded border border-gray-700 p-3">
            {row.status}: goal {row.goal_cents} · funded {row.funded_cents} · reserved {row.reserved_cents}
          </li>
        ))}
      </ul>
      {sections.map(([title, rows]) => (
        <section key={title} className="mt-6">
          <h2 className="text-lg font-semibold">{title}</h2>
          <pre className="mt-2 overflow-auto rounded bg-gray-950 p-3 text-xs text-gray-300">{JSON.stringify(rows || [], null, 2)}</pre>
        </section>
      ))}
    </main>
  );
}