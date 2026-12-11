# ROTTA — mídia privada no Cloudflare R2

## Estado

O suporte foi implementado localmente, mas permanece fechado por `MEDIA_UPLOAD_ENABLED=false`. Nenhum bucket foi criado e nenhuma configuração remota foi alterada. A interface só apresenta os controles quando a coleta, o aviso de privacidade, o Turnstile, a flag e o binding R2 estiverem simultaneamente disponíveis.

O JSON de pré-cadastro continua limitado a 24 KB e não transporta arquivos nem identificadores de mídia. A associação utiliza uma sessão temporária em cookie `HttpOnly`, `SameSite=Strict` e `Secure` em HTTPS.

## Fluxo

1. `POST /api/media/session` cria uma sessão de uma hora e grava apenas o hash do token no D1.
2. `PUT /api/media/uploads?kind=logo|cover|gallery&position=N` recebe um único corpo binário de até 5 MB.
3. O Worker ignora extensão e MIME declarados, identifica JPEG, PNG ou WebP pelos bytes, valida estrutura e dimensões e rejeita EXIF, XMP, comentários e chunks textuais.
4. O objeto recebe uma chave aleatória no prefixo `pending/`, sem nome original, e fica em bucket privado.
5. O cadastro permanece JSON e idempotente. No mesmo `D1.batch()` que cria o pré-cadastro, as mídias pendentes da sessão são marcadas como anexadas.
6. A administração lista metadados e entrega o corpo da imagem somente depois da autorização backend. Não existem URLs públicas permanentes.

R2 e D1 não são tratados como uma transação distribuída. Se o `PUT` no R2 funcionar e a gravação D1 falhar, o Worker tenta apagar imediatamente o objeto. Sessões não anexadas expiram em uma hora e o cron remove até dez órfãos por execução. Não se deve criar uma lifecycle rule apenas pelo prefixo `pending/`, pois a associação é registrada no D1 sem copiar o objeto e o mesmo prefixo também pode conter mídia válida já anexada.

## Limites

- uma logomarca;
- uma capa;
- até seis imagens de galeria;
- 5 MB por arquivo;
- no máximo 40 MB temporários por sessão completa;
- dimensões máximas de 12.000 × 12.000, limitadas também a 40 milhões de pixels;
- três sessões e doze tentativas de upload por IP/hora;
- nomes originais, EXIF, XMP e metadados textuais não são armazenados.

Arquivos anexados seguem a retenção aprovada do pré-cadastro e devem ser apagados quando o cadastro for eliminado. Objetos pendentes expiram; mídias administrativas não devem receber cache compartilhado.

## Recursos necessários para homologação

Após autorização específica:

1. criar um bucket R2 privado e exclusivo de staging;
2. aplicar a migration `0006_private_media_uploads.sql` no D1 de staging;
3. adicionar o binding, sem domínio público:

   ```jsonc
   "r2_buckets": [
     { "binding": "MEDIA_BUCKET", "bucket_name": "rotta-prelaunch-media-staging" }
   ]
   ```

4. manter `MEDIA_UPLOAD_ENABLED=false` durante o primeiro deploy;
5. validar bucket, migration, autorização administrativa e limpeza de órfãos baseada no estado D1;
6. habilitar a flag somente em homologação privada, com coleta e aviso devidamente controlados.

Não se deve configurar `public_bucket`, domínio customizado ou URL pública para o bucket.

## Consumo estimado por cadastro no pior caso

- armazenamento: até 40 MB;
- operações de escrita: até oito `PUT`, mais eventuais `DELETE` de substituições;
- D1: uma sessão, até oito registros de mídia e duas atualizações de associação dentro do batch do cadastro;
- leitura administrativa: uma operação R2 por imagem efetivamente aberta;
- cron: no máximo dez exclusões R2 por execução, além das respectivas atualizações D1.

Esses valores são estimativas do desenho, não métricas remotas. Antes de habilitar a flag devem ser comparados às cotas Free vigentes e medidos com arquivos sintéticos.

Em 11 de dezembro de 2026, a [documentação oficial de limites do Workers](https://developers.cloudflare.com/workers/platform/limits/) informa para Workers Free 10 ms de CPU por requisição, 128 MB de memória, 100.000 requisições por dia e 50 subrequests externos. A leitura e validação de uma imagem de 5 MB precisa ser medida no runtime remoto antes da ativação; o limite funcional de 5 MB não é, por si só, garantia de que o pior caso ficará abaixo de 10 ms de CPU. A flag deve permanecer fechada se esse ensaio exceder a cota.

Segundo a [documentação oficial de preços do R2](https://developers.cloudflare.com/r2/pricing/), o R2 Standard oferece atualmente uma franquia mensal de 10 GB-mês, um milhão de operações Classe A e dez milhões Classe B, com egress gratuito. O pior caso de 40 MB por cadastro permitiria aproximadamente 250 cadastros integralmente retidos dentro de 10 GB, sem considerar versões substituídas ou outros usos da conta. Não se deve habilitar cobrança automática para ultrapassar essa margem.
