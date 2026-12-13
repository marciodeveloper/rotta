# Pré-cadastro ROTTA — arquitetura Cloudflare

Data da análise: 10 de dezembro de 2026. Fonte funcional: aplicação Laravel na referência `origin/chore/prelaunch-release-readiness`. Fonte visual: `main` e os mesmos arquivos de marca/fotografia, verificados por SHA-256.

## Decisão arquitetural

Foi escolhido **Cloudflare Workers com Static Assets**, em vez de Pages Functions. O frontend Vite, a API, os bindings D1 e o evento agendado da outbox ficam no mesmo artefato e na mesma configuração. Rotas dinâmicas são tratadas pelo Worker e assets com hash são servidos pela camada de Static Assets. Essa composição reduz divergência entre ambientes e permite aplicar D1 e cron sem uma segunda aplicação.

O diretório `cloudflare/` é independente do protótipo estático existente. Nenhum código Laravel, backup PostgreSQL ou asset original foi removido.

## Matriz de equivalência

| Laravel/PostgreSQL | Cloudflare | Situação nesta branch |
|---|---|---|
| Blade + Alpine + Vite | HTML semântico + Vite + TypeScript sem framework | Implementado com as quatro etapas e o mesmo design system |
| `StorePreRegistrationRequest` | validação compartilhada no cliente e repetida no Worker | Implementado; backend é a autoridade |
| `ValidBrazilianDocument` | `cpfIsValid` e `cnpjIsValid` | Implementado, inclusive CNPJ alfanumérico |
| `PreRegistrationController@store` | `POST /api/pre-registrations` | Implementado e bloqueado por padrão |
| CSRF Laravel | JSON, `Origin` obrigatório, `Sec-Fetch-Site`, CSP e ausência de CORS público | Implementado |
| honeypot `company_website` | resposta neutra sem persistência | Implementado |
| throttles Laravel | buckets D1 por HMAC de IP, sem armazenar IP puro | Implementado para cadastro e reenvio |
| Turnstile no backend | Siteverify no Worker | Implementado com hostname, action, idade máxima e idempotency key |
| casts `encrypted` | AES-256-GCM, IV aleatório e AAD por registro/campo | Implementado em formato `v2`, com leitura legada `v1` |
| `SensitiveHash` legado e v2 | HMAC-SHA-256 legado e HMAC contextual `rotta-prelaunch\0contexto\0valor` | Implementado |
| deduplicação por documento/e-mail | índices únicos + consulta aos hashes legado/v2 | Implementado, resposta neutra |
| transação Eloquent | `D1.batch()` para cadastro, histórico, token, outbox e idempotência | Implementado |
| token aleatório, hash SHA-256 e TTL | token de 32 bytes, hash SHA-256, TTL configurável | Implementado |
| confirmação GET + POST | SPA em `/confirmar-email/:token` + `POST /api/confirm-email/:token` | Implementado; GET não consome token |
| transação de confirmação | `UPDATE` condicional + trigger D1 | Implementado, resistente a reuso concorrente |
| reenvio neutro e rotação | `POST /api/pre-registrations/resend` + único token ativo | Backend implementado; UI de reenvio fica para homologação |
| queue + outbox Laravel | outbox D1, envio imediato com `waitUntil` e retry por cron | Implementado e inativo sem secret Resend |
| mail Laravel | REST API Resend com idempotency key por mensagem | Preparado; nenhum e-mail real enviado |
| ViaCEP no servidor | proxy `GET /api/cep` | Implementado com validação e fallback manual |
| Google Places opcional | campos compatíveis preservados na API/schema | Sem widget nesta entrega; preenchimento manual/CEP |
| uploads privados da VPS | nenhum armazenamento de mídia | Desabilitado na UI e rejeitado pela API |
| aviso publicado/current | constraints e índice parcial D1 | Implementado; seed é apenas `draft`, nunca `current` |
| export CSV administrativo | contrato v1.1 preservado + view de reconciliação | Manifesto não sensível implementado; export PII não é público |
| PostgreSQL como origem histórica | D1 como lote separado, `source` e `source_id` próprios | Implementado; D1 não substitui nem migra a base antiga |

## Campos e regras preservados

