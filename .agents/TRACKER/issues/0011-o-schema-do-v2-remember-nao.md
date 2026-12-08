---
id: ISSUE-LOCAL-0011
titulo: "O --schema do v2 remember não é achável nem cobre o ciclo de uso (mapa de entrada, recibo, erros, encoding, L1, validação)"
status: integrado
prioridade: P2
tipo: melhoria
tags: ["#tracker/issue", "#tracker/schemas", "#tracker/memoria-v2"]
aberto_por: sessao:zcode:sess_5f871f31
origem: sessao
receipt: .agents/receipts/issues/20261207-1416-o-schema-do-v2-remember-nao
criado_em: 2026-12-07
atualizado_em: 2026-12-08
---

# O --schema do v2 remember não é achável nem cobre o ciclo de uso (mapa de entrada, recibo, erros, encoding, L1, validação)

## Problema/objetivo

Melhoria — não é bug de código: o `--schema` existe e funciona (`node
bin/dex-memoria.js v2 remember --schema` → exit 0, JSON válido). O defeito é de
**achabilidade** e **cobertura**:

- Achabilidade: o `--help` do CLI não nomeia `--schema`; o redirecionador da
  skill no registry (`~/.agents/skills/dex-memoria/`) não expõe a tríade
  `--schema`/`--usage`/`--help` nem o caminho do executável (que é Node, não
  Python, e não está no PATH).
- Cobertura: o `--schema` do `v2 remember` responde só os campos do pedido;
  não responde onde está o executável, qual é a saída de sucesso, que erro sai
  e o que fazer, encoding do stdin, o que é gravado no disco (linha L1), como
  validar depois de gravar e a forma de `registro:` cobrada pelo
  `check-schemas`.

Objetivo: `v2 remember --schema` responder, sozinho e sem leitura de código,
às 8 perguntas do laudo (abaixo), e a porta de entrada (redirecionador da
skill + `--help`) expor a tríade e o comando exato do executável.

## Impacto e contexto

- Sessão do registry (`sess_5f871f31`, 2026-12-07) precisou de **6 chamadas e
  5 leituras de prosa/código** até o payload certo do `v2 remember` (tabela
  resumida nas Evidências).
- Hipótese de causa raiz (§3 do laudo): o contrato do `v2 remember` está
  dividido em três lugares e nenhum é a porta de entrada — schema do CLI
  tipifica só o pedido; SKILL.md canônico carrega o resto em prosa;
  redirecionador do registry não expõe a tríade nem o caminho do executável.
- Contorno atual: ler prosa e código-fonte — custo recorrente para toda
  sessão que grava memória. Impacto real com contorno, por isso P2.
