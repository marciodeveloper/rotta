# ROTTA — parecer de auditoria e homologação Cloudflare

Data: 11 de dezembro de 2026  
Branch auditada: `feat/cloudflare-pre-registration`  
Escopo: adaptação `cloudflare/`, primeiro deploy CLI isolado e homologação remota; nenhum push, merge, PR, DNS, domínio personalizado ou alteração no Laravel.

## Parecer

**GO para continuidade da homologação fechada no endereço temporário. NO-GO para domínio definitivo e para abrir coleta pública.**

A versão inicial estável `6cc300ec-b38b-49fc-8450-01eda6e61d13`, correspondente ao commit `feaed20c47b27a0b10dd1cbb304ee8c6004090b7`, permanece preservada como referência de recuperação. O primeiro Workers Build publicou com sucesso a versão ativa `adac6574-b900-4377-9e8e-78d04f91f74d`, correspondente ao commit `d432c82765a17283c831cf2116f02d66ba3cbfe7`. A coleta continua fechada (`COLLECTION_ENABLED=false`), o único aviso é `draft`, o D1 não contém pré-cadastros e nenhuma mensagem real foi enviada.

## Homologação remota — 11/12/2026

### Recursos efetivamente confirmados

- Conta Cloudflare autenticada confirmada pela API no plano **Cloudflare Free Plan**; identificador pessoal omitido da evidência.
- Worker: `rotta-prelaunch-staging`; tag imutável `5f161c763e6f436a8737553510e27d13`.
- URL: `https://rotta-prelaunch-staging.jose-barthem.workers.dev`.
- Versão ativa: `adac6574-b900-4377-9e8e-78d04f91f74d`, 100% do tráfego, publicada pelo Workers Build `d48678e1-6947-4d44-b608-289c5b8d5dcb` a partir de `d432c82`.
- Referência de recuperação: `6cc300ec-b38b-49fc-8450-01eda6e61d13`, upload Wrangler vinculado a `feaed20`.
- D1 preservado: `rotta-prelaunch-staging`, UUID `ec552504-a4a9-4df8-981c-4644fb23b9bb`, região ENAM, 168 kB.
- Migrations `0001` a `0005` já aplicadas em `2026-12-11 13:00:28`; nenhuma migration foi recriada ou reaplicada.
- Cron confirmado pela API: `*/5 * * * *`.
- Runtime confirmado: `STAGING_AUTH_ENABLED=true`, `COLLECTION_ENABLED=false`, Static Assets no binding `ASSETS`, D1 no binding `DB`, sem domínio personalizado.
- Secrets remotos confirmados somente pelos nomes: `STAGING_AUTH_PASSWORD`, `DATA_ENCRYPTION_KEY` e `DATA_HMAC_PEPPER`, todos `secret_text`.

O arquivo temporário de secrets foi criado fora do repositório com ACL privada, usado por `wrangler deploy --secrets-file` e removido após a validação. A senha administrativa permanece no Windows Credential Manager do proprietário sob `ROTTA/Cloudflare/rotta-prelaunch-staging/STAGING_AUTH_PASSWORD`. Valores não foram impressos nem gravados em Git.

### Resultados HTTP e persistência

| Verificação | Resultado remoto |
|---|---|
| `/` sem autenticação | `401`, challenge Basic de homologação |
| `/` com senha inválida | `401` |
| `/` com credencial válida | `200`, título e identidade ROTTA |
| `/api/config` autenticada | `200`, `registrationOpen=false`, `blockedReason=collection_disabled`, aviso `draft` |
| POST cadastro autenticado | `503`, coleta indisponível |
| POST cadastro sem autenticação | `401` |
| POST reenvio autenticado | `503` |
| POST confirmação com origem válida | `503` |
| Confirmação sem `Origin` | `403`, origem não permitida |
| Proxy CEP | `503` |
| API desconhecida | `404` |

