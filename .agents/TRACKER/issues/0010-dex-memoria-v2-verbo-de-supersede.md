---
id: ISSUE-LOCAL-0010
titulo: "dex-memoria V2: verbo de supersede (ou campo supersedes no remember) para corrigir memória sem duplicar"
status: integrado
prioridade: P2
tipo: melhoria
tags: ["#tracker/issue", "#tracker/memoria-v2"]
aberto_por: sessao:zcode:sess_b4bf6978
responsavel: owner (dono do dex-memoria)
vinculos: ["ISSUE-LOCAL-0009"]
criado_em: 2026-12-06
atualizado_em: 2026-12-09
---

# dex-memoria V2: verbo de supersede (ou campo supersedes no remember) para corrigir memória sem duplicar

## Problema/objetivo

Observado: o escritor V2 não tem rota para corrigir ou substituir uma memória
viva. `dex-memoria v2 --help` lista apenas `remember`, `plan`, `apply`,
`resume`, `recover`, `validate`, `validate-root`, `capability` — nenhum verbo
de superseder/atualizar/arquivar. O `remember` (schema
`dex.memory.remember.request.v2`) não tem campo `supersedes`/`replaces`; um
`remember` com `trigger` diferente cria SEGUNDA unidade viva com o mesmo
conteúdo (content_hash diferente), sem marcar a antiga.

Objetivo (melhoria): rota first-class de supersede que grave a unidade nova,
marque a antiga como SUPERSEDA (com data, motivo e ponte para a nova) e não
deixe duas unidades vivas com o mesmo conteúdo. Proposta: verbo
`v2 supersede` (troca explícita) OU campo `supersedes: <slug>` no `remember`
— a critério do dono do pacote.

## Impacto e contexto

- Corrigir gatilho/título de memória viva hoje exige edição manual cirúrgica
  de L1/L2 — fora do contrato transacional do writer: sem receipt, sem
  journal, sem rollback.
- Risco de duplicata silenciosa: duas unidades vivas com o mesmo conteúdo e
  gatilhos diferentes, ambas elegíveis pelo seletor, nenhuma marcada.
- Regras da casa que ficaram sem ferramenta no writer:
  - AGENTS global (`C:\Users\Administrator\.agents\AGENTS.md`, seção
    "Memory architecture profiles", l.896-899): "When a newer or more
    specific governed memory conflicts with an older one, follow the
    newer/specific source and mark the old memory as superseded or ambiguous
    instead of letting it drive execution."
  - Regra de memória movida da `consciencia-memorias` (SKILL.md, seção
    "Regra De Memoria Movida", l.254+): toda memória movida deixa ponte
    rastreável na origem.
- Origem: sessão do registry `sess_b4bf6978` (medição 2026-12-06 ~10:58,
    junto com o agente de memória); decisão do dono de 2026-12-06 ~10:53:
    "peça para o consciencia-memorias, ele sabe como consolidar".

## Evidências

Reverificadas em fonte em 2026-12-06 por esta janela (comandos somente
leitura, exit 0):

- `node C:/CodexProjetos/dex-memoria/bin/dex-memoria.js v2 --help` →
  subcomandos `remember`, `plan`, `apply`, `resume`, `recover`, `validate`,
  `validate-root`, `capability`. Nenhum verbo de supersede.
- `C:/CodexProjetos/dex-memoria/contracts/schemas/dex.memory.remember.request.v2.schema.json`
  → campos: `body`, `contract`, `operation_id`, `owner_skill`, `scope`,
  `slug`, `tags`, `target_layer`, `theme`, `title`, `trigger` (obrigatórios:
  `scope`, `title`, `trigger`, `body`, `tags`). Sem `supersedes`/`replaces`.
- Caso real: a unidade global
  `C:\Users\Administrator\.agents\memories\global\memorias\onda-em-massa-de-subagentes-lote-pronto-mede-se-no-e12a9f0ee012.md`
  (gravada 2026-12-06 10:02 pelo `agent-memoria-4`) saiu com o `trigger` em
  inglês, sem o gatilho `LOTE-PRONTO-MEDE-SE-NO-DISCO`.
