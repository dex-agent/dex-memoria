import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import * as fsPromises from "node:fs/promises";
import { mkdir, mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

// ISSUE-LOCAL-0012 (corte 0.1.25): follow-ups do adversarial 0.1.23.
// - Classe 2: mocks FIEIS (rm/rename/writeFile repassam options) + tripwire em
//   ARQUIVO real; cenarios S1..S4/S1-w/S3-w escritos ANTES do RED (tabela do
//   Trilho). O verde do 0.1.23 vinha de ENOENT acidental (mock descartava
//   {force:true}); aqui nada e acidental.
// - Classe 3: flag failure_receipt written|skipped observavel na resposta.
// - Classe 4: vetor global — receipt FAILED so na base global.
// - Classe 5: receipt FAILED conforma o schema publico
//   dex.memory.route.failure.receipt.v2 (gate closed-set, padrao da casa).
// - Higiene P3-8: comentario do operationIdDe corrigido.
// Trilho: .agents/PLAN-TASKS/2026-12-09-issue0012-followups-0123.md
// Cenarios e asserts por criterio C-01..C-19; asserts de status ficam na
// RESPOSTA do proprio executeMemoryRoute (nunca por reexecucao de outra rota).

const require = createRequire(import.meta.url);
const { planMemoryOperation } = require("../bin/memory-v2-runtime-core.js");
const { executeMemoryRoute } = require("../bin/memory-v2-route-executor.js");
const { rememberMemory } = require("../bin/memory-v2-remember.js");

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const cliReal = await fsPromises.realpath(join(repoRoot, "bin", "dex-memoria.js"));
const TEST_PROVENANCE = Object.freeze({
  entrypoint_realpath: cliReal,
  entrypoint_sha256: createHash("sha256").update(await readFile(cliReal)).digest("hex")
});

async function raizes(t) {
  const root = await mkdtemp(join(tmpdir(), "dex-memory-0012-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const workspace_root = join(root, "consumer");
  const memory_home = join(root, "memory-home");
  await mkdir(workspace_root, { recursive: true });
  await mkdir(join(memory_home, "global"), { recursive: true });
  return { workspace_root, memory_home };
}

function rotaDe(tr, scope, operationId) {
  return planMemoryOperation({
    contract: "dex.memory.operation.request.v2",
    implementation_version: "v2",
    scope,
    workspace_root: tr.workspace_root,
    memory_home: tr.memory_home,
    operation_id: operationId
  }).routes[0];
}

function candidatoL2(overrides = {}) {
  return {
    contract: "dex.memory.write.candidate.v2",
    target_layer: "L2",
    slug: "executor-real",
    trigger: "Quando o executor real for necessario",
    title: "Executor real",
    body: "Memoria operacional gravada pelo executor canonico.",
    tags: ["#dex-memoria/executor-v2"],
    ...overrides
  };
}

// Mock FIEL: todo handler repassa os options que recebeu (padrao da casa
// test/memory-v2-route-executor.test.mjs:120-127). Cada gatilho e de um tiro:
// a primeira chamada casada lanca EIO; as demais chamadas repassam ipsis
// literais. Casamento de caminho e case-insensitive (comportamento real do
// NTFS — a L1 global e LEMBRANCA.md, a project e lembranca.md,
// bin/memory-v2-route-executor.js:470). Sem gatilho casado, o fsp se comporta
// como o real (controle).
function fspComGatilhos(triggers = {}) {
  const chave = (valor) => String(valor).toLowerCase();
  const pendentes = {
    rename: new Set((triggers.rename || []).map(chave)),
    rm: new Set((triggers.rm || []).map(chave)),
    writeFile: new Set((triggers.writeFile || []).map(chave))
  };
  const sintetico = (rotulo) => {
    const error = new Error(`EIO sintetico (${rotulo})`);
    error.code = "EIO";
    return error;
  };
  return {
    ...fsPromises,
    async rename(source, destination, options) {
      if (pendentes.rename.has(chave(destination))) {
        pendentes.rename.delete(chave(destination));
        throw sintetico(`rename -> ${destination}`);
      }
      return fsPromises.rename(source, destination, options);
    },
    async rm(target, options) {
      if (pendentes.rm.has(chave(target))) {
        pendentes.rm.delete(chave(target));
        throw sintetico(`rm ${target}`);
      }
      return fsPromises.rm(target, options);
    },
    async writeFile(target, data, options) {
      const alvo = chave(target);
      const gatilho = [...pendentes.writeFile].find((sub) => alvo.includes(sub));
      if (gatilho) {
        pendentes.writeFile.delete(gatilho);
        throw sintetico(`writeFile ${target}`);
      }
      return fsPromises.writeFile(target, data, options);
    }
  };
}

// Classe 4: bases REAIS de varredura — sem a base morta
// memory_home/.dex-memoria/transactions que nunca existe para rota project.
function basesDeTransacao(tr) {
  return [
    ["project", join(tr.workspace_root, ".agents", ".dex-memoria", "transactions")],
    ["global", join(tr.memory_home, "global", ".dex-memoria", "transactions")],
    ["temas", join(tr.memory_home, "temas")]
  ];
}

async function varrerReceiptsFailed(tr, operationId) {
  const porBase = new Map();
  for (const [nome, base] of basesDeTransacao(tr)) {
    const achados = [];
    let pastas;
    try {
      pastas = await readdir(base);
    } catch {
      porBase.set(nome, achados);
      continue;
    }
    for (const pasta of pastas) {
      try {
        const receipt = JSON.parse(await readFile(join(base, pasta, "receipt.json"), "utf8"));
        if (receipt.status === "FAILED" && receipt.operation_id === operationId) achados.push(receipt);
      } catch {}
    }
    porBase.set(nome, achados);
  }
  return porBase;
}

function pastaTransacao(route) {
  return join(route.resolved_root, ".dex-memoria", "transactions", route.transaction_id);
}

async function lerJournal(route) {
  return JSON.parse(await readFile(join(pastaTransacao(route), "journal.json"), "utf8"));
}

async function lerReceipt(route) {
  return JSON.parse(await readFile(join(pastaTransacao(route), "receipt.json"), "utf8"));
}

// o receipt de commit do remember traz operation_id no topo
// (bin/memory-v2-remember.js INPUT_KEYS/plan); o recovery de falha exposto ao
// cliente nem sempre o expoe — extraio do idempotency key dos route_receipts
// (dex-memoria:<operation_id>:<scope>) como fallback deterministico.
async function operationIdDe(failed) {
  if (failed.operation_id) return failed.operation_id;
  const receipt = Object.values(failed.route_receipts || {})[0] || {};
  const key = receipt.idempotency_key || "";
  return key.startsWith("dex-memoria:") ? key.split(":")[1] : key;
}

// Gate de instancia do schema FAILED (classe 5) — closed-set por nivel, mesmo
// padrao de test/memory-v2-receipt-schema-instance.test.mjs: nao e um validador
// Draft 2020-12 completo; pega required + campo emitido nao declarado + status.
function assertConformaFailedReceipt(instancia, schema, label) {
  for (const campo of schema.required || []) {
    assert.ok(campo in instancia, `${label}: campo obrigatorio "${campo}" ausente do receipt FAILED`);
  }
  const declarados = new Set(Object.keys(schema.properties || {}));
  for (const chave of Object.keys(instancia)) {
    assert.ok(declarados.has(chave), `${label}: campo emitido "${chave}" nao esta declarado no schema FAILED (duas verdades codigo x schema)`);
  }
  const statusNode = (schema.properties || {}).status;
  if (statusNode?.const !== undefined) {
    assert.equal(instancia.status, statusNode.const, `${label}: status deve ser ${statusNode.const}`);
  } else if (Array.isArray(statusNode?.enum)) {
    assert.ok(statusNode.enum.includes(instancia.status), `${label}: status "${instancia.status}" fora do enum do schema FAILED`);
  }
}

// S1 (classe 2 + 3): rename EIO na L1 project apos publish parcial; mock rm
// FIEL repassa options — o rollback nao-terminal CONCLUI (restore ok, limpeza
// ok, receipt gravado, journal ROLLED_BACK) e responde TRANSACTION_ROLLED_BACK.
// Pinca o ramo :120-128 (nao-terminal concluido), com journal + failure_code.
test("S1: rollback nao-terminal concluido responde TRANSACTION_ROLLED_BACK com failure_receipt written, journal ROLLED_BACK e 1 receipt FAILED (C-01,C-02,C-03,C-10,C-19)", async (t) => {
  const tr = await raizes(t);
  const route = rotaDe(tr, "project", "op-s1-nao-terminal-0012");
  const l1Path = join(route.resolved_root, "lembranca.md");
  const fsp = fspComGatilhos({ rename: [l1Path] });

  const resultado = await executeMemoryRoute(route, candidatoL2(), {
    producer_provenance: TEST_PROVENANCE,
    file_system: fsp
  });
  assert.equal(resultado.status, "FAILED", JSON.stringify(resultado));
  assert.equal(resultado.code, "TRANSACTION_ROLLED_BACK", `C-01: resposta da propria rota; veio ${JSON.stringify(resultado)}`);
  assert.equal(resultado.failure_receipt, "written", "C-10: rollback concluido grava receipt e sinaliza written");
  assert.equal(resultado.cause_code, "EIO", "a causa da falha de publicacao deve viajar na resposta");

  const journal = await lerJournal(route);
  assert.equal(journal.state, "ROLLED_BACK", "C-02: journal deve terminar ROLLED_BACK");
  assert.equal(journal.failure_code, "EIO", "C-02: journal deve carregar o failure_code");

  const receipt = await lerReceipt(route);
  assert.equal(receipt.status, "FAILED");
  assert.equal(receipt.operation_id, route.operation_id, "C-03: receipt com o operation_id do cliente");
  assert.ok(receipt.failure_code, "receipt FAILED sem failure_code");
  assert.ok(!("candidate_id" in receipt), "C-19: receipt FAILED nao carrega candidate_id nulo");
  assert.ok(!("content_hash" in receipt), "C-19: receipt FAILED nao carrega content_hash nulo");

  const porBase = await varrerReceiptsFailed(tr, route.operation_id);
  assert.equal(porBase.get("project").length, 1, `C-03: exatamente 1 receipt FAILED na base project; achou ${porBase.get("project").length}`);
  assert.equal(porBase.get("global").length, 0, "nenhum receipt na base global para operacao project");

  await assert.rejects(() => readFile(join(route.resolved_root, "lembranca.md")), { code: "ENOENT" }, "publish parcial da L1 deve estar desfeito");
  await assert.rejects(() => readFile(join(route.resolved_root, "memorias", "executor-real.md")), { code: "ENOENT" }, "destination deve estar restaurado (rollback concluido)");
});

// S2 (classe 2): rm EIO (com options repassados) no ARQUIVO L2 publicado
// DURANTE o rollback — o rollback nao conclui e a resposta da propria rota e
// ROLLBACK_REQUIRED. Pinca o ramo terminal (:129-134) via slot destination.
test("S2: rm fiel EIO no destination durante o rollback responde ROLLBACK_REQUIRED e deixa 1 receipt FAILED (C-04,C-05,C-10)", async (t) => {
  const tr = await raizes(t);
  const route = rotaDe(tr, "project", "op-s2-rollback-incompleto-0012");
  const destinationPath = join(route.resolved_root, "memorias", "executor-real.md");
  const fsp = fspComGatilhos({ rename: [join(route.resolved_root, "lembranca.md")], rm: [destinationPath] });

  const resultado = await executeMemoryRoute(route, candidatoL2(), {
    producer_provenance: TEST_PROVENANCE,
    file_system: fsp
  });
  assert.equal(resultado.status, "FAILED", JSON.stringify(resultado));
  assert.equal(resultado.code, "ROLLBACK_REQUIRED", `C-04: rollback nao concluido; veio ${JSON.stringify(resultado)}`);
  assert.equal(resultado.failure_receipt, "written", "C-10: mesmo no ramo terminal o receipt de falha nasce no catch");

  const porBase = await varrerReceiptsFailed(tr, route.operation_id);
  assert.equal(porBase.get("project").length, 1, `C-05: exatamente 1 receipt FAILED; achou ${porBase.get("project").length}`);
  const receipt = porBase.get("project")[0];
  assert.equal(receipt.operation_id, route.operation_id, "C-05: operation_id do cliente no receipt");
});

// S3 (classe 2 + 3): rm EIO (fiel) no slot da L1 durante o rollback — segundo
// caminho para o ramo terminal, agora provando failure_receipt written.
test("S3: rm fiel EIO no slot da L1 durante o rollback responde ROLLBACK_REQUIRED com failure_receipt written (C-05,C-06,C-10)", async (t) => {
  const tr = await raizes(t);
  const route = rotaDe(tr, "project", "op-s3-rollback-l1-0012");
  const l1Path = join(route.resolved_root, "lembranca.md");
  const fsp = fspComGatilhos({ rename: [l1Path], rm: [l1Path] });

  const resultado = await executeMemoryRoute(route, candidatoL2(), {
    producer_provenance: TEST_PROVENANCE,
    file_system: fsp
  });
  assert.equal(resultado.status, "FAILED", JSON.stringify(resultado));
  assert.equal(resultado.code, "ROLLBACK_REQUIRED", `C-06: rollback nao concluido; veio ${JSON.stringify(resultado)}`);
  assert.equal(resultado.failure_receipt, "written", "C-10: flag written no ramo terminal");

  const porBase = await varrerReceiptsFailed(tr, route.operation_id);
  assert.equal(porBase.get("project").length, 1, `C-05: exatamente 1 receipt FAILED; achou ${porBase.get("project").length}`);
});

// S1-w (classe 3, face nao-terminal): write do receipt FALHA e o rollback
// concluido NAO pode ser rebaixado — continua TRANSACTION_ROLLED_BACK com
// failure_receipt skipped (cura: write fora do try critico).
test("S1-w: falha so no write do receipt nao rebaixa rollback concluido (C-08,C-09)", async (t) => {
  const tr = await raizes(t);
  const route = rotaDe(tr, "project", "op-s1w-write-receipt-0012");
  const l1Path = join(route.resolved_root, "lembranca.md");
  const fsp = fspComGatilhos({ rename: [l1Path], writeFile: ["receipt.json"] });

  const resultado = await executeMemoryRoute(route, candidatoL2(), {
    producer_provenance: TEST_PROVENANCE,
    file_system: fsp
  });
  assert.equal(resultado.status, "FAILED", JSON.stringify(resultado));
  assert.equal(resultado.code, "TRANSACTION_ROLLED_BACK", `C-08: falha so no write do receipt nao pode rebaixar para ROLLBACK_REQUIRED; veio ${JSON.stringify(resultado)}`);
  assert.equal(resultado.failure_receipt, "skipped", "C-09: write falhou, flag precisa dizer skipped");

  const journal = await lerJournal(route);
  assert.equal(journal.state, "ROLLED_BACK", "journal continua ROLLED_BACK (rollback concluido)");
  assert.equal(journal.failure_code, "EIO", "journal com failure_code mesmo com receipt skipado");
});

// S3-w (classe 3, face terminal): no catch do rollback, o write do receipt
// falha e NAO pode ser engolido em silencio — failure_receipt skipped.
test("S3-w: face terminal com write do receipt falhando sinaliza skipped (C-11)", async (t) => {
  const tr = await raizes(t);
  const route = rotaDe(tr, "project", "op-s3w-write-receipt-0012");
  const l1Path = join(route.resolved_root, "lembranca.md");
  const fsp = fspComGatilhos({ rename: [l1Path], rm: [l1Path], writeFile: ["receipt.json"] });

  const resultado = await executeMemoryRoute(route, candidatoL2(), {
    producer_provenance: TEST_PROVENANCE,
    file_system: fsp
  });
  assert.equal(resultado.status, "FAILED", JSON.stringify(resultado));
  assert.equal(resultado.code, "ROLLBACK_REQUIRED", `face terminal continua ROLLBACK_REQUIRED; veio ${JSON.stringify(resultado)}`);
  assert.equal(resultado.failure_receipt, "skipped", "C-11: write do receipt falhou no catch, flag precisa dizer skipped");
});

// S4 (classe 4): vetor GLOBAL via remember — o receipt FAILED nasce SOMENTE na
// base global; as demais bases ficam vazias para o operation_id.
test("S4: falha na rota global deixa 1 receipt FAILED so na base global (C-12,C-13)", async (t) => {
  const tr = await raizes(t);
  const globalL1 = join(tr.memory_home, "global", "LEMBRANCA.md");
  const fsp = fspComGatilhos({ rename: [globalL1] });

  const failed = await rememberMemory({
    scope: "global",
    title: "Falha global com receipt",
    trigger: "issue 0012 cenario global",
    body: "probe",
    tags: ["#issue0012/global"]
  }, {
    cwd: tr.workspace_root,
    memory_home: tr.memory_home,
    execute_route: (route, candidate) => executeMemoryRoute(route, candidate, {
      producer_provenance: TEST_PROVENANCE,
      file_system: fsp
    })
  });
  assert.equal(failed.status, "FAILED", JSON.stringify(failed));

  const opId = await operationIdDe(failed);
  const porBase = await varrerReceiptsFailed(tr, opId);
  assert.equal(porBase.get("global").length, 1, `C-12: exatamente 1 receipt FAILED na base global; achou ${porBase.get("global").length}`);
  assert.equal(porBase.get("global")[0].operation_id, opId, "C-12: operation_id do cliente no receipt global");
  assert.equal(porBase.get("project").length, 0, "C-13: base project nao pode ter receipt desta operacao global");
  assert.equal(porBase.get("temas").length, 0, "C-13: base temas nao pode ter receipt desta operacao global");
});

// Controle positivo (C-07): mesma fixture SEM injecao — COMMITTED e zero
// receipts FAILED; prova que os gatilhos dos cenarios sao a causa do vermelho.
test("controle positivo: fixture sem injecao comita com zero receipts FAILED (C-07)", async (t) => {
  const tr = await raizes(t);
  const route = rotaDe(tr, "project", "op-ctrl-sem-injecao-0012");
  const resultado = await executeMemoryRoute(route, candidatoL2(), {
    producer_provenance: TEST_PROVENANCE,
    file_system: fspComGatilhos()
  });
  assert.equal(resultado.status, "COMMITTED", JSON.stringify(resultado));
  const porBase = await varrerReceiptsFailed(tr, route.operation_id);
  const total = [...porBase.values()].reduce((soma, lista) => soma + lista.length, 0);
  assert.equal(total, 0, `C-07: controle nao pode deixar receipt FAILED; achou ${total}`);
});

// Classe 5: o receipt FAILED gravado pelo S1 conforma o schema publico novo.
test("schema FAILED: receipt gravado conforma dex.memory.route.failure.receipt.v2 e o gate discrimina COMMITTED (C-16,C-17,C-18)", async (t) => {
  const tr = await raizes(t);
  const route = rotaDe(tr, "project", "op-schema-failed-0012");
  const l1Path = join(route.resolved_root, "lembranca.md");
  const fsp = fspComGatilhos({ rename: [l1Path] });
  await executeMemoryRoute(route, candidatoL2(), {
    producer_provenance: TEST_PROVENANCE,
    file_system: fsp
  });
  const receipt = await lerReceipt(route);
  assert.equal(receipt.status, "FAILED");

  const schema = JSON.parse(await readFile(
    join(repoRoot, "contracts", "schemas", "dex.memory.route.failure.receipt.v2.schema.json"),
    "utf8"
  ));
  assertConformaFailedReceipt(receipt, schema, "C-16");

  const commitado = { ...receipt, status: "COMMITTED" };
  assert.throws(() => assertConformaFailedReceipt(commitado, schema, "C-17"), /status/, "C-17: schema FAILED deve rejeitar receipt COMMITTED");

  const semStatus = { ...receipt };
  delete semStatus.status;
  assert.throws(() => assertConformaFailedReceipt(semStatus, schema, "C-18"), /status/, "C-18: schema FAILED deve rejeitar instancia sem status");
});