| Etapa | Campo | Regra |
|---|---|---|
| Identificação | `applicant_type` | obrigatório: `company` ou `professional` |
| Identificação | `document` | CNPJ para empresa, CPF para profissional; normalização alfanumérica; dígitos verificadores |
| Identificação | `business_name` | obrigatório, 2–160 caracteres |
| Identificação | `category` | obrigatório; Artesanato, Bem-estar, Comércio, Cultura, Educação, Gastronomia, Hospedagem, Serviços profissionais, Turismo ou Outros |
| Identificação | `short_description` | obrigatório, 20–500 caracteres |
| Contato | `responsible_name` | obrigatório, 2–160 caracteres |
| Contato | `email` | obrigatório, formato válido, até 254 caracteres, normalizado em minúsculas |
| Contato | `phone` | obrigatório, telefone brasileiro com DDD; persistido só com dígitos |
| Contato | `website` | opcional, URL HTTP/HTTPS, até 500 caracteres |
| Contato | `instagram` | opcional, `@` opcional, letras/números/ponto/underscore, até 30 caracteres úteis |
| Endereço | `address_mode` | obrigatório: `public_address` ou `service_area` |
| Endereço público | `postal_code` | obrigatório, oito dígitos |
| Endereço público | `street` | obrigatório, até 180 caracteres |
| Endereço público | `street_number` | obrigatório, até 30 caracteres |
| Endereço público | `complement` | opcional, até 100 caracteres |
| Endereço público | `neighborhood` | obrigatório, até 120 caracteres |
| Ambos | `city` | obrigatório, até 120 caracteres |
| Ambos | `state` | obrigatório, duas letras; persistido em maiúsculas |
| Área de atendimento | `service_area` | obrigatório nesse modo, até 300 caracteres |
| Georreferência | `google_place_id` | opcional, até 255 caracteres; criptografado |
| Georreferência | `latitude`, `longitude` | opcionais; limites geográficos válidos |
| Consentimento | `privacy_accepted` | aceite explícito obrigatório |
| Consentimento | `privacy_notice_version` | deve ser exatamente a versão publicada/current no momento do POST |
| Consentimento | `marketing_opt_in` | opcional e desmarcado por padrão |
| Segurança | `cf-turnstile-response` | obrigatório, máximo 2.048 caracteres, verificado somente no backend |
| Antibot | `company_website` | honeypot; preenchimento resulta em resposta neutra e zero gravações |
| Mídia | `logo`, `cover`, `gallery`, textos alternativos e direitos | conhecidos por compatibilidade, mas rejeitados nesta entrega |

## Travas de coleta e homologação

A coleta só abre quando todas estas condições forem verdadeiras:

1. `COLLECTION_ENABLED` for exatamente `true`;
2. existir um único aviso `published` e `is_current = 1`, com controlador, contato, finalidade, base legal, retenção e data de publicação;
3. site key e secret Turnstile estiverem configurados;
4. os secrets de HMAC e AES-GCM estiverem disponíveis no Worker;
5. hostname, action e origem corresponderem ao ambiente homologado.

O repositório deixa a primeira trava em `false` e sem aviso publicado. Mesmo um POST manual recebe `503` antes do parse do corpo, da validação Turnstile ou de qualquer escrita. A página continua navegável para demonstração.

Antes de abrir a coleta, exigem aprovação externa: texto integral do aviso de privacidade, identidade do controlador, contato, base legal, retenção, domínio/hostname final, remetente Resend verificado e evidência de homologação. Alterar somente `COLLECTION_ENABLED` não basta.

## Criptografia, HMAC e secrets

- Campos de documento, responsável, contato, endereço detalhado, área de atendimento e Place ID usam AES-256-GCM. Cada valor recebe IV aleatório de 96 bits e AAD `rotta-pre-registration\0registro\0campo`; o tag autenticado impede alteração e troca de ciphertext entre campos ou registros. O leitor mantém compatibilidade com o formato legado `v1`, enquanto novas escritas usam `v2`.
- Documento, e-mail e telefone recebem hashes legado e contextual para deduplicação e reconciliação sem descriptografar em massa.
- `DATA_HMAC_KEY_VERSION` e `DATA_ENCRYPTION_KEY_VERSION` acompanham cada registro para permitir rotação futura.
- Para reconciliar com PostgreSQL pelos hashes existentes, `DATA_HMAC_PEPPER` deve ser provisionado como secret backend com o mesmo valor do `PRELAUNCH_DATA_PEPPER` original. Ele nunca entra no bundle Vite.
- A chave AES Cloudflare deve ser nova e independente da chave Laravel. O uso é registrado como `cloudflare-v1`.
- `TURNSTILE_SECRET_KEY`, `DATA_HMAC_PEPPER`, `DATA_ENCRYPTION_KEY` e `RESEND_API_KEY` pertencem exclusivamente ao secret store do Worker. Apenas a site key Turnstile é pública.
- O Worker não chama `console.log` com requests, payloads, CPF/CNPJ, e-mail, telefone, IP ou ciphertext. Erros de e-mail persistem somente códigos genéricos.

## D1, exportação e reconciliação

As migrations ficam em `cloudflare/migrations/`. O schema preserva UUIDs, estados, histórico, consentimento versionado, token único ativo, outbox e constraints de privacidade. `source = cloudflare_prelaunch_web` separa inequivocamente o lote Cloudflare.

