# ROTTA — prontidão do primeiro pré-cadastro sintético

Data da verificação local: 12 de dezembro de 2026.

Referência auditada: branch `feat/cloudflare-pre-registration`, commit homologado `ec376e4cda7243176a0af27aa88caa8b7f3ccfd0` antes das alterações locais desta missão.

## Parecer

O fluxo está preparado localmente para um ensaio sintético, mas permanece **NO-GO para execução remota** enquanto não houver autorização específica e todos os bloqueios da seção “Pré-condições remotas” não forem resolvidos. Nenhum recurso remoto foi alterado.

## Fluxo efetivamente validado

1. O cliente envia JSON de até 24 KB com `Idempotency-Key`, origem same-origin, aceite e versão do aviso.
2. O Worker exige coleta aberta, aviso `published/current`, origem confiável e rate limit.
3. A validação compartilhada rejeita formato, documento, contato, endereço, consentimento e token Turnstile ausentes ou inválidos.
4. O Turnstile é verificado exclusivamente no backend, com secret do Worker, hostname, action e desafio de no máximo cinco minutos.
5. Documento, e-mail e telefone são normalizados. HMAC legado e contextual suportam deduplicação sem descriptografia.
6. Os campos pessoais usam AES-256-GCM, IV aleatório de 96 bits e AAD por registro/campo.
7. Um único `D1.batch()` grava cadastro, histórico inicial, token de confirmação, outbox e idempotência. Falha em qualquer statement reverte o lote.
8. O cadastro nasce como `pending_email_confirmation` e a outbox como `pending`.
9. A listagem administrativa autenticada expõe somente metadados e os quatro últimos caracteres do documento.
10. O detalhe descriptografa PII somente após autorização no backend e nunca devolve ciphertext ou hashes.

## Evidência D1 local

O teste `prepares the first synthetic D1 registration without external email delivery`, em `cloudflare/tests/d1-integration.test.ts`, usa o runtime local do Wrangler e D1 real local. Ele comprovou:

- uma empresa fictícia “Café do Vale”, em Vassouras/RJ;
- CNPJ matematicamente válido usado somente como fixture sintética;
- um registro com `source=cloudflare_prelaunch_web` e aviso `test-2026.01`;
- documento, e-mail e telefone em envelopes `v2` e sem texto claro nas colunas cifradas;
- HMACs contextuais de 64 caracteres hexadecimais;
- um histórico `NULL → pending_email_confirmation`;
- um token ativo, não utilizado e armazenado somente como SHA-256;
- uma outbox `pending`, zero tentativas e token/e-mail cifrados;
- zero reserva de quota e zero chamadas HTTP externas;
- listagem administrativa com um item e sem e-mail/documento completo;
- detalhe administrativo autenticado com descriptografia correta.

Os mocks ficam limitados às integrações externas indispensáveis: o verificador Turnstile retorna sucesso controlado e nenhuma chamada Resend é permitida. Persistência, constraints, `D1.batch()`, consultas, criptografia, autorização administrativa e leitura são reais no runtime local.

## Qualidade executada

- TypeScript estrito do cliente e Worker: aprovado;
- build Vite de produção: aprovado;
- Vitest: 78 testes aprovados em 8 arquivos;
- Playwright: 28 testes aprovados em Chromium desktop e mobile;
- `npm audit --audit-level=low`: zero vulnerabilidades conhecidas;
- Wrangler staging `--dry-run`: aprovado, com D1 correto e todas as travas fechadas;
- `git diff --check`: aprovado.

## Trava explícita de e-mail

Todas as configurações versionadas mantêm `EMAIL_DELIVERY_ENABLED=false`. `deliverOutboxMessage()` e `dispatchPendingOutbox()` retornam antes de reservar quota, consultar a outbox ou chamar o Resend quando a flag está fechada. Isso permite validar persistência e administração mesmo se uma credencial estiver acidentalmente presente.

Para uma futura homologação de envio, são necessários autorização separada, `EMAIL_DELIVERY_ENABLED=true`, `RESEND_API_KEY` próprio de staging, remetente verificado e uma única mailbox controlada. A ativação deve ocorrer somente durante a janela do teste e ser revertida imediatamente depois.

## Aviso de privacidade

O seed versionado é `draft-cloudflare-2026.01`, `draft`, não current, com controlador ainda indefinido, contato `example.test`, base legal e retenção ausentes. Ele não abre a coleta.

Antes de publicar um aviso, o proprietário e a revisão jurídica precisam aprovar, no mínimo:

- identidade e dados de contato reais do controlador;
- canal para titulares e, quando aplicável, encarregado;
- finalidade específica do pré-cadastro e usos posteriores;
- base legal aplicável e separação do consentimento opcional de marketing;
- categorias de dados, necessidade de CPF/CNPJ e destinatários/operadores;
- uso de Cloudflare, Resend e eventual transferência internacional;
- prazo e critério de retenção, descarte e tratamento de cadastros não confirmados;
- direitos dos titulares e procedimento para exercê-los;
- versão, data de vigência e texto integral aprovado.

Não se deve converter o seed de rascunho em aviso publicado. Deve ser criado um registro versionado aprovado, com `published_at`, e promovido de forma controlada para o único `is_current=1`.

## Pré-condições remotas

Para um primeiro cadastro sintético remoto são necessários, cumulativamente:

1. autorização explícita para a janela de ensaio e para qualquer mudança remota;
2. backup/verificação do estado do D1 e contagens antes do teste;
3. aviso versionado aprovado, `published` e único `current`;
4. site key e secret Turnstile exclusivos do staging, hostname `workers.dev` correto e action `pre_registration`;
5. secrets de AES-256-GCM e HMAC já preservados e versões de chave conferidas;
6. `EMAIL_DELIVERY_ENABLED=false` para o primeiro ensaio sem e-mail;
7. `MEDIA_UPLOAD_ENABLED=false`, sem migration `0006` e sem R2;
8. `STAGING_AUTH_ENABLED=true` e `ADMIN_AUTH_MODE=staging_basic`;
9. abertura temporária e privada de `COLLECTION_ENABLED=true`, somente após os itens anteriores;
10. fechamento imediato de `COLLECTION_ENABLED=false` após uma única submissão sintética;
11. verificação no D1 e `/admin`, seguida da decisão documentada de preservar ou remover o registro sintético.

O fluxo positivo remoto não pode ser testado mantendo `COLLECTION_ENABLED=false`; a aplicação corretamente retorna `503` antes de qualquer escrita. A mudança temporária da flag não foi realizada nesta missão.

## Retorno ao estado anterior

1. Repor `COLLECTION_ENABLED=false` antes de qualquer outra ação.
2. Confirmar que `EMAIL_DELIVERY_ENABLED=false` e que o cron não consumiu a outbox.
3. Restaurar a versão Worker estável por rollback de versão, caso tenha ocorrido regressão.
4. Conferir contagens de cadastro, histórico, token, outbox e idempotência.
5. Se a política aprovada exigir remoção do dado sintético, executar uma operação D1 específica pelo UUID registrado, após snapshot e autorização; nunca usar exclusão ampla.
6. Verificar HTTP 503 no POST, proteção HTTP Basic e funcionamento de `/admin`.

Nenhum passo de rollback remoto foi necessário nesta missão porque não houve deploy, migration, escrita D1 remota, secret, DNS ou alteração de infraestrutura.
