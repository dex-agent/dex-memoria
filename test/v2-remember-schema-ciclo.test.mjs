import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import test from "node:test";

// ISSUE-LOCAL-0011: o --schema do v2 remember precisa responder, sozinho, as
// 8 perguntas do ciclo de uso do laudo — sem leitura de prosa ou de codigo.
// Trilho: .agents/PLAN-TASKS/2026-12-08-issue0011-schema-cobertura.md

const cliPath = join(process.cwd(), "bin", "dex-memoria.js");

function schemaDoRemember() {
  const r = spawnSync(process.execPath, [cliPath, "v2", "remember", "--schema"], {
    cwd: process.cwd(),
    encoding: "utf8",
    timeout: 60000
  });
  assert.equal(r.status, 0, `--schema saiu com exit ${r.status}: ${r.stderr}`);
  return JSON.parse(r.stdout);
}

function ciclo(schema) {
  return schema.ciclo_de_uso;
}

test("A pergunta 1: o schema diz onde esta o executavel e como chamar", () => {
  const s = schemaDoRemember();
  const c = ciclo(s);
  assert.ok(c.executavel, "ciclo_de_uso.executavel ausente");
  assert.match(c.executavel.caminho_relativo_ao_repo, /bin[\\/]dex-memoria\.js$/);
  assert.equal(c.executavel.interpretador, "node >= 18");
  assert.match(c.executavel.chamada, /node .*bin[\\/]dex-memoria\.js v2 remember/);
  assert.ok(c.executavel.no_path === false, "a verdade: o executavel NAO esta no PATH");
});

test("A pergunta 3: o schema mostra a saida de sucesso (COMMITTED e rotas)", () => {
  const s = schemaDoRemember();
  const c = ciclo(s);
  assert.ok(c.saida_de_sucesso, "ciclo_de_uso.saida_de_sucesso ausente");
  assert.equal(c.saida_de_sucesso.status, "COMMITTED");
  assert.ok(c.saida_de_sucesso.route_receipts, "route_receipts ausente da saida de sucesso");
  for (const chave of ["project", "global", "theme"]) {
    assert.ok(c.saida_de_sucesso.route_receipts[chave], `route_receipts.${chave} ausente`);
  }
  assert.ok(c.saida_de_sucesso.validations, "validations ausente da saida de sucesso");
});

test("A pergunta 4: o schema traz o mapa de erros com sinal e cura", () => {
  const s = schemaDoRemember();
  const c = ciclo(s);
  const erros = c.mapa_de_erros;
  assert.ok(erros, "ciclo_de_uso.mapa_de_erros ausente");
  // cada entrada: sinal (exit/code) + cura
  for (const caso of ["payload_invalido", "tema_inexistente", "regravacao_mesmo_slug"]) {
    assert.ok(erros[caso], `mapa_de_erros.${caso} ausente`);
    assert.ok(erros[caso].exit !== undefined, `${caso} sem exit`);
    assert.ok(erros[caso].cura, `${caso} sem cura`);
  }
  assert.match(erros.regravacao_mesmo_slug.cura, /slug|operation_id/i);
});

test("A pergunta 5: o schema declara o encoding do stdin e a forma segura", () => {
  const s = schemaDoRemember();
  const c = ciclo(s);
  assert.equal(c.ambiente.encoding_stdin, "UTF-8");
  assert.match(c.ambiente.forma_segura, /UTF-8|arquivo/i);
});

test("A pergunta 6: o schema diz o que e gravado no disco (linha L1 com block-id)", () => {
  const s = schemaDoRemember();
  const c = ciclo(s);
  const disco = c.efeito_no_disco;
  assert.ok(disco, "ciclo_de_uso.efeito_no_disco ausente");
  for (const destino of ["project", "global", "theme"]) {
    assert.ok(disco[destino], `efeito_no_disco.${destino} ausente`);
  }
  assert.match(disco.forma_da_linha_L1, /\^\$\{slug\}|block-id/);
});

test("A pergunta 7: o schema aponta como validar depois de gravar", () => {
  const s = schemaDoRemember();
  const c = ciclo(s);
  assert.match(c.validacao_pos_gravacao.comando, /v2 validate|validate-memory-batch/);
  assert.ok(c.validacao_pos_gravacao.skill, "skill de validacao ausente");
});

test("A pergunta 8: o schema aponta o contrato vizinho (forma do registro de porta)", () => {
  const s = schemaDoRemember();
  const c = ciclo(s);
  assert.match(c.contratos_vizinhos.check_schemas_registro, /tema schema-padrao/);
});

test("A pergunta 2 (mantida e publicada): o schema mantem os campos do pedido", () => {
  const s = schemaDoRemember();
  for (const campo of ["scope", "title", "trigger", "body", "tags"]) {
    assert.ok(s.fields[campo], `fields.${campo} sumiu`);
  }
});
