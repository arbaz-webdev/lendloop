// Workflow 2 · "Send reminder (mock email)"  — runs once per overdue loan.
// MOCK: logs the reminder. Swap for a Send Email / Gmail node (credentials in n8n's
// credential store) and keep the try/catch semantics via the node's error output.
// A failed send is still written back to Convex as status "failed", so it's visible.
const loan = $json;
let status = 'sent';
let error = null;

try {
  if (!loan.borrower || !loan.borrower.email) throw new Error('No borrower email');
  const days = loan.daysOverdue === 1 ? '1 day' : `${loan.daysOverdue} days`;
  const text =
    `Hi ${loan.borrower.firstName}, a friendly reminder that the ${loan.toolName} ` +
    `was due back on ${loan.endDate} (${days} ago). Please arrange to return it to the lender.`;
  const masked = loan.borrower.email.replace(/^(.).*(@.*)$/, '$1***$2');
  console.log(`[LendLoop mock reminder] to=${masked}\n${text}`);
} catch (e) {
  status = 'failed';
  error = e.message;
}

return {
  json: {
    loanId: loan.loanId,
    idempotencyKey: loan.idempotencyKey,
    status,
    channel: 'email-mock',
    error,
  },
};
