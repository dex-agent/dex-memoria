import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import * as fsPromises from "node:fs/promises";
import { mkdir, mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import test from "node:test";

// ISSUE-LOCAL-0010: supersedes no remember V2 — grava a unidade nova viva e
// marca a antiga SUPERSEDA (data, motivo, ponte) na mesma transação; uma
// unidade viva por conteúdo; retry idempotente. Trilho:
// .agents/PLAN-TASKS/2026-12-09-issue0010-supersede.md

const require = createRequire(import.meta.url);
const { rememberMemory } = require("../bin/memory-v2-remember.js");
const { executeMemoryRoute } = require("../bin/memory-v2-route-executor.js");
const TEST_PROVENANCE = {
  entrypoint_realpath: join(process.cwd(), "bin", "dex-memoria.js"),
  entrypoint_sha256: "a".repeat(64)
};

const ANTIGA = {
  scope: "global",
  title: "Unidade antiga com trigger em ingles",
  trigger: "old trigger in english to be fixed",
  body: "Conteúdo da unidade antiga.",
  tags: ["#issue0010/antiga"],
  slug: "unidade-antiga-ingles"
};
const NOVA = {
  scope: "global",
  title: "Unidade nova com trigger corrigido",
  trigger: "LOTE-PRONTO-MEDE-SE-NO-DISCO",
  body: "Conteúdo corrigido da unidade.",
  tags: ["#issue0010/nova"],
  slug: "unidade-nova-corrigida"
};

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), "dex-memory-0010-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const workspace = join(root, "consumer");
  const memoryHome = join(root, "memory-home");
  await mkdir(workspace, { recursive: true });
  const base = await rememberMemory(ANTIGA, {
    cwd: workspace,
    memory_home: memoryHome,
    execute_route: (route, candidate) => executeMemoryRoute(route, candidate, { producer_provenance: TEST_PROVENANCE })
  });
  assert.equal(base.status, "COMMITTED");
  return { workspace, memoryHome };
}

async function countVivas(memoryHome) {
  const lembranca = await readFile(join(memoryHome, "global", "LEMBRANCA.md"), "utf8");
  const vivas = lembranca.split("\n").filter((l) => l.includes("#issue0010") && !l.includes("SUPERSEDA")).length;
  const supersedas = lembranca.split("\n").filter((l) => l.includes("SUPERSEDA")).length;
  return { vivas, supersedas, lembranca };
}

async function memoriasDir(memoryHome) {
  return readdir(join(memoryHome, "global", "memorias"));
}

test("C-01: schema aceita supersedes + supersedes_reason e rejeita supersedes sem reason", async (t) => {
  // a cura deve aceitar os campos no schema; na base 0.1.23 additionalProperties:false rejeita
  const roots = await fixture(t);
  const result = await rememberMemory({
    ...NOVA,
    supersedes: ANTIGA.slug,
    supersedes_reason: "trigger em ingles corrigido para o gatilho da casa"
  }, {
    cwd: roots.workspace,
    memory_home: roots.memoryHome,
    execute_route: (route, candidate) => executeMemoryRoute(route, candidate, { producer_provenance: TEST_PROVENANCE })
  });
  assert.equal(result.status, "COMMITTED", `supersedes deve comitar na cura; atual: ${result.status}`);
});

