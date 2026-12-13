-- AVISO PREPARADO PARA REVISÃO: não executar remotamente sem aprovação formal.
-- Derivado de deploy/public/privacy-notice.html, versão histórica 2026-11-01,
-- na branch origin/chore/prelaunch-release-readiness.
-- COLLECTION_ENABLED e EMAIL_DELIVERY_ENABLED devem permanecer false.
-- Este é o primeiro aviso publicado: a inserção só ocorre se não existir outro
-- aviso vigente nem a mesma versão. O rascunho histórico não é alterado.
-- A publicação depende da migration 0007 e da configuração de retenção em 180 dias.

INSERT INTO privacy_notices (
  id, version, title, content, controller_name, contact_email, purpose,
  legal_basis, retention_days, is_current, status, published_at
) SELECT
  '9893110d-4159-4764-9b5f-88587eb93d7f',
  'privacy-2026.01',
  'Aviso de privacidade do pré-cadastro ROTTA',
  'AVISO DE PRIVACIDADE DO PRÉ-CADASTRO ROTTA

Versão privacy-2026.01

Este aviso se aplica ao pré-cadastro público da ROTTA e apresenta, de forma transparente, como os dados pessoais são tratados nesta etapa.

1. QUEM É RESPONSÁVEL PELO TRATAMENTO?

O controlador desta iniciativa é a Serra Dev, CNPJ 48.171.360/0001-82, representada por José Márcio Vieira Barthem da Costa.

Contato para assuntos relacionados à privacidade: jose.barthem@serradev.com.

2. QUAL É A FINALIDADE?

O pré-cadastro organiza antecipadamente informações de empresas e profissionais interessados na ROTTA, facilitando a futura alimentação da plataforma quando o sistema definitivo estiver disponível.

Também são realizadas atividades de validação dos registros, preparação da confirmação de e-mail e proteção contra inscrições automatizadas. Nesta etapa de homologação, a entrega externa de e-mails permanece desabilitada e nenhuma mensagem transacional será enviada enquanto essa função não for expressamente habilitada.

3. QUAIS INFORMAÇÕES PODERÃO SER COLETADAS?

- Nome empresarial ou nome profissional e identificação por CNPJ ou CPF.
- Nome do responsável, e-mail e telefone.
- Endereço comercial ou profissional, ou área de atendimento.
- Categoria e descrição das atividades.
- Website, perfil do Instagram e opção de receber novidades, quando informados voluntariamente.
- Informações técnicas estritamente necessárias à segurança do serviço, à limitação de abuso e à validação do Turnstile.

Logotipo, imagem de capa e fotografias não são coletados nesta versão. O upload permanece desabilitado.

4. COMO AS INFORMAÇÕES SERÃO UTILIZADAS?

As informações serão utilizadas para organização dos pré-cadastros, validação dos dados, futura comunicação sobre a inscrição e eventual integração controlada com a plataforma ROTTA.

Não está prevista a comercialização de dados pessoais nem a publicação automática dos dados enviados. O pré-cadastro não representa aprovação ou publicação na plataforma.

5. COMPARTILHAMENTO E FORNECEDORES

Poderão participar do tratamento fornecedores técnicos estritamente necessários à hospedagem, banco de dados e proteção contra acessos automatizados. A infraestrutura atual utiliza serviços Cloudflare para hospedagem, D1 e Turnstile.

A consulta opcional de endereço utiliza ViaCEP e, em caso de indisponibilidade técnica, BrasilAPI. A entrega externa de e-mails por Resend permanece desabilitada nesta versão e não recebe dados enquanto a trava de entrega estiver fechada.

6. BASE LEGAL

Art. 7º, V, da Lei nº 13.709/2018 (LGPD), para a realização de procedimentos preliminares relacionados à futura participação na plataforma ROTTA, a pedido do titular dos dados.

O registro de ciência deste aviso não será tratado automaticamente como consentimento para finalidades distintas. A opção de receber novidades é facultativa, separada e desmarcada por padrão.

7. POR QUANTO TEMPO OS DADOS SERÃO ARMAZENADOS?

Os registros temporários serão armazenados por até 180 dias após o cadastro.

Se a migração para a plataforma definitiva ocorrer antes, a cópia temporária deverá ser eliminada após a conferência da integridade dos dados migrados, ressalvadas as hipóteses legais de conservação aplicáveis.

8. SEGURANÇA

A arquitetura utiliza criptografia autenticada para informações pessoais, hashes contextuais para deduplicação, controle de acesso administrativo, proteção contra robôs, limitação de abuso, histórico de status e registros operacionais. A confirmação de e-mail somente será entregue quando a integração correspondente for expressamente habilitada.

9. DIREITOS DOS TITULARES

Nos termos da Lei Geral de Proteção de Dados, os titulares poderão exercer os direitos aplicáveis, incluindo confirmação da existência de tratamento, acesso, correção, informação sobre compartilhamento e eliminação quando cabível.

As solicitações poderão ser encaminhadas para jose.barthem@serradev.com.

10. ATUALIZAÇÕES

Este aviso poderá ser atualizado para refletir alterações no pré-cadastro. A versão vigente será identificada no formulário.',
  'Serra Dev — CNPJ 48.171.360/0001-82',
  'jose.barthem@serradev.com',
  'Organizar, validar e avaliar pré-cadastros de empresas e profissionais interessados na ROTTA, para futura integração controlada com a plataforma.',
  'Art. 7º, V, da Lei nº 13.709/2018 (procedimentos preliminares relacionados à futura participação na plataforma, a pedido do titular).',
  180,
  1,
  'published',
  CURRENT_TIMESTAMP
WHERE NOT EXISTS (SELECT 1 FROM privacy_notices WHERE is_current = 1)
  AND NOT EXISTS (SELECT 1 FROM privacy_notices WHERE version = 'privacy-2026.01');

-- Verificação obrigatória antes de qualquer proposta de abertura da coleta.
SELECT id, version, controller_name, contact_email, purpose, legal_basis,
       retention_days, status, is_current, published_at
FROM privacy_notices
ORDER BY created_at;

SELECT COUNT(*) AS current_published_count
FROM privacy_notices
WHERE is_current = 1 AND status = 'published';
