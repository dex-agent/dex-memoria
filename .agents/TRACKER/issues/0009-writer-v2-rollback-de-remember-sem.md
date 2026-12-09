---
id: ISSUE-LOCAL-0009
titulo: "Writer v2: rollback de remember sem rastro no journal de transações"
status: integrado
prioridade: P2
tipo: bug
tags: ["#tracker/issue", "#tracker/receipt", "#tracker/memoria-v2"]
aberto_por: sessao:zcode:despacho-20261127-C-sdb
criado_em: 2026-11-28
atualizado_em: 2026-12-08
---

# Writer v2: rollback de remember sem rastro no journal de transações

## Problema

Observado: uma escrita válida de memória falha no writer v2 com
`status=FAILED project PENDING TRANSACTION_ROLLED_BACK route write failed and
was rolled back; retry with a new operation_id` (exit 5), mas a varredura do
journal de transações não encontra NENHUM receipt com status
FAIL/ROLLBACK/PENDING — todas as entradas recentes estão `COMMITTED`. O
rollback acontece "in place": a transação é abortada sem que a FALHA seja
registrada como tal.

Esperado: toda falha de escrita que chega ao cliente com
`TRANSACTION_ROLLED_BACK` deixa um recibo de transação falha/pendente/
revertida no journal (com status e causa), para que a falha seja auditável e
distinguível de "nunca houve operação". A fronteira aqui é a FORMA da falha: o
determinístico cobra a forma do pedido; neste caso falta a forma do recibo de
rollback.

## Impacto e contexto

- Memória perfeitamente válida (sem hashtag no corpo, frontmatter normal, 3
  parágrafos) não entra no acervo — não é um caso de payload inválido.
- O espelhador termina com exit 0 e ressalva: falha silenciosa de escrita em
  lote. O operador vê sucesso no aggregate e não vê a perda no journal; não há
  como Reconciliar a escrita perdida pelo histórico de transações.
- Determinístico: 2 tentativas (espalhar-auto-memory, 2 rodadas) com o mesmo
  erro, mesmo slug — não é um acidente de corrida isolado.
- Ambiente: writer v2 (`v2 remember`, rota de escrita), journal local em
  `C:\Users\Administrator\.agents\skills\.agents\.dex-memoria\transactions`,
  janela 2 de 2026-11-27.

## Evidências

- `C:\Users\Administrator\.agents\skills\.agents\receipts\espelho-auto-memory-261127-janela2.json`
  → `errors[0]`: `{"slug": "sdb-stochastic-deterministic-boundary-o-termo-de-fora-e-o-mapa-na-casa", "exit": 5, "detalhe": "status=FAILED project PENDING TRANSACTION_ROLLED_BACK route write failed and was rolled back; retry with a new operation_id"}`.
- Determinístico confirmado: 2 rodadas do espalhar-auto-memory, mesmo slug e
  mesmo erro.
- Varredura de `C:\Users\Administrator\.agents\skills\.agents\.dex-memoria\transactions`
  (460 pastas, 456 `receipt.json`): 0 receipts com status FAIL/ROLLBACK/
  PENDING; 456/456 `COMMITTED`, incluindo as mais recentes. = rollback in-place
  sem receipt de falha.
- Relacionadas (DISTINTAS, no mesmo repo):
  `ROLLBACK-DEX-MEMORIA-COME-LINHA-VIZINHA` (rollback come linha vizinha) e
  GH #3 / ISSUE-LOCAL-0001 (receipt sem causa). Ambas PRESUMEM um receipt de
  falha presente (com causa errada ou linha errada); aqui o receipt de falha
  sequer existe.

## Critérios de aceite proposta

- Dado um `v2 remember` que termina em `TRANSACTION_ROLLED_BACK`, a varredura
  do journal deve encontrar exatamente 1 receipt com status de falha/
  rollback para aquele `operation_id`, com a causa da falha — observável por
  comando de varredura sobre `.dex-memoria/transactions`.
- O receipt de falha deve ser localizável pelo mesmo `operation_id` devolvido
  ao cliente na mensagem de erro (não apenas pelo slug/pasta).
- A varredura do espelhador em lote deve distinguir, no resumo final, escritas
  rollbackadas de escritas puladas por dedupe — exit 0 com ressalva explícita
  de falha de escrita, nunca silêncio.
- Reprodução determinística (2 rodadas, mesmo slug) deve produzir 2 receipts
  de falha distintos, um por `operation_id` (o retry pede operation_id novo).

## Lacunas

- Não foi reproduzido o payload original da memória `sdb-stochastic-...` fora
  do espelhador (somente o receipt do lote foi lido); a causa última do
  rollback (validação de capability, conflito de journal, outro) não foi
  determinada — esta issue cobre a AUSÊNCIA DO RASTRO, não a causa.
- Não foram inspecionadas as 4 pastas sem `receipt.json` entre as 460 (456
  receipts encontrados); pode haver slips de escrita de receipt além do caso
  relatado.
- Não foi verificado se o coordenador v2 suprime a gravação do receipt de
  falha por design ou por defeito; sem inspeção de código (fora do escopo
  desta issue de registro).
- Canal da fala de origem do despacho não foi informado no pedido; nenhuma
  entrada de diálogo foi inventada por isso.


## Desfecho — 2026-12-08 (corte 0.1.23)

**integrado** — causa decifrada na fonte: o rollback gravava journal
ROLLED_BACK + failure_code, mas receipt.json só nascia para COMMITTED. Cura:
`failureReceipt` (mesma identidade da rota, status FAILED, failure_code +
causa) gravado DEPOIS da limpeza de publicação — que apagava o
`paths.receipt` da tentativa (achado do GREEN, lente chato) — e no caminho
`ROLLBACK_REQUIRED` também. Teste
`test/v2-rollback-failure-receipt.test.mjs`: varredura acha exatamente 1
receipt FAILED por operation_id nos dois cenários + controle positivo (RED
2/3 → GREEN 3/3). Teste irmão `memory-v2-route-executor` atualizado para a
semântica nova (orfanato = "nunca COMMITTED", não "nunca receipt"). Suíte
390/389/0. **Não pago aqui:** resumo do espelhador distinguindo
rollback×dedupe (registry, outro repo — item próprio se o dono quiser).
