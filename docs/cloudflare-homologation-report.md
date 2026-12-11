# ROTTA — parecer de auditoria e homologação Cloudflare

Data: 11 de dezembro de 2026  
Branch auditada: `feat/cloudflare-pre-registration`  
Escopo: somente `cloudflare/` e documentação da adaptação; nenhum deploy, commit, push, merge, PR, DNS ou recurso remoto.

## Parecer

**APTO COM RESSALVAS para criar uma homologação remota fechada. Não apto para abrir coleta pública.**

A implementação local corrigida atende ao contrato funcional e às travas de segurança auditáveis sem infraestrutura remota. A coleta versionada continua fechada (`COLLECTION_ENABLED=false`), o único aviso local é `draft`, não existem pré-cadastros no D1 local e nenhuma mensagem real foi enviada. A abertura pública continua condicionada à aprovação jurídica, à configuração isolada dos recursos de homologação e a evidências do runtime Cloudflare/integrações reais.

## Tentativa de homologação remota — 11/12/2026

**Resultado efetivo: NO-GO operacional por ausência de autenticação Cloudflare.**

Após o checkpoint local `7d45fe3`, `npx wrangler whoami` respondeu `You are not authenticated`. A tentativa read-only `npx wrangler d1 list --json` foi recusada porque o ambiente não possui sessão OAuth nem `CLOUDFLARE_API_TOKEN`. Por isso não foi possível comprovar plano, inventariar Workers/D1, verificar conflito de nomes, criar recursos, configurar secrets, aplicar migrations remotas, publicar ou medir o runtime. Nenhum recurso remoto foi criado ou modificado e nenhuma conta temporária foi usada.

A preparação local foi reforçada após o bloqueio: o template agora usa Worker e D1 `rotta-prelaunch-staging`, força todas as requisições — inclusive assets — a passar pelo Worker e ativa HTTP Basic de staging. A senha fica exclusivamente no secret `STAGING_AUTH_PASSWORD`; ausência do secret falha com `503`. Essa barreira é independente de DNS e pode ser substituída por Cloudflare Access depois que a conta e o plano Zero Trust forem auditados.

## Problemas comprovados e corrigidos

| Severidade | Problema | Correção/evidência |
|---|---|---|
| Alta | Corpo JSON sem `Content-Length` podia contornar 24 KB | leitura incremental do stream, cancelamento e `413`; teste chunked sem header |
| Alta | Idempotency-Key não era vinculada ao conteúdo | migration `0005`, SHA-256 do corpo e `409` para reutilização divergente |
| Alta | AES-GCM autenticava o ciphertext, mas não seu registro/campo | formato `v2` com AAD contextual; troca de contexto falha nos testes; leitor `v1` preservado |
| Alta | Qualquer erro de `D1.batch()` respondia como sucesso | somente corridas de idempotência/deduplicação recebem resposta neutra; falha real retorna `503`; rollback integral comprovado |
| Alta | Confirmação ainda atualizava D1 com coleta desabilitada | rota de confirmação agora exige coleta aberta e aviso publicado |
| Média | Cron selecionava 20 mensagens e podia pressionar limites Free | lote reduzido a 5; no máximo 16 chamadas D1 e 5 subrequests no caminho normal |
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
| 100.000 requests Worker/dia; 10 ms CPU; 128 MB; 50 subrequests | assets não invocam Worker; somente `/api/*` e confirmação usam `run_worker_first` | compatível por desenho; CPU precisa ser medida remotamente |
| 20.000 assets/versão; 25 MiB/arquivo | dry-run leu 8 assets; maior arquivo ~332 KB | ampla margem |
| 5 cron triggers/conta | 1 trigger a cada 5 minutos | compatível, sujeito a disponibilidade na conta |
| D1: 10 bancos, 500 MB/banco, 5 GB/conta, 50 queries/invocação | proposta usa 1 banco exclusivo; cadastro abaixo de 12 chamadas; cron normal até 16 | compatível, sujeito a inventário da conta |
| D1 Free: 5 milhões rows read/dia e 100 mil rows written/dia | índices evitam scans principais; quota deve ser monitorada | compatível para pré-lançamento, sem garantia de volume ainda |

Fontes: [Workers limits](https://developers.cloudflare.com/workers/platform/limits/), [Static Assets billing/limits](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/), [D1 limits](https://developers.cloudflare.com/d1/platform/limits/) e [D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/). Static Assets são gratuitos/ilimitados em requests; APIs passam a responder `429` ao exceder a cota Free.

## Testes e evidências

- Vitest: **33/33 aprovados**, em 5 arquivos.
- Playwright Chromium: **8/8 aprovados**, desktop 1440×1000 e Pixel 7.
- TypeScript estrito: cliente e Worker aprovados.
- Vite production build: aprovado.
- Wrangler `deploy --dry-run`: aprovado; 8 assets, bundle Worker gzip ~10 KB; nenhum upload.
- Migrations D1 locais: `0001` a `0005`, nenhuma pendente.
- `npm audit`: **0 vulnerabilidades conhecidas**.
- `git diff --check`: aprovado.
- Estado D1 local final: `registrations=0`, `published_current=0`, `drafts=1`.
- POST direto com corpo semelhante a PII: `503`; nenhuma gravação.
- Bundle frontend: nenhum nome/valor dos secrets backend.

Capturas: [desktop](evidence/homologacao-desktop.png) e [mobile](evidence/homologacao-mobile.png).

## Proposta de homologação remota fechada

O arquivo `cloudflare/wrangler.staging.example.jsonc` descreve, sem provisionar:

1. Worker exclusivo `rotta-prelaunch-staging`, apenas em endereço temporário `workers.dev`, sem rota/DNS de produção;
2. D1 exclusivo `rotta-prelaunch-staging`, nunca compartilhado com produção ou PostgreSQL;
3. `COLLECTION_ENABLED=false` e aviso somente `draft` durante o primeiro deploy;
4. widget Turnstile próprio do hostname de homologação;
5. secrets próprios: `TURNSTILE_SECRET_KEY`, pepper HMAC autorizado, chave AES nova e `RESEND_API_KEY` de teste;
6. remetente Resend verificado e caixa destinatária controlada;
7. `run_worker_first=true` e autenticação HTTP Basic via secret para proteger assets e APIs;
8. smoke tests e métricas de CPU/D1 antes de qualquer proposta de abertura.

Nenhum desses recursos foi criado nesta auditoria.

## Pendências para publicação

- aprovar e versionar juridicamente controlador, contato, base legal, retenção e texto do aviso;
- inventariar quotas/cron/D1 já usados na conta Free;
- provisionar o ambiente isolado e secrets por operador autorizado;
- medir CPU, erros 1102, linhas D1 e latência no runtime remoto;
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