test("C-02/C-03: supersede deixa UMA unidade viva + antiga SUPERSEDA com data, motivo e ponte; receipt registra o par", async (t) => {
  const roots = await fixture(t);
  const result = await rememberMemory({
    ...NOVA,
    supersedes: ANTIGA.slug,
    supersedes_reason: "trigger em ingles corrigido para o gatilho da casa"
  }, {
    cwd: roots.workspace,
    memory_home: roots.memoryHome,
    execute_route: (route, candidate) => executeMemoryRoute(route, candidate, { producer_provenance: TEST_PROVENANCE })
  });
  assert.equal(result.status, "COMMITTED");

  const { vivas, supersedas, lembranca } = await countVivas(roots.memoryHome);
  assert.equal(vivas, 1, `deve haver exatamente 1 unidade viva; achou ${vivas}`);
  assert.ok(supersedas >= 1, "a antiga deve aparecer como SUPERSEDA no L1");
  assert.ok(lembranca.includes(NOVA.slug), "a ponte deve citar o slug da nova");

  const files = await memoriasDir(roots.memoryHome);
  const antiga = files.find((f) => f.includes(ANTIGA.slug));
  assert.ok(antiga, "arquivo da antiga deve permanecer (stub)");
  const corpo = await readFile(join(roots.memoryHome, "global", "memorias", antiga), "utf8");
  assert.match(corpo, /SUPERSEDA/);
  assert.match(corpo, /supersedes_reason|trigger em ingles corrigido/);
  assert.ok(corpo.includes(NOVA.slug), "ponte deve citar o slug da nova");

  const receipt = result.route_receipts.global;
  assert.ok(
    JSON.stringify(receipt).includes(ANTIGA.slug) || result.superseded === ANTIGA.slug,
    "receipt/journal deve registrar o slug da unidade superseda"
  );
});

