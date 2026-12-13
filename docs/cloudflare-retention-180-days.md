# Retenção automática dos pré-cadastros — 180 dias

## Escopo e funcionamento

A migration `0007_pre_registration_retention.sql` adiciona o controle de execuções diárias e de hipóteses excepcionais de conservação. O cron existente continua disparando a cada cinco minutos. A primeira invocação de cada dia reivindica a execução; as seguintes terminam sem repetir a exclusão.

A rotina somente elimina um pré-cadastro quando todas estas condições são atendidas:

- `RETENTION_CLEANUP_ENABLED=true`;
- `PRE_REGISTRATION_RETENTION_DAYS=180`;
- existe exatamente um aviso corrente e publicado, e ele declara retenção de 180 dias;
- o upload de mídia e o binding R2 estão desabilitados;
- o registro completou 180 dias desde `created_at`;
- não existe conservação excepcional ativa para o registro.

Qualquer inconsistência de schema ou configuração faz a rotina falhar fechada, sem excluir dados. A auditoria guarda somente dia, estado, prazo, corte, quantidade de pré-cadastros excluídos e código de erro. Nenhuma identificação do titular é registrada nos logs operacionais.

## Relacionamentos e atomicidade

A exclusão e a conclusão da auditoria são executadas em um único `D1.batch()`, com rollback conjunto em caso de falha. As chaves estrangeiras removem, por `ON DELETE CASCADE`, os históricos de status, tokens de confirmação, mensagens da outbox e registros de mídia associados. Os avisos de privacidade ficam preservados: o vínculo parte do pré-cadastro e o aviso usa `ON DELETE RESTRICT`.

A contagem auditada usa `changes()` imediatamente após o `DELETE`; `D1Result.meta.changes` não é utilizado porque também contabiliza as cascatas.

O suporte a R2 permanece fechado. Objetos de um bucket não participam da transação D1; por isso, a presença de `MEDIA_UPLOAD_ENABLED=true` ou do binding `MEDIA_BUCKET` interrompe a limpeza. Antes de habilitar mídia será necessário homologar uma estratégia de marcação, exclusão no R2 e reconciliação de falhas parciais.

## Conservação excepcional

Uma conservação excepcional deve ser registrada em `pre_registration_retention_holds` antes do vencimento, usando um `reason_code` operacional sem dados pessoais. Ela permanece ativa até `expires_at`, ou até o preenchimento de `released_at`. Uma retenção sem data final exige fundamento formal, aprovação do controlador e revisão periódica. A tabela implementa o mecanismo técnico; ela não define nem presume uma hipótese jurídica.

Depois da liberação ou expiração, o pré-cadastro volta a ser elegível na próxima execução diária se já tiver completado 180 dias.

## Recuperação, backups e suas limitações

O D1 Time Travel é mantido pela Cloudflare no backend de produção. No plano Free, a janela documentada de recuperação point-in-time é de sete dias. Ela não é arquivo de retenção por 180 dias e não substitui exportações autorizadas. Uma restauração sobrescreve o banco em uso e pode reintroduzir dados já eliminados pela política; portanto, deve ser excepcional, autorizada, testada e seguida por nova execução da limpeza de retenção.

Antes de uma mudança remota de alto risco, uma exportação SQL pode ser considerada. A exportação remota bloqueia o banco durante a operação e contém dados pessoais, devendo ter criptografia, acesso restrito, prazo próprio de eliminação e destino previamente aprovados. Nenhum backup ou exportação remota foi criado nesta implementação local.

Na futura janela autorizada, deve-se confirmar o backend e a janela disponíveis com `wrangler d1 info`, aplicar as migrations sem `--remote` acidental e validar uma recuperação em banco isolado. A migration `0006_private_media_uploads.sql`, se ainda estiver pendente no ambiente, precede a `0007`; isso não habilita o R2 nem o upload por si só.

## Operação controlada

1. Aplicar e validar a migration `0007` no ambiente autorizado.
2. Confirmar que o aviso corrente publicado declara 180 dias.
3. Manter mídia/R2 desabilitados.
4. Configurar as duas variáveis de retenção com os valores acima.
5. Observar o registro diário em `pre_registration_retention_runs` e os logs apenas por código operacional.
6. Em falha, não remover manualmente registros antes de identificar a inconsistência; corrigir a causa e planejar uma nova execução controlada.

Essa rotina não depende de abertura da coleta nem de entrega de e-mails e não adiciona serviço pago.
