---
id: ISSUE-LOCAL-0013
titulo: "workflow/manutencao-iterativa-com-evidencia: .schm.md sem bloco de versão no topo (finding do check-schemas no corte 0.1.25)"
status: aberto
prioridade: P3
tipo: debt
tags: ["#tracker/issue", "#tracker/schemas"]
aberto_por: sessao:zcode:sess_209fd1b4
responsavel: owner (dono do dex-memoria)
vinculos:
  - "corte 0.1.25 (ISSUE-LOCAL-0012) — achado colateral do gate C-21"
  - "norma check-schemas v3.3 regra 3 (bloco de versão logo abaixo do título)"
criado_em: 2026-12-09
atualizado_em: 2026-12-09
---

# workflow/manutencao-iterativa-com-evidencia: .schm.md sem bloco de versão no topo

## Problema

O gate `check-schemas.py` rodou no corte 0.1.25 (C-21 do Trilho) e apontou
1 finding preexistente, alheio ao corte:

```
[sem-bloco-no-topo] workflow\manutencao-iterativa-com-evidencia\SCHEMA\dex.workflow.manutencao-iterativa-com-evidencia.v1.schm.md:
versão do frontmatter e bloco de versão ausente, com data inválida ou divergente; alinhe Versão X, versao e data válida logo abaixo do título (regra 3)
```

## Evidência

Comando (2026-12-09): `python -X utf8 -B
C:/Users/Administrator/.agents/skills/check-schemas/scripts/check-schemas.py
C:/CodexProjetos/dex-memoria` → exit 0, `schemas .schm.md conferidos: 1 |
findings: 1` (o exit 0 do gate continua com findings listados; a cura segue o
--guia do próprio gate).

## Critério de aceite

- `check-schemas.py` no repo retorna `findings: 0` para o arquivo
  `workflow/manutencao-iterativa-com-evidencia/SCHEMA/*.schm.md`.
- Bloco de versão conforme a regra 3 da norma v3.3 ("Versão X (data válida,
  origem): ..."), supersede registrada no tema `schema-padrao` quando houver
  mudança de versão.

## Nota

Registrado durante o corte 0.1.25 por ser achado colateral com evidência
reabrível; não entra no escopo do corte (régua pare-de-achar-infinitos —
frente fechada tem verdict).