A view `v_pre_registration_reconciliation` expõe somente identificadores, hashes, metadados operacionais e versões de chave. Ela não expõe CPF/CNPJ, responsável, e-mail, telefone ou endereço em claro. Para gerar um manifesto local:

```bash
npx wrangler d1 execute rotta-pre-cadastro --local --json \
  --file queries/reconciliation-export.sql > reconciliation.json
node scripts/reconciliation-to-csv.mjs reconciliation.json > reconciliation.csv
```

O conversor neutraliza fórmulas CSV iniciadas por `=`, `+`, `-` ou `@`. Para um ambiente futuro, a mesma consulta pode ser executada por um operador autorizado contra um snapshot/export D1; não existe endpoint público de exportação.

Reconciliação recomendada:

1. manter PostgreSQL e backups atuais imutáveis;
2. exportar o manifesto D1 e o equivalente PostgreSQL com contrato/versão de HMAC;
3. casar primeiro `document_hash_v2`, depois `email_hash_v2` e registrar divergências;
4. nunca sobrescrever silenciosamente: criar tabela de correspondência entre `source_id` D1 e UUID PostgreSQL;
5. importar PII apenas em job controlado, auditado e capaz de descriptografar com a versão de chave correta;
6. validar contagens, hashes, status, consentimento e timestamps antes de qualquer promoção;
7. preservar ambos os conjuntos e seus backups após a reconciliação.

O contrato operacional legado v1.1 foi copiado para `cloudflare/contracts/pre-registration-export-v1.schema.json`. Um export PII completo permanece deliberadamente fora da superfície pública e deve ser implementado junto do controle administrativo e da auditoria na fase de homologação.

## Resend Free

A outbox grava e-mail e token apenas em forma cifrada. `EMAIL_DELIVERY_ENABLED` é uma trava explícita e fail-closed: quando diferente de `true`, nem a tentativa imediata nem o cron consultam ou entregam a outbox, mesmo que uma credencial Resend esteja presente. Quando a entrega for autorizada, o Worker tenta envio após o commit usando `waitUntil`; um cron a cada cinco minutos recupera pendências, inclusive claims abandonados há mais de dez minutos. Cada chamada usa `Idempotency-Key: confirmation/<outbox-id>`, no máximo cinco tentativas e backoff. `RESEND_DAILY_LIMIT=90` cria margem abaixo do limite diário do Free; o valor é limitado por código a no máximo 100. O plano deve permanecer Free, com overages/pagamento desabilitados. Não há credencial real nesta branch.

## Testes e evidências locais

- 78 testes Vitest, incluindo D1 real no runtime local Wrangler: fluxo completo, rollback de `batch`, concorrência, deduplicação, idempotência vinculada ao payload, criptografia contextual, confirmação, expiração, reenvio, outbox, trava explícita de entrega, quota Resend, falhas Turnstile e autenticação integral do staging.
- 28 testes Playwright em Chromium desktop e emulação Pixel 7: quatro etapas, responsividade, CPF/CNPJ inválidos, CEP completo/parcial/indisponível, preservação do formulário, administração, teclado, foco, contraste e axe-core sem violações críticas/sérias.
- TypeScript estrito separado entre DOM e runtime Worker.
- build Vite de produção.
- `npm audit`: zero vulnerabilidades conhecidas após atualização de Vite/Vitest.
- migrations aplicadas somente ao D1 local; seed confirmado como `draft`, `is_current = 0`.
- `GET /api/config`: `registrationOpen=false` e `blockedReason=collection_disabled`.
- POST local com conteúdo semelhante a PII: `503` e zero coleta.

Comandos:

```bash
cd cloudflare
npm test
npm run check
npm audit
npx wrangler d1 migrations apply rotta-pre-cadastro --local
npm run preview
```

## Pendências para publicação futura

- revisão jurídica e publicação do aviso;
- criação manual do D1, widgets Turnstile separados por ambiente e domínio Resend verificado;
- cadastro de secrets e IDs reais sem commit;
- teste em dispositivos físicos e com tecnologia assistiva permanece recomendado, embora Chromium desktop/mobile, teclado e axe-core estejam aprovados;
- teste remoto com widget Turnstile próprio e destinatário Resend controlado;
- definição do painel administrativo/export PII auditado;
- plano formal de retenção/eliminação e resposta a titulares;
- revisão dos limites Free no momento da publicação;
- somente depois dessas evidências, mudança controlada de `COLLECTION_ENABLED`.

Não foram executados deploy, merge, push, alteração de DNS, criação de recurso remoto, importação PostgreSQL, remoção de backup ou ativação de serviço pago.
