# ROTTA — relatório local de formulário, CEP e mídia

Data: 11 de dezembro de 2026.

## Resultado

As alterações foram implementadas e testadas somente no ambiente local. Não houve push, deploy, merge, alteração de DNS, operação no D1 remoto, criação de bucket R2 ou ativação de cobrança. A coleta continua fechada.

## Funcionalidades

- telefone fixo e celular com máscara dinâmica, limite de 11 dígitos e armazenamento normalizado pelo backend;
- CEP com máscara, busca automática ao completar oito dígitos, botão com estado de carregamento, preenchimento seletivo e fallback manual;
- `CEP_LOOKUP_ENABLED`, independente de `COLLECTION_ENABLED`; staging preparado com CEP ligado e POST de cadastro ainda fechado;
- endereço mostra somente o modo selecionado;
- revisão visual em três seções, com botões de edição e privacidade/consentimento separados;
- suporte local a logomarca, capa e seis imagens de galeria em R2 privado, fechado por `MEDIA_UPLOAD_ENABLED=false`;
- upload separado do JSON de 24 KB, sessão HttpOnly, conteúdo identificado por bytes, validação estrutural/dimensional, rejeição de metadados sensíveis, nomes aleatórios e compensação D1/R2;
- imagens administrativas servidas apenas por endpoints autenticados e sem URLs públicas permanentes;
- migration local `0006_private_media_uploads.sql`, ainda não aplicada remotamente.

## Evidências

- TypeScript estrito e build Vite: aprovados;
- Vitest: 55 de 55 testes aprovados em sete arquivos;
- Playwright Chromium desktop/mobile: 16 de 16 testes aprovados;
- axe: nenhuma violação crítica ou séria nos fluxos verificados;
- npm audit: zero vulnerabilidades conhecidas;
- Wrangler staging dry-run: aprovado;
- coleta no dry-run: `false`;
- CEP no dry-run de staging: `true`;
- mídia no dry-run: `false` e sem binding R2;
- capturas: `docs/evidence/homologacao-desktop.png` e `docs/evidence/homologacao-mobile.png`.

## Parecer

GO para publicar no staging as melhorias de máscara, revisão e CEP privado, desde que a autorização de push/deploy seja dada e a coleta permaneça fechada.

NO-GO para habilitar mídia no staging. Antes disso são necessários bucket R2 Standard privado e exclusivo, aplicação controlada da migration 0006, binding `MEDIA_BUCKET`, validação de lifecycle/órfãos e medição remota de CPU com arquivos sintéticos próximos de 5 MB. O Workers Free possui limite documentado de 10 ms de CPU por requisição; a flag deve permanecer fechada até comprovar margem.

## Preparação do release de staging

Consulta remota somente de leitura confirmou a versão ativa `befd9b15-81d6-480c-9b20-153656198b42` em 100% do tráfego, no deployment `8de5d3fb-8ac3-4676-a66f-0ea31983f9ed`. As referências anteriores `adac6574-b900-4377-9e8e-78d04f91f74d` e `6cc300ec-b38b-49fc-8450-01eda6e61d13` permanecem disponíveis para recuperação.

O release continua preparado para o Worker `rotta-prelaunch-staging`, branch `feat/cloudflare-pre-registration`, root `cloudflare`, deploy por `wrangler.staging.jsonc` e D1 `rotta-prelaunch-staging` (`ec552504-a4a9-4df8-981c-4644fb23b9bb`). O push não foi executado.
