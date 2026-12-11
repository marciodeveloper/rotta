# ROTTA — relatório do MVP local

Data da validação: 11 de dezembro de 2026.

## Estado

O MVP foi implementado e homologado somente no ambiente local. Nenhum push, merge, deploy, provisionamento ou ajuste de DNS foi realizado. O Worker, o D1 e a versão estável publicados não foram modificados.

A coleta continua fechada (`COLLECTION_ENABLED=false`). O modelo de produção também nasce fechado e não deve ser publicado antes da aprovação do aviso de privacidade e das autorizações específicas.

## Entregas locais

- Página administrativa mínima em `/admin`.
- APIs privadas de lista e detalhe em `/api/admin/pre-registrations`.
- Filtros por status, cidade, categoria e período, com paginação e ordenação por lista permitida.
- Lista sem campos criptografados, hashes, tokens ou dados de contato; dados pessoais são descriptografados apenas no detalhe autorizado.
- Validação criptográfica de JWT RS256 do Cloudflare Access, incluindo assinatura, `kid`, emissor, audiência e validade.
- Compatibilidade controlada com a autenticação Basic já existente no staging.
- Proteção da página e das APIs administrativas no backend quando o modo administrativo está configurado.
- Falha fechada de `/admin` em hosts remotos sem autenticação configurada e URLs de preview desativadas no staging.
- Configuração de produção independente, apenas como modelo, com Worker e D1 exclusivos, domínio customizado, `workers_dev=false`, previews desativados e coleta fechada.
- Modelo SQL não executável para publicação futura do aviso de privacidade. Os dados reais do controlador e a retenção aprovada ainda precisam ser preenchidos.

## Evidências automatizadas

- TypeScript estrito e build Vite: aprovados.
- Vitest: 42 de 42 testes aprovados.
- Playwright Chromium desktop e mobile: 12 de 12 testes aprovados.
- Auditoria de dependências npm: nenhuma vulnerabilidade conhecida.
- `wrangler deploy --dry-run` do staging: aprovado, sem publicação.
- `wrangler deploy --dry-run` do modelo de produção: aprovado, sem publicação.
- `git diff --check`: aprovado.
- Varredura local de segredos: apenas valores explicitamente fictícios de testes; nenhum segredo real adicionado.

Os testes cobrem o fluxo sintético de cadastro, persistência D1 local, e-mail Resend simulado, confirmação, mudança para `under_review`, exibição no admin, criptografia autenticada por contexto, deduplicação concorrente, idempotência, rollback, Turnstile, outbox, limite diário e autorização administrativa. Os testes visuais cobrem desktop/mobile, filtros, detalhe protegido e acessibilidade sem violações críticas ou sérias detectadas pelo axe.

## Condições para a fase remota

Antes de qualquer publicação será necessário:

1. Aprovar o aviso de privacidade com controlador, contato, finalidade, base legal e retenção reais.
2. Criar o Worker e o D1 exclusivos de produção, sem reaproveitar o staging.
3. Configurar secrets exclusivos de produção para criptografia, HMAC, Turnstile e Resend.
4. Criar a aplicação Cloudflare Access para `/admin*` e `/api/admin/*`, registrar domínio da equipe e audiência, e limitar as identidades autorizadas.
5. Validar o remetente Resend e a chave/site do Turnstile compatível com `rotta.serradev.com` usando caixa controlada.
6. Obter autorização específica para provisionar, publicar, associar o domínio e, em uma etapa separada, abrir a coleta.

## Staging preparado para publicação controlada

- Worker: `rotta-prelaunch-staging`.
- D1: `rotta-prelaunch-staging`, UUID `ec552504-a4a9-4df8-981c-4644fb23b9bb`.
- Static Assets: `run_worker_first=true`.
- Coleta: `COLLECTION_ENABLED=false`.
- Proteção global: `STAGING_AUTH_ENABLED=true`, com senha mantida somente como secret remoto.
- Administração: `ADMIN_AUTH_MODE=staging_basic`, atrás da mesma proteção global do staging.
- `workers.dev`: mantido porque é o endereço temporário de homologação.
- URLs de preview: desativadas.
- Branch do Workers Builds: `feat/cloudflare-pre-registration`.
- Diretório raiz: `cloudflare`.
- Build: `npm ci && npm run build`.
- Deploy: `npx wrangler deploy --config wrangler.staging.jsonc`.

Os valores dos secrets remotos não foram lidos, substituídos nem gravados nesta etapa local. Antes do push, a verificação remota deve limitar-se à presença dos nomes necessários e à versão ativa, sem alterar valores.

Após autorização específica, o push deve ser seguido pela observação de um único Workers Build. A homologação deve comprovar 401 sem credenciais, acesso autenticado a `/admin`, rejeição das APIs administrativas sem autenticação, 503 para cadastro com coleta fechada e ausência de novos pré-cadastros no D1.

## Rollback futuro

Para o staging, preservar como referências a versão anterior ativa `adac6574-b900-4377-9e8e-78d04f91f74d` e a versão estável inicial `6cc300ec-b38b-49fc-8450-01eda6e61d13`. Em caso de regressão, restaurar a versão anterior, manter `COLLECTION_ENABLED=false` e preservar o D1. Não há migration nova neste checkpoint.

O primeiro deploy de produção deve registrar o identificador da versão e manter `COLLECTION_ENABLED=false`. Em caso de falha, restaurar a versão anterior do Worker, manter a coleta fechada, remover somente a rota de domínio criada para o novo Worker se necessário e preservar o D1 para investigação. Migrações devem ser aditivas; o banco não deve ser apagado nem reutilizado pelo staging.
