// QIF for HomeBank's import assistant: one !Account block per account, DD/MM/YYYY dates (pick d-m-y there).
const clean = (s) => String(s ?? '').replace(/[\r\n]+/g, ' ').replace(/\^/g, '').trim();

export function buildQif(rows, accounts, categories) {
  const catById = new Map(categories.map((c) => [c.id, c]));
  const catName = (id) => {
    const c = catById.get(id);
    if (!c) return '';
    const parent = c.parent_id ? catById.get(c.parent_id) : null;
    return parent ? `${parent.name}:${c.name}` : c.name;
  };
  const accName = (id) => accounts.find((a) => a.id === id)?.name ?? '';
  const out = rows.filter((r) => r.include && r.status !== 'transfer_in');
  const lines = [];
  for (const accountId of [...new Set(out.map((r) => r.accountId))]) {
    lines.push('!Account', `N${accName(accountId)}`, 'TBank', '^', '!Type:Bank');
    const txs = out.filter((r) => r.accountId === accountId).sort((a, b) => a.date.localeCompare(b.date));
    for (const r of txs) {
      const [y, m, d] = r.date.split('-');
      lines.push(`D${d}/${m}/${y}`, `T${r.amount.toFixed(2)}`);
      if (clean(r.payee)) lines.push(`P${clean(r.payee)}`);
      if (clean(r.memo)) lines.push(`M${clean(r.memo)}`);
      const cat = r.status === 'transfer' ? `[${accName(r.transferAccountId)}]` : catName(r.categoryId);
      if (cat) lines.push(`L${cat}`);
      lines.push('^');
    }
  }
  return lines.length ? `${lines.join('\n')}\n` : '';
}