Após os testes, o D1 manteve `registrations=0`, `outbox=0`, `tokens=0`, `idempotency=0`, `draft_notices=1` e `published_current=0`. Os headers remotos incluem CSP, `frame-ancestors 'none'`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy` e `Permissions-Policy`; nenhuma origem CORS pública foi observada.

### Métricas observadas

- GraphQL Analytics desde o deploy: 27 invocações `fetch`, 0 erros de runtime e 11 subrequests.
- CPU: p50 `976 us` (0,976 ms) e p99 `2409 us` (2,409 ms), respectivamente 9,76% e 24,09% do limite Free de 10 ms por request.
- Wall time: p50 `4456 us` (4,456 ms) e p99 `396904 us` (396,904 ms); request duration com valores equivalentes.
- HTTP medido do cliente: TTFB entre 106 e 502 ms na amostra controlada.
- D1 em 24 h: 19 read queries, 41 write queries, 338 rows read e 113 rows written. As escritas incluem provisionamento/migrations anteriores; os testes de bloqueio não criaram registros pessoais.
- Cron: configuração remota confirmada, mas nenhuma invocação `cron` estava ainda agregada nas métricas; consumo não foi estimado.

Após a ativação do CI/CD, a amostra da nova versão registrou quatro invocações `fetch`, zero erros, um subrequest, CPU p50 de `1,541 ms`, CPU p99 de `3,656 ms` e wall time p99 de `181,547 ms`. O D1 permaneceu com 168 kB, 500 linhas lidas e 113 escritas nas últimas 24 horas; nenhuma escrita pessoal foi produzida pelos testes.

## Problemas comprovados e corrigidos

| Severidade | Problema | Correção/evidência |
|---|---|---|
| Alta | Corpo JSON sem `Content-Length` podia contornar 24 KB | leitura incremental do stream, cancelamento e `413`; teste chunked sem header |
| Alta | Idempotency-Key não era vinculada ao conteúdo | migration `0005`, SHA-256 do corpo e `409` para reutilização divergente |
| Alta | AES-GCM autenticava o ciphertext, mas não seu registro/campo | formato `v2` com AAD contextual; troca de contexto falha nos testes; leitor `v1` preservado |
| Alta | Qualquer erro de `D1.batch()` respondia como sucesso | somente corridas de idempotência/deduplicação recebem resposta neutra; falha real retorna `503`; rollback integral comprovado |
| Alta | Confirmação ainda atualizava D1 com coleta desabilitada | rota de confirmação agora exige coleta aberta e aviso publicado |
| Média | Cron selecionava 20 mensagens e podia pressionar limites Free | lote reduzido a 5; no máximo 16 chamadas D1 e 5 subrequests no caminho normal |
| Alta | Cron ainda consultava e poderia entregar outbox com coleta fechada caso Resend fosse configurado | `scheduled()` não agenda outbox quando `COLLECTION_ENABLED=false`; `dispatchPendingOutbox()` possui segunda guarda defensiva; as três limpezas operacionais seguras continuam ativas; regressão automatizada |
| Média | Proxy CEP permanecia público durante coleta fechada e sem throttle | mesma trava de coleta, origem confiável, rate limit HMAC e timeout de 5 s |
| Média | Siteverify, ViaCEP e Resend podiam aguardar indefinidamente | timeouts fail-closed de 5/5/8 s |
| Média | Origem local configurada como `localhost`, mas demonstração usa `127.0.0.1` | origem e hostname alinhados em `wrangler.jsonc` |
| Média | Frontend não possuía trava explícita contra submits concorrentes | flag `submitting`, botão bloqueado e chave idempotente preservada por payload |
| Média | Falha Turnstile não reinicializava o widget | `turnstile.reset()` sem limpar os demais campos |
| Média | Foco inicial ignorava o skip link e títulos não recebiam foco de etapa corretamente | foco inicial preservado; títulos focáveis nas transições; resumo focado após erro |
| Média | Contraste WCAG insuficiente e região de privacidade rolável inacessível por teclado | tons funcionais acessíveis, região focável e axe-core aprovado |
| Baixa | CSP bloqueava a folha Google Fonts e gerava erros no navegador | `fonts.googleapis.com` incluído em `connect-src`; nenhum erro de console na suíte final |

## Segurança e persistência

- AES-256-GCM: chave estritamente de 32 bytes, IV aleatório de 96 bits por valor, tag nativo e AAD por registro/campo. Testes verificam IVs distintos e rejeição por contexto incorreto.
- HMAC: legado preservado para reconciliação e v2 contextual `rotta-prelaunch\0tipo\0valor` para separação de domínios. IP de rate limit não é armazenado em claro.
- Deduplicação: consulta compatível com hashes legado/v2, índices únicos e tratamento explícito da corrida concorrente.
- Atomicidade: cadastro, histórico, token, outbox e idempotência ficam no mesmo `D1.batch()`. A documentação oficial confirma transação única e rollback total; um trigger de teste forçou falha e todas as contagens permaneceram zero.
- Tokens: 32 bytes aleatórios, somente SHA-256 persistido para lookup, TTL limitado entre 10 e 1.440 minutos, único token ativo, uso atômico e rejeição de expiração/reuso.
- CSRF/abuso: JSON sem CORS público, `Origin` obrigatório, `Sec-Fetch-Site`, CSP, rate limit por HMAC, honeypot, Turnstile exclusivamente backend e respostas neutras de enumeração.
- Logs: não há `console.*` no Worker nem serialização de request/payload. Códigos de falha da outbox são genéricos.
- Consentimento: aceite explícito, versão exata do único aviso `published/current`, constraints D1 e histórico de versão no registro.

Referências verificadas em 11/12/2026: [`D1.batch()` e rollback](https://developers.cloudflare.com/d1/worker-api/d1-database/), [validação backend Turnstile](https://developers.cloudflare.com/turnstile/get-started/server-side-validation/) e [credenciais de teste Turnstile](https://developers.cloudflare.com/turnstile/troubleshooting/testing/).

## E-mails e outbox

Todos os testes usaram `fetch` mockado e endereços `example.test`; nenhum terceiro recebeu mensagem.

Cobertura aprovada: geração de token, confirmação válida, token expirado, reuso, reenvio com rotação para exatamente um token ativo, falha Resend 503, backoff/retry, claim concorrente, recuperação de claim abandonado pela lógica, máximo de cinco tentativas e quota diária atômica. `RESEND_DAILY_LIMIT=90` mantém margem sob os 100 envios/dia do Free ([Resend pricing](https://resend.com/pricing/)).

## Limites Cloudflare Free

| Limite atual | Uso/configuração ROTTA | Situação |
|---|---|---|
| 100.000 requests Worker/dia; 10 ms CPU; 128 MB; 50 subrequests | `run_worker_first=true` protege assets e APIs; 27 invocações, CPU p99 2,409 ms e 11 subrequests totais na amostra | ampla margem na amostra; monitorar continuamente |
| 20.000 assets/versão; 25 MiB/arquivo | deploy contém 8 assets; maior arquivo ~332 KB | ampla margem |
| 5 cron triggers/conta | 1 trigger a cada 5 minutos confirmado | compatível; consumo ainda sem agregado observável |
| D1: 10 bancos, 500 MB/banco, 5 GB/conta, 50 queries/invocação | 1 banco exclusivo, 168 kB; cadastro abaixo de 12 chamadas; cron normal até 16 | ampla margem |
| D1 Free: 5 milhões rows read/dia e 100 mil rows written/dia | 338 rows read e 113 rows written nas últimas 24 h | uso observado inferior a 0,01% de ambas as cotas |

Fontes: [Workers limits](https://developers.cloudflare.com/workers/platform/limits/), [Static Assets billing/limits](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/), [D1 limits](https://developers.cloudflare.com/d1/platform/limits/) e [D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/). Static Assets são gratuitos/ilimitados em requests; APIs passam a responder `429` ao exceder a cota Free.

## Testes e evidências

- Vitest: **35/35 aprovados**, em 5 arquivos, incluindo a suspensão defensiva da outbox com coleta fechada e a continuidade das limpezas seguras do cron.
- Playwright Chromium: **8/8 aprovados**, desktop 1440×1000 e Pixel 7.
- TypeScript estrito: cliente e Worker aprovados.
- Vite production build: aprovado.
- Wrangler `deploy --dry-run`: aprovado; 8 assets, bundle Worker gzip ~10 KB.
- Primeiro deploy Wrangler: aprovado; versão ativa `6cc300ec-b38b-49fc-8450-01eda6e61d13`.
- Migrations D1 remotas: `0001` a `0005`, nenhuma pendente.
- `npm audit`: **0 vulnerabilidades conhecidas**.
- `git diff --check`: aprovado.
- Estado D1 remoto final: `registrations=0`, `outbox=0`, `tokens=0`, `idempotency=0`, `published_current=0`, `drafts=1`.
- POST remoto sintético: `503`; nenhuma gravação.
- Bundle frontend: nenhum nome/valor dos secrets backend.

Capturas locais: [desktop](evidence/homologacao-desktop.png) e [mobile](evidence/homologacao-mobile.png). Capturas remotas: [desktop](evidence/staging-remote-desktop.png) e [mobile](evidence/staging-remote-mobile.png); Chromium retornou `200`, título `Faça parte — ROTTA` e zero erros de console em ambos.

## Estado da homologação remota fechada

O arquivo efetivo `cloudflare/wrangler.staging.jsonc` provisionou somente:

1. Worker exclusivo `rotta-prelaunch-staging`, apenas em endereço temporário `workers.dev`, sem rota/DNS de produção;
2. D1 exclusivo `rotta-prelaunch-staging`, nunca compartilhado com produção ou PostgreSQL;
3. `COLLECTION_ENABLED=false` e aviso somente `draft` durante o primeiro deploy;
4. chaves AES/HMAC exclusivas e senha administrativa exclusiva de staging;
5. Turnstile e Resend ainda sem credenciais externas, evitando execução indevida;
6. `run_worker_first=true` e autenticação HTTP Basic via secret para proteger assets e APIs;
7. smoke tests e métricas de CPU/D1 antes de qualquer proposta de abertura.

O D1 já existente foi somente inspecionado; não foi recriado, apagado ou limpo.

## Integração GitHub Builds

**Ativa e homologada exclusivamente para staging.** A autenticação oficial da CLI `cf` foi concluída com OAuth e o repositório `marciodeveloper/rotta` foi conectado ao Worker existente. A configuração relida pela API é:

- production branch: `feat/cloudflare-pre-registration`;
- root directory: `cloudflare`;
- build: `npm ci && npm run build`;
- deploy: `npx wrangler deploy --config wrangler.staging.jsonc`;
- preview builds: desabilitados;
- auto build: habilitado somente para a production branch acima;
- build token UUID: `7164547a-2749-42ac-abcc-c1b385c3b98e`;
- repo connection UUID: `c155ed94-0873-444c-ac16-e1eae7ce4bce`.

O token pessoal subjacente expira em 11/12/2027 e foi reduzido a `Account Settings Read`, `Workers Scripts Write`, `User Details Read` e `Memberships Read`; nenhuma permissão DNS, KV, R2, D1 ou Routes foi concedida. O valor foi transferido ao cofre do Workers Builds por arquivo temporário com ACL privada e eliminado em seguida. Somente os UUIDs não secretos foram registrados.

O push de `d432c82` disparou exatamente um build (`d48678e1-6947-4d44-b608-289c5b8d5dcb`), concluído com `success`. A branch `main` do GitHub não foi alterada nem selecionada, e não existem preview builds.

A API de limites informa `has_reached_build_minutes_limit=false`, com renovação em `2026-12-31T23:59:59.999Z`. O plano não expôs quantidade granular de minutos restantes, portanto esse valor não foi estimado.

## Pendências para publicação

- aprovar e versionar juridicamente controlador, contato, base legal, retenção e texto do aviso;
- validar Turnstile com widget real de homologação e Resend com mailbox controlada;
- executar teste assistivo/dispositivo físico e revisão humana final das capturas;
- aprovar formalmente retenção, eliminação, atendimento LGPD e procedimento de reconciliação;
- somente então avaliar mudança de `COLLECTION_ENABLED`, ainda sem DNS de produção.

## Rollback e proteção de dados

1. Antes de cada mudança, registrar versão Worker, bookmark D1, contagens e manifesto de reconciliação.
2. Em incidente, primeiro fechar `COLLECTION_ENABLED=false`; isso bloqueia cadastro, CEP, reenvio e confirmação.
3. Reverter o Worker para versão estável; versões incluem código/config/assets, mas não revertem D1 ([Workers rollback](https://developers.cloudflare.com/workers/versions-and-deployments/rollbacks/)).
4. Se houve corrupção de dados, restaurar D1 por Time Travel ao bookmark/timestamp validado; Free retém sete dias e o recurso é automático ([D1 Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/)).
5. Não executar rollback de schema destrutivo. Migrations permanecem aditivas; código novo mantém leitura de ciphertext `v1`.
6. Preservar PostgreSQL e backups existentes como origem histórica. D1 é lote separado; reconciliação usa `source_id`, hashes e relatório de divergências, sem sobrescrita silenciosa.

Comando de recuperação validado sintaticamente, a executar somente em incidente: `npx wrangler rollback 6cc300ec-b38b-49fc-8450-01eda6e61d13 --config wrangler.staging.jsonc --message "Rollback para referência estável feaed20"`. Antes dele, pausar temporariamente o auto build ou evitar novos pushes para impedir redeploy imediato.