- Não havia rota no writer para corrigir: a correção foi edição manual
  cirúrgica da linha do L1 (`C:\Users\Administrator\.agents\memories\global\LEMBRANCA.md`,
  linha 1621) com backup externo em
  `C:\Users\Administrator\.agents\memories-backups\2026-12-06-consolidacao-gatilho-lote-pronto\`
  (o backup preserva o trigger original em inglês na linha 1621; o L1 vivo
  agora carrega `LOTE-PRONTO-MEDE-SE-NO-DISCO · RELATORIO-NAO-E-FECHAMENTO`).
- Validação pós-correção reproduzida nesta janela:
  `python -X utf8 -B C:/Users/Administrator/.agents/skills/consciencia-memorias/scripts/validate-memory-batch.py --root C:/Users/Administrator/.agents/memories/global --slugs onda-em-massa-de-subagentes-lote-pronto-mede-se-no-e12a9f0ee012.md`
  → `OK memorias/onda-em-massa-... erros=[]` / `BATCH: 1/1 validos` (exit 0).
- Relacionadas (DISTINTAS): `ISSUE-LOCAL-0009` (rollback sem rastro no
  journal — outra lacuna do writer v2, sem sobreposição com a rota de
  supersede) e `ISSUE-LOCAL-0001` (guard de charset de title/trigger — porta
  que rejeita entrada inválida, não correção de memória já gravada).

## Critérios de aceite

- Teste RED→GREEN com controle positivo: supersede troca o trigger e deixa
  UMA unidade viva + ponte — a unidade nova é a única viva com aquele
  conteúdo e a antiga fica marcada SUPERSEDA com data, motivo e ponte para a
  nova (observável nos arquivos L1/L2 e no receipt da operação).
- `validate-memory-batch.py` verde nos dois: unidade nova e unidade
  superseda/ponte validam sem erros.
- Retry idempotente não duplica: reexecutar o supersede do mesmo par não
  cria terceira unidade nem segunda ponte (observável pela contagem de
  arquivos/entradas de L1 após o retry).

## Lacunas

- Não foi inspecionado o código do writer (fora do escopo deste registro); a
  ausência da rota foi medida pelo `--help` do CLI e pelo schema do request,
  não por leitura de fonte.
- O comportamento "segunda unidade viva com content_hash diferente" foi
  relatado pela sessão de origem; não foi reproduzido nesta janela.
- Canal e horário UTC exato da decisão do dono de 2026-12-06 ~10:53 não
  foram informados no despacho; nenhuma entrada de diálogo foi inventada por
  isso — a fala fica citada como contexto nas Evidências, não como entrada
  de diálogo.

## Despacho (2026-12-09 — GO-PADRAO, planejamento pelo desenhista de SPT)

- perfil: agent-desenhista-planeja-spt (catálogo ativo, modelo account:zai-individual-coding-plan/GLM-5.4)
- família: spt
- o que: desenhar o Trilho SPT v3 da rota de supersede no writer V2 (campo supersedes no remember OU verbo v2 supersede), gravando unidade nova + antiga SUPERSEDA com ponte, sem duas unidades vivas
- especificação: .agents/PLAN-TASKS/2026-12-09-issue0010-especificacao.md (estado atual/desejado medidos)
- range: bd5645d..c137f01 cobre os cortes 0.1.22/0.1.23 vizinhos (failureReceipt e ciclo_de_uso) — o desenho herda essas vacinas


## Desfecho — 2026-12-09 (corte 0.1.24)

**integrado** — decisão (b): campo `supersedes` + `supersedes_reason` no
`v2 remember` (menor superfície, pipeline único). Na mesma transação: unidade
nova viva + antiga vira stub SUPERSEDA (data, motivo, ponte) + linha do L1
vira ponte. Idempotente: mesmo `operation_id` devolve COMMITTED original;
par repetido com `operation_id` novo retorna `SUPERSEDE_PAIR_REPLAY` tipado.
Alvo inexistente/já SUPERSEDA rejeitado antes de escrever (codigos na
`FAILURE_CURES`). Falha de publicação restaura a antiga + receipt de falha
(herda 0.1.23). Teste `test/v2-supersede.test.mjs` RED 6/8 → GREEN 8/8.
Trilho desenhado pelo `agent-desenhista-planeja-spt` (ficha
`despacho-0010-supersede`), executado pela sessão. Suíte 398/397/0.

**Prova de integração:** PR #34 (squash `44c8e77` na main, CI 2/2 —
validate public pass + test suite win32 pass 56s) · tag `v0.1.24` ·
release https://github.com/dex-agent/dex-memoria/releases/tag/v0.1.24.
Correções pós-CI no mesmo PR: C-04 reescrito repo-contido (bijeção de tags
L1↔L2 local — o runner de CI não tem `validate-memory-batch.py` no
USERPROFILE; classe escaneada, único spawn externo do pacote) e schema
público com os campos novos commitado (estava pendente no working tree do
`e4770d1`). Suíte final: 398 testes / 397 pass / 0 fail / 1 skipped.
