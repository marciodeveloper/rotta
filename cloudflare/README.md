# Pré-cadastro ROTTA para Cloudflare

Aplicação autônoma em Vite + TypeScript, servida por Cloudflare Workers com Static Assets e D1. A configuração versionada é deliberadamente segura: `COLLECTION_ENABLED=false`, aviso de privacidade em rascunho e nenhuma credencial real.

`CEP_LOOKUP_ENABLED` controla a consulta de CEP independentemente da coleta; o staging pode usá-la de forma privada enquanto o POST permanece bloqueado. `MEDIA_UPLOAD_ENABLED=false` mantém o suporte R2 fechado até existir bucket privado e a migration de mídia ser homologada. O desenho e a retenção estão em [`../docs/cloudflare-private-media.md`](../docs/cloudflare-private-media.md).

## Administração mínima

- Interface: `/admin`.
- APIs: `GET /api/admin/pre-registrations` e `GET /api/admin/pre-registrations/:id`.
- Filtros: status, cidade, categoria e período; paginação e ordenação são limitadas no backend.
- A listagem retorna somente metadados e final do documento. Campos pessoais são descriptografados apenas no detalhe, depois da autorização.
- Staging usa `ADMIN_AUTH_MODE=staging_basic` por trás do HTTP Basic global existente e mantém URLs de preview desativadas.
- Produção deve usar `ADMIN_AUTH_MODE=access`, `ADMIN_ACCESS_TEAM_DOMAIN` e `ADMIN_ACCESS_AUD`. O Worker valida assinatura RS256, emissor, audience e expiração do JWT Access, inclusive em acessos diretos por `workers.dev` ou preview.

O template `wrangler.production.example.jsonc` mantém coleta fechada e separa Worker, D1, chaves, Turnstile e Access de produção. Ele não deve ser usado até substituir todos os marcadores, aprovar o aviso de privacidade e receber autorização explícita para provisionamento/DNS.

## Demonstração local

Requer Node.js 22 ou superior.

```bash
npm install
npm run build
npx wrangler d1 migrations apply rotta-pre-cadastro --local
npm run preview
```

Acesse `http://127.0.0.1:8787`. A interface completa pode ser percorrida, mas o botão de envio permanece bloqueado. Para desenvolvimento apenas do frontend, use `npm run dev` e acesse `http://localhost:4173`; a configuração de fallback também falha de modo seguro.

## Verificação

```bash
npm test
npm run check
npm audit
```

Com o preview em execução em `127.0.0.1:8787`, a homologação Chromium completa é executada por:

```bash
npx playwright install chromium
npm run test:e2e
```

As capturas aprovadas ficam em `../docs/evidence/`. O parecer detalhado está em [`../docs/cloudflare-homologation-report.md`](../docs/cloudflare-homologation-report.md).

## Entrega de e-mail

`EMAIL_DELIVERY_ENABLED=false` é uma trava independente e fail-closed. Com ela fechada, o cadastro ainda cria o token e a mensagem `pending` na outbox, mas nem o `waitUntil` nem o cron chamam o Resend, mesmo que uma credencial exista no ambiente. Uma homologação de envio exige mudar explicitamente essa flag para `true`, usar remetente validado e caixa controlada, e receber autorização separada.

## Retenção

O cron existente também executa, no máximo uma vez por dia, a eliminação fail-closed dos pré-cadastros que completaram 180 dias. Relacionamentos D1 são removidos por cascata, avisos históricos são preservados e conservações excepcionais precisam ser formalizadas. Configuração, operação e limitações de recuperação estão em [`../docs/cloudflare-retention-180-days.md`](../docs/cloudflare-retention-180-days.md).

## Segredos

Copie `.dev.vars.example` para `.dev.vars` somente no ambiente local. Em uma homologação Cloudflare futura, cadastre `TURNSTILE_SECRET_KEY`, `DATA_HMAC_PEPPER`, `DATA_ENCRYPTION_KEY`, `RESEND_API_KEY` e, no staging, `STAGING_AUTH_PASSWORD` como secrets do Worker. Nunca use variáveis `VITE_*` para esses valores.

Não execute comandos com `--remote`, `wrangler deploy`, alteração de DNS ou publicação durante esta etapa.

O inventário funcional, a matriz de equivalência, o schema, o plano de homologação e a estratégia de reconciliação estão em [`../docs/cloudflare-pre-registration.md`](../docs/cloudflare-pre-registration.md).
