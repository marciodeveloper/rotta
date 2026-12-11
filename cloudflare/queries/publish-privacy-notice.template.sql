-- TEMPLATE: não executar sem substituir todos os marcadores e obter aprovação formal.
-- COLLECTION_ENABLED deve permanecer false durante esta operação.
BEGIN TRANSACTION;

UPDATE privacy_notices SET is_current = 0, updated_at = CURRENT_TIMESTAMP WHERE is_current = 1;

INSERT INTO privacy_notices (
  id, version, title, content, controller_name, contact_email, purpose,
  legal_basis, retention_days, is_current, status, published_at
) VALUES (
  'SUBSTITUIR_UUID',
  'SUBSTITUIR_VERSAO_APROVADA',
  'Aviso de privacidade do pré-cadastro ROTTA',
  'SUBSTITUIR_TEXTO_INTEGRAL_APROVADO',
  'SUBSTITUIR_CONTROLADOR_REAL',
  'SUBSTITUIR_CONTATO_DE_PRIVACIDADE',
  'SUBSTITUIR_FINALIDADE_APROVADA',
  'SUBSTITUIR_BASE_LEGAL_APROVADA',
  0, -- SUBSTITUIR pela retenção aprovada em dias; zero fará a constraint falhar.
  1,
  'published',
  CURRENT_TIMESTAMP
);

COMMIT;

-- Verificação obrigatória antes de qualquer proposta de abertura:
SELECT version, controller_name, contact_email, purpose, legal_basis, retention_days, status, is_current
FROM privacy_notices WHERE is_current = 1;
