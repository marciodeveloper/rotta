INSERT OR IGNORE INTO privacy_notices (
  id, version, title, content, controller_name, contact_email, purpose,
  legal_basis, retention_days, is_current, status
) VALUES (
  '00000000-0000-4000-8000-000000000001',
  'draft-cloudflare-2026.01',
  'Aviso de privacidade — versão de trabalho',
  'Este aviso é um rascunho operacional e depende de aprovação antes da coleta pública. Os dados serão usados para receber, validar e avaliar o interesse de empresas e profissionais em participar futuramente da ROTTA. O envio não garante aprovação nem publicação.',
  'ROTTA — controlador a confirmar',
  'privacidade@example.test',
  'Receber, confirmar e avaliar manifestações de interesse de empresas e profissionais para possível inclusão futura na ROTTA.',
  NULL,
  NULL,
  0,
  'draft'
);