test("C-04: formato V2 da ponte aceito — bijeção de tags L1↔L2 da nova E da superseda (2/2)", async (t) => {
  // réplica determinística da regra de extração do validador V2: o conjunto de
  // tags é lido das linhas do L1 que TERMINAM com ^slug e comparado com as
  // hashtags do corpo do L2 correspondente. Repo-contido: não depende de
  // validate-memory-batch.py fora do clone (CI roda runner limpo).
  const roots = await fixture(t);
  const result = await rememberMemory({
    ...NOVA,
    supersedes: ANTIGA.slug,
    supersedes_reason: "trigger em ingles corrigido"
  }, {
    cwd: roots.workspace,
    memory_home: roots.memoryHome,
    execute_route: (route, candidate) => executeMemoryRoute(route, candidate, { producer_provenance: TEST_PROVENANCE })
  });
  assert.equal(result.status, "COMMITTED");

  const lembranca = await readFile(join(roots.memoryHome, "global", "LEMBRANCA.md"), "utf8");
  const linhasPorSlug = new Map();
  for (const linha of lembranca.split("\n")) {
    const match = linha.match(/\^([a-z0-9-]+)\s*$/);
    if (match) linhasPorSlug.set(match[1], linha);
  }

  const tagsDaLinha = (linha) => [...new Set((linha.match(/#[a-zA-Z0-9][\w/-]*/g) || []).map((s) => s.toLowerCase()))].sort();
  const tagsDoCorpo = (corpo) => {
    // ignora hashtags de exemplo citadas dentro de backticks (espaço após o # não gera tag)
    const limpo = corpo.replace(/`[^`]*`/g, " ");
    return [...new Set((limpo.match(/#[a-zA-Z0-9][\w/-]*/g) || []).map((s) => s.toLowerCase()))].sort();
  };

  const conferirPar = async (slug, arquivo, extraTags = []) => {
    const linhaL1 = linhasPorSlug.get(slug);
    assert.ok(linhaL1, `L1 deve ter linha terminando com ^${slug}`);
    const corpo = await readFile(join(roots.memoryHome, "global", "memorias", arquivo), "utf8");
    assert.deepEqual(
      tagsDaLinha(linhaL1), [...new Set([...tagsDoCorpo(corpo), ...extraTags.map((s) => s.toLowerCase())])].sort(),
      `conjunto de tags da linha L1 ^${slug} deve ser igual ao do corpo L2 (regra DIVERGENT_TAG_SET)`
    );
  };

  const files = await memoriasDir(roots.memoryHome);
  const arquivoNova = files.find((f) => f.includes(NOVA.slug));
  const arquivoAntiga = files.find((f) => f.includes(ANTIGA.slug));
  assert.ok(arquivoNova && arquivoAntiga, "ambas as unidades devem existir em memorias/");

  await conferirPar(NOVA.slug, arquivoNova);
  // a antiga ganha #superseded na linha L1 e no corpo pelo stub — mesmo conjunto dos dois lados
  await conferirPar(ANTIGA.slug, arquivoAntiga);
  const linhaAntiga = linhasPorSlug.get(ANTIGA.slug);
  assert.match(linhaAntiga, /SUPERSEDA/, "linha L1 da antiga deve marcar SUPERSEDA");
  assert.match(linhaAntiga, /#superseded/, "linha L1 da antiga deve carregar a tag #superseded");
  const corpoAntiga = await readFile(join(roots.memoryHome, "global", "memorias", arquivoAntiga), "utf8");
  assert.match(corpoAntiga, /#superseded/, "corpo da antiga deve carregar #superseded");
});

test("C-05: retry do mesmo operation_id devolve o COMMITTED original sem duplicar", async (t) => {
  const roots = await fixture(t);
  const request = {
    ...NOVA,
    supersedes: ANTIGA.slug,
    supersedes_reason: "trigger corrigido",
    operation_id: "remember-supersede-idempotente-0010"
  };
  const opts = {
    cwd: roots.workspace,
    memory_home: roots.memoryHome,
    execute_route: (route, candidate) => executeMemoryRoute(route, candidate, { producer_provenance: TEST_PROVENANCE })
  };
  const first = await rememberMemory(request, opts);
  assert.equal(first.status, "COMMITTED");
  const filesBefore = (await memoriasDir(roots.memoryHome)).length;
  const { vivas: vivasBefore, supersedas: supersBefore } = await countVivas(roots.memoryHome);

  const retry = await rememberMemory(request, opts);
  assert.equal(retry.status, "COMMITTED", "retry do mesmo operation_id deve devolver o COMMITTED original");
  const filesAfter = (await memoriasDir(roots.memoryHome)).length;
  const { vivas: vivasAfter, supersedas: supersAfter } = await countVivas(roots.memoryHome);
  assert.equal(filesAfter, filesBefore, "retry não pode criar arquivo novo");
  assert.equal(vivasAfter, vivasBefore, "retry não pode criar unidade viva nova");
  assert.equal(supersAfter, supersBefore, "retry não pode criar segunda ponte");
});

test("C-06: mesmo par com operation_id novo retorna tipado sem terceira unidade nem segunda ponte", async (t) => {
  const roots = await fixture(t);
  const opts = {
    cwd: roots.workspace,
    memory_home: roots.memoryHome,
    execute_route: (route, candidate) => executeMemoryRoute(route, candidate, { producer_provenance: TEST_PROVENANCE })
  };
  const first = await rememberMemory({
    ...NOVA, supersedes: ANTIGA.slug, supersedes_reason: "primeira vez",
    operation_id: "remember-supersede-par-0010-a"
  }, opts);
  assert.equal(first.status, "COMMITTED");
  const filesBefore = (await memoriasDir(roots.memoryHome)).length;
  const { vivas: vivasBefore, supersedas: supersBefore } = await countVivas(roots.memoryHome);

  const again = await rememberMemory({
    ...NOVA, supersedes: ANTIGA.slug, supersedes_reason: "par repetido",
    operation_id: "remember-supersede-par-0010-b"
  }, opts);
  // retorno tipado (guidance apontando a unidade nova) e sem escrita
  assert.notEqual(again.status, "COMMITTED", "par repetido com op_id novo não pode commitar de novo");
  const filesAfter = (await memoriasDir(roots.memoryHome)).length;
  const { vivas: vivasAfter, supersedas: supersAfter } = await countVivas(roots.memoryHome);
  assert.equal(filesAfter, filesBefore, "par repetido não pode escrever arquivos");
  assert.equal(vivasAfter, vivasBefore);
  assert.equal(supersAfter, supersBefore, "par repetido não pode criar segunda ponte");
  assert.ok(again.recovery || again.code || again.guidance, "retorno deve ser tipado com guidance apontando a unidade nova");
});

test("C-07: falha na publicação restaura a antiga + 1 receipt FAILED que sobrevive ao recover (mock fiel)", async (t) => {
  const roots = await fixture(t);
  const lembrancaPath = join(roots.memoryHome, "global", "LEMBRANCA.md");
  let injectedFailure = false;
  const failingFs = {
    ...fsPromises,
    async rename(source, destination) {
      if (!injectedFailure && destination === lembrancaPath && String(source).includes(".tmp")) {
        injectedFailure = true;
        const error = new Error("synthetic L1 publish failure");
        error.code = "EIO";
        throw error;
      }
      return fsPromises.rename(source, destination);
    },
    async rm(target, options) {
      return fsPromises.rm(target, options);
    }
  };

  const falhou = await rememberMemory({
    ...NOVA, supersedes: ANTIGA.slug, supersedes_reason: "com falha injetada",
    operation_id: "remember-supersede-fail-0010"
  }, {
    cwd: roots.workspace,
    memory_home: roots.memoryHome,
    execute_route: (route, candidate) => executeMemoryRoute(route, candidate, {
      producer_provenance: TEST_PROVENANCE,
      file_system: failingFs
    })
  });
  assert.notEqual(falhou.status, "COMMITTED", "a falha injetada deve reprová-la");

  const antigaCorpo = await readFile(join(roots.memoryHome, "global", "memorias", "unidade-antiga-ingles.md"), "utf8");
  assert.ok(antigaCorpo.includes("Conteúdo da unidade antiga."), "a antiga deve permanecer integral (supersede só roda com commit)");

  const txDir = join(roots.memoryHome, "global", ".dex-memoria", "transactions");
  let failedReceipts = await varrerFailed(txDir, "remember-supersede-fail-0010");
  assert.equal(failedReceipts.length, 1, `deve haver exatamente 1 receipt FAILED; achou ${failedReceipts.length}`);

  const { recoverMemoryRoute } = require("../bin/memory-v2-route-executor.js");
  for (const pasta of await readdir(txDir)) {
    let journal = null;
    try { journal = JSON.parse(await readFile(join(txDir, pasta, "journal.json"), "utf8")); } catch {}
    if (!journal || ["ROLLED_BACK", "COMMITTED"].includes(journal.state)) continue;
    const rec = await recoverMemoryRoute(journal.route);
    assert.ok(["ROLLED_BACK", "ALREADY_ROLLED_BACK"].includes(rec.recovery_status), JSON.stringify(rec));
  }
  failedReceipts = await varrerFailed(txDir, "remember-supersede-fail-0010");
  assert.equal(failedReceipts.length, 1, "receipt FAILED deve sobreviver ao recover");
});

test("C-08: supersedes de slug inexistente é rejeitado antes de escrever, zero arquivos escritos", async (t) => {
  const roots = await fixture(t);
  const filesBefore = (await memoriasDir(roots.memoryHome)).length;
  const { vivas: vivasBefore } = await countVivas(roots.memoryHome);
  await assert.rejects(() => rememberMemory({
    ...NOVA,
    supersedes: "slug-fantasma-inexistente",
    supersedes_reason: "alvo inexistente"
  }, {
    cwd: roots.workspace,
    memory_home: roots.memoryHome,
    execute_route: (route, candidate) => executeMemoryRoute(route, candidate, { producer_provenance: TEST_PROVENANCE })
  }));
  const filesAfter = (await memoriasDir(roots.memoryHome)).length;
  assert.equal(filesAfter, filesBefore, "alvo inexistente não pode escrever arquivos");
  const { vivas: vivasAfter } = await countVivas(roots.memoryHome);
  assert.equal(vivasAfter, vivasBefore);
});

test("controle positivo: supersede sem supersedes_reason é rejeitado na entrada", async (t) => {
  const roots = await fixture(t);
  await assert.rejects(() => rememberMemory({
    ...NOVA,
    supersedes: ANTIGA.slug
    // sem supersedes_reason
  }, {
    cwd: roots.workspace,
    memory_home: roots.memoryHome
  }));
});

async function varrerFailed(txDir, operationId) {
  const achados = [];
  let pastas;
  try {
    pastas = await readdir(txDir);
  } catch {
    return achados;
  }
  for (const pasta of pastas) {
    try {
      const r = JSON.parse(await readFile(join(txDir, pasta, "receipt.json"), "utf8"));
      if (r.status === "FAILED" && r.operation_id === operationId) achados.push(r);
    } catch {}
  }
  return achados;
}

// writeFile helper (importado de fs/promises no topo via fsPromises)
const { writeFile } = fsPromises;