- Repo: `C:\CodexProjetos\dex-memoria`, HEAD `ec3811f` (medição 2026-12-07).
- Origem: pedido do dono em 2026-12-07 — GO citada no cabeçalho do laudo
  ("o dex-memoria precisa de um schema que responde todas essas dúvidas que
  você teve e que precisou procurar no código; o schema deve ter todos os
  parâmetros e tipificações; o mapa, para isso não repetir"). O canal exato
  da fala não veio no despacho; por isso não há entrada de Diálogo — a fala
  fica citada aqui como contexto (precedente ISSUE-LOCAL-0010).

## Evidências

Laudo completo (receipt da abertura):
`.agents/receipts/issues/20261207-1416-o-schema-do-v2-remember-nao/laudo.md`
(no mesmo pacote: `corpo-issue.md` e `manifesto.json`). Saídas brutas do
schema, salvas pelo registry em
`~/.agents/skills/.agents/receipts/crg-doc-261207/`:
`schema-dex-memoria-raiz.json`, `schema-dex-memoria-remember.json`,
`registro-porta-receipt.json` (recibo COMMITTED real).

### (a) As 6 chamadas até o payload certo (§1 do laudo, resumida)

| # | O que a sessão fez | Resultado |
| --- | --- | --- |
| 1 | `--usage` na pasta da skill no registry | `No such file` — a skill é redirecionador, sem CLI |
| 2 | `python -B <vazio> --usage` no "bin/" do redirecionador | `can't find '__main__' module` — executável é Node; caminho veio de lista, não de contrato |
| 3 | leu `SKILL.md` do registry (30 linhas de prosa) | achou a forma em prosa; o texto diz "não carregue SPEC, usage" |
| 4 | `node bin/dex-memoria.js --help` | lista de verbos; `--help` não diz que existe `--schema` |
| 5 | leu `SKILL.md` canônico l.30-120 | payload em exemplo PowerShell; sem mapa de erros |
| 6 | `v2 remember < payload.json` (UTF-8) | COMMITTED — só na 6ª chamada |

### (b) Evidência medida no repo (§2 do laudo, HEAD `ec3811f`)

- `node bin/dex-memoria.js --schema` → **exit 0**, JSON válido
  (`contract`, `commands`).
- `node bin/dex-memoria.js v2 remember --schema` → **exit 0**, JSON válido
  (`contract`, `stdin`, `fields`, `receipt`).
- `node bin/dex-memoria.js --usage` → exit 0.
- `which dex-memoria` → **não está no PATH**.
- Schemas JSON existem no repo:
  `contracts/schemas/dex.memory.remember.request.v2.schema.json` e
  `…receipt.v2…`.
- Skill no registry (`~/.agents/skills/dex-memoria/`): `SKILL.md`,
  `CAPACITY.md`, `agents/` — **sem `--schema`/`--usage` próprios**.
- O que o `--schema` cobre bem: campos do pedido com tipo, obrigatoriedade,
  limite e `required_if` (`scope` enum, `title` ≤256, `trigger` ≤512,
  `body` ≤65536, `tags`, `target_layer` L2|L3 default L2, `theme` se
  scope=theme, `owner_skill` se L3, `slug`, `operation_id`).
- O que ele NÃO responde (0 menções nos dois arquivos de schema):
  onde está o executável e como se chega nele; saída de sucesso (`COMMITTED`,
  `route_receipts`, `validations.<scope>.ok` — a chave `receipt` existe, sem
  os valores); mapa de erros (payload inválido, tema inexistente, lock,
  `ROUTE_CONFLICT` ao regravar o mesmo slug); encoding do stdin (UTF-8 direto
  funciona; pipe do PowerShell vira CP1252/mojibake — memória de 2026-12-06);
  o que é gravado no disco (linha L1 com gatilho + tags terminando em
  `^<slug-do-arquivo-L2>`, regra `DEX-MEMORIA-L1-BLOCKID-E-TAGS-261105`);
  como validar depois de gravar (`consciencia-memorias`;
  `validate-memory-batch.py`; `v2 validate`); forma do registro de porta de
  schema (`registro: tema schema-padrao; slug …, COMMITTED em <data>
  (recibo <hash>)`) cobrada pelo `check-schemas`.

## As 8 perguntas que o schema precisa responder (§5 do laudo)

1. **Mapa de entrada**: onde está o executável, interpretador, forma de
   chamada, se está no PATH e o que fazer quando não está.
2. **Pedido completo**: todos os campos com tipo, obrigatoriedade
   condicional, limite, default e o que acontece quando omitido (já existe —
   manter e publicar).
3. **Saída de sucesso**: os campos do recibo que provam o commit, por escopo.
4. **Mapa de erros**: cada código/motivo de recusa, o sinal e a cura
   (inclusive regravação do mesmo slug e tema ausente).
5. **Restrições de ambiente**: encoding do stdin e a forma segura de enviar
   o payload.
6. **Efeito no disco**: o que é gravado em cada destino e a forma literal da
   linha L1.
7. **Como conferir depois**: o comando de validação da conexão L1↔L2/L3.
8. **Contratos vizinhos que a escrita alimenta**: a forma de `registro:` que
   o `check-schemas` aceita numa porta.

## Critérios de aceite

- `node bin/dex-memoria.js v2 remember --schema` responde, sozinho, às 8
  perguntas acima, com tipos e exemplos de sucesso e de erro.
- `--help` do CLI nomeia `--schema` e `--usage`.
- O redirecionador em `~/.agents/skills/dex-memoria/SKILL.md` expõe a tríade
  ou aponta o comando exato do executável.
- Uma sessão fria executa `v2 remember` em tema acertando na 1ª chamada,
  lendo só o `--schema` (prova a repetir e registrar).

## Lacunas

- Não se mediu os outros verbos nem o comportamento de `dual` (dois recibos).
- Não se reproduziu de novo o mojibake do pipe do PowerShell na sessão de
  origem; a afirmação vem de memória de 2026-12-06.
- Não foi investigado se o `check-schemas` lê o `registro:` de alguma forma
  derivada do recibo (hoje a sessão copia slug e hash à mão).


## Desfecho — 2026-12-08 (corte 0.1.22, PR #32 `3d382f3`, CI 2/2)

**integrado** — `ciclo_de_uso` no `--schema` (fonte única `bin/cli-doc.js`)
responde as 8 perguntas do §5 do laudo; redirecionador do registry expõe o
executável exato e a tríade. Teste `test/v2-remember-schema-ciclo.test.mjs`:
RED 7/8 → GREEN 8/8 (evidências `.agents/EVIDENCIAS/2026-12-08-issue0011/`).
Critério "sessão fria acerta na 1ª chamada lendo só o --schema" coberto pelo
teste que exercita schema→remember COMMITTED em repo temporário. Bônus: gate
de hardcode do validate-public respeita a exceção TRACKER (divida do próprio
HEAD, família ISSUE-LOCAL-0002). **Não pago aqui:** pergunta 6 do laudo sobre
mojibake de pipe PowerShell reproduzida nesta janela (fica a memória de
2026-12-06); verificação com sessão fria REAL (fora desta janela).
