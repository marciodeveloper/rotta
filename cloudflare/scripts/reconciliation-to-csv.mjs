import { readFileSync } from 'node:fs';

const inputPath = process.argv[2];
if (!inputPath) {
  console.error('Uso: node scripts/reconciliation-to-csv.mjs <resultado-wrangler.json>');
  process.exitCode = 2;
} else {
  const payload = JSON.parse(readFileSync(inputPath, 'utf8'));
  const rows = Array.isArray(payload) ? (payload[0]?.results ?? []) : (payload.results ?? []);
  const columns = [
    'contract_version', 'source_id', 'source', 'applicant_type', 'document_hash', 'document_hash_v2',
    'email_hash', 'email_hash_v2', 'phone_hash', 'phone_hash_v2', 'hash_key_version', 'encryption_key_version',
    'document_last_four', 'business_name', 'category', 'city', 'state', 'status', 'email_confirmed_at',
    'privacy_notice_version', 'created_at', 'updated_at',
  ];
  const safe = (value) => {
    let text = String(value ?? '').replaceAll('\0', '');
    if (/^[\p{C}\p{Z}\s]*[=+\-@]/u.test(text)) text = `'${text}`;
    return `"${text.replaceAll('"', '""')}"`;
  };
  process.stdout.write(`${columns.map(safe).join(',')}\n`);
  for (const row of rows) process.stdout.write(`${columns.map((column) => safe(row[column])).join(',')}\n`);
}
