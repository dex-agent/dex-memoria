---
id: ISSUE-LOCAL-0012
titulo: "Follow-ups do adversarial 0.1.23 (classe 2/3/5/6): mock fiel dos testes C-01/C-02 + write do failureReceipt fora do try crítico + flag failure_receipt + schema público do receipt FAILED + buckets do rollback_sem_rastro"
status: integrado
prioridade: P2
tipo: debt
tags: ["#tracker/issue", "#tracker/adversarial", "#tracker/memoria-v2"]
aberto_por: "sessao:zcode:sess_209fd1b4 (fechamento do corte 0.1.23, adversarial dwfrun-95a8d402, 2026-12-08)"
criado_em: 2026-12-08
atualizado_em: 2026-12-09
responsavel: owner (dono do dex-memoria)
vinculos:
  - "ISSUE-LOCAL-0009 (fechada no 0.1.23; o P1 da classe 1 foi curado no hotfix 96d9ccc)"
  - ".agents/AUDITORIAS/adversarial-issue0009-0123/CONSOLIDADO.md (10 classes; 1 P1/4 P2/5 P3)"
---

# Follow-ups do adversarial 0.1.23 (classes P2/P3 restantes)

## Problema

O adversarial (10 revisores, 21 achados → 10 classes) curou o P1 no hotfix
`96d9ccc` (recover preserva receipt FAILED + failure_code no journal,
confirmado por probe). As classes abaixo ficaram como dívida declarada,
por régua do dono (pare-de-achar-infinitos: corte fechado com verdict;
hazenar pós-verdict sem ordem é sereia).

## Itens (por classe do CONSOLIDADO)

1. **Classe 2 (P2, 6 revisores)** — mocks de `rm` dos testes C-01/C-02
   descartam `{force:true}`; a injeção declarada é código morto e o verde
   vem de ENOENT acidental. Cura: mock fiel (repassa options, padrão
   `test/memory-v2-route-executor.test.mjs:120-127`) + tripwire em alvo
   real; ATENÇÃO: alinhar o mock quebra a asserção atual (o cenário vira
   TRANSACTION_ROLLED_BACK) — reescrever o cenário junto.
2. **Classe 3 (P2, 2 revisores)** — write do failureReceipt dentro do try
   crítico do rollback não-terminal: falha só no write rebaixa rollback
   concluído para ROLLBACK_REQUIRED (probe semântica). Cura: write fora do
   try + flag `failure_receipt: "written"|"skipped"` no failed() +
   teste forçando falha no writeJsonAtomic.
3. **Classe 4 (P2, 1 revisor)** — vetor GLOBAL do issue sem cobertura: a
   varredura do teste ganhou as bases global/temas no hotfix, mas o teste
   não falha a rota global (só project). Cura: cenário de falha na L1
   global.
4. **Classe 5 (P2, 5 revisores)** — receipt FAILED sem schema público
   (`dex.memory.route.receipt.v2` rotula duas formas; enum do
   operation.receipt.v2 é [COMMITTED,PENDING]; docs/usage sem menção ao
   artefato). Cura: schema da variante FAILED + menção em docs/usage
   (passar pelo check-schemas — SCHEMA-SO-COM-CHECK-SCHEMAS).
5. **Classe 6 (P3, 2 revisores)** — `rollback_sem_rastro` no --schema
   ensina "retry com operation_id novo" para ROLLBACK_REQUIRED, cujo
   bucket canônico é RECOVER. Cura: separar os dois códigos no mapa.

## Evidência

CONSOLIDADO.md + relatórios por revisor no diretório do adversarial;
probe de confirmação da classe 1 nesta sessão (varredura pós-recover: 0
antes, 1 depois do hotfix).

## Nota

O CHANGELOG "A varredura do journal distingue" (P3-10) é imprecisão
textual: a varredura lê receipt.json, não journal.json — corrigir junto.

## Desfecho — 2026-12-09 (corte 0.1.25)

**integrado** — Trilho `.agents/PLAN-TASKS/2026-12-09-issue0012-followups-0123.md`
(desenhado pelo `agent-desenhista-planeja-spt`, preflight achados=0; lapidado
pela sessão com 2 respostas da fonte: norma check-schemas l.42 — `.json` é
exceção runtime R2, porta `.schm.md` não exigida; `normalizeExecutionResult`
runtime-core:129-146 RECORTA campos — cura do espelho `failure_receipt` entrou
no escopo). RED 6 vermelhos reais → GREEN 39/39 (rollback+executor); suíte
completa 398/397/0/1 skip.

- Classe 2: mocks fiéis (options repassados; gatilho case-insensitive NTFS;
  L1 global = `LEMBRANCA.md`, fonte `route-executor.js:470`), cenários
  S1..S4/S1-w/S3-w antes do RED, ROLLBACK_REQUIRED assertado na resposta da
  própria rota.
- Classe 3: write fora do try crítico; `failure_receipt written|skipped` em
  `failed()` + espelho no normalize; `catch {}` eliminado.
- Classe 4: vetor global coberto (receipt só na base global; bases reais).
- Classe 5: `dex.memory.route.failure.receipt.v2.schema.json` + docs/usage +
  check-schemas exit 0 + registro COMMITTED no tema `schema-padrao`
  (`schema-route-failure-receipt-v2-...-e407d431083c`).
- Classe 6: `--schema` separa buckets (RETRY_NEW × RECOVER) + âncora de root.
- Higiene P3 7/8/10 pagas; P3-9 (INDEX token "aberto") pago na linha 0011
  irmã durante o fechamento.

**Prova de integração:** PR #35 squash `18f75c1` na main, CI 2/2 NA 1ª RUN
(test suite win32 pass 38s + validate public pass — blobs pelo COMMITADO de
primeira) · tag `v0.1.25` · release
https://github.com/dex-agent/dex-memoria/releases/tag/v0.1.25 · suíte
398/397/0/1 skip.
Colateral: ISSUE-LOCAL-0013 aberta (finding preexistente do check-schemas).
