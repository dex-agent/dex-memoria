import assert from "node:assert/strict";
import * as fsPromises from "node:fs/promises";
import { mkdir, mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import test from "node:test";

// ISSUE-LOCAL-0009: todo rollback de rota deixa receipt.json com status FAILED
// (operation_id, failure_code) na pasta da transação — auditável por varredura,
// distinguível de "nunca houve operação". Trilho:
// .agents/PLAN-TASKS/2026-12-08-issue0009-receipt-de-falha.md

const require = createRequire(import.meta.url);
const { rememberMemory } = require("../bin/memory-v2-remember.js");
const { executeMemoryRoute } = require("../bin/memory-v2-route-executor.js");
const TEST_PROVENANCE = {
  entrypoint_realpath: join(process.cwd(), "bin", "dex-memoria.js"),
  entrypoint_sha256: "a".repeat(64)
};

async function disposableRoots(t) {
  const root = await mkdtemp(join(tmpdir(), "dex-memory-0009-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const workspace = join(root, "consumer");
  const memoryHome = join(root, "memory-home");
  await mkdir(workspace, { recursive: true });
  return { workspace, memoryHome };
}

// Varredura do issue: cada pasta de transação com receipt.json de status
// FAILED e o operation_id que o cliente viu na mensagem de erro.
async function varrerReceiptsDeFalha(memoryHome, workspace, operationPrefix) {
  const achados = [];
  for (const base of [
    join(memoryHome, ".dex-memoria", "transactions"),
    join(memoryHome, "global", ".dex-memoria", "transactions"),
    join(memoryHome, "temas"),
    join(workspace, ".agents", ".dex-memoria", "transactions")
  ]) {
    let pastas;
    try {
      pastas = await readdir(base);
    } catch {
      continue;
    }
    for (const pasta of pastas) {
      try {
        const receipt = JSON.parse(await readFile(join(base, pasta, "receipt.json"), "utf8"));
        if (receipt.status === "FAILED" && String(receipt.operation_id || "").startsWith(operationPrefix)) {
          achados.push(receipt);
        }
      } catch {}
    }
  }
  return achados;
}

async function operationIdDe(failed) {
  // o operation_id do cliente: o remember devolve recovery (sem id no topo),
  // mas o coordinator usa o operation_id do request — extraio do idempotency
  // key dos route_receipts (dex-memoria:<operation_id>:<scope>).
  const receipt = Object.values(failed.route_receipts || {})[0] || {};
  const key = receipt.idempotency_key || "";
  return key.startsWith("dex-memoria:") ? key.split(":")[1] : key;
}

test("rollback terminal deixa receipt FAILED auditável pelo operation_id (issue #0009 C-01)", async (t) => {
  const roots = await disposableRoots(t);
  const projectL1 = join(roots.workspace, ".agents", "lembranca.md");
  const projectMemorias = join(roots.workspace, ".agents", "memorias");
  let l1 = false, rmf = false;
  const fsp = {
    ...fsPromises,
    async rename(source, destination) {
      if (!l1 && destination === projectL1) {
        l1 = true;
        const error = new Error("synthetic publish failure");
        error.code = "EIO";
        throw error;
      }
      return fsPromises.rename(source, destination);
    },
    async rm(target) {
      if (l1 && !rmf && target === projectMemorias) {
        rmf = true;
        const error = new Error("synthetic rollback failure");
        error.code = "EIO";
        throw error;
      }
      return fsPromises.rm(target);
    }
  };

  const failed = await rememberMemory({
    scope: "dual",
    title: "Terminal rollback com receipt",
    trigger: "issue 0009 cenario terminal",
    body: "probe",
    tags: ["#issue0009/terminal"]
  }, {
    cwd: roots.workspace,
    memory_home: roots.memoryHome,
    execute_route: (route, candidate) => executeMemoryRoute(route, candidate, {
      producer_provenance: TEST_PROVENANCE,
      file_system: fsp
    })
  });
  assert.equal(failed.status, "PARTIAL_PENDING");
  assert.equal(failed.recovery?.actions?.find(a => a.scope === "project")?.failure_code, "ROLLBACK_REQUIRED");

  const opId = await operationIdDe(failed);
  const receipts = await varrerReceiptsDeFalha(roots.memoryHome, roots.workspace, opId);
  assert.equal(
    receipts.length, 1,
    `varredura deve achar exatamente 1 receipt de falha para ${opId}; achou ${receipts.length}`
  );
  assert.equal(receipts[0].status, "FAILED");
  assert.ok(receipts[0].failure_code, "receipt de falha sem failure_code");
  assert.equal(receipts[0].operation_id, opId);
});

test("rollback não-terminal também deixa receipt FAILED (issue #0009 C-02)", async (t) => {
  const roots = await disposableRoots(t);
  const projectL1 = join(roots.workspace, ".agents", "lembranca.md");
  let l1 = false;
  const fsp = {
    ...fsPromises,
    async rename(source, destination) {
      if (!l1 && destination === projectL1) {
        l1 = true;
        const error = new Error("synthetic publish failure");
        error.code = "EIO";
        throw error;
      }
      return fsPromises.rename(source, destination);
    }
  };

  const failed = await rememberMemory({
    scope: "dual",
    title: "Não-terminal rollback com receipt",
    trigger: "issue 0009 cenario nao-terminal",
    body: "probe",
    tags: ["#issue0009/nao-terminal"]
  }, {
    cwd: roots.workspace,
    memory_home: roots.memoryHome,
    execute_route: (route, candidate) => executeMemoryRoute(route, candidate, {
      producer_provenance: TEST_PROVENANCE,
      file_system: fsp
    })
  });
  assert.equal(failed.status, "PARTIAL_PENDING");

  const opId = await operationIdDe(failed);
  const receipts = await varrerReceiptsDeFalha(roots.memoryHome, roots.workspace, opId);
  assert.equal(
    receipts.length, 1,
    `varredura deve achar exatamente 1 receipt de falha para ${opId}; achou ${receipts.length}`
  );
  assert.equal(receipts[0].status, "FAILED");
});

test("controle positivo: entrada ruim SEM rollback continua sem receipt de falha (gate pega o caso certo)", async (t) => {
  const roots = await disposableRoots(t);
  // payload com body vazio: rejeitado ANTES de transação — nenhuma pasta de
  // transação pode nascer com receipt FAILED para este operation_id.
  await assert.rejects(() => rememberMemory({
    scope: "global",
    title: "Payload invalido",
    trigger: "controle positivo issue 0009",
    body: "",
    tags: ["#issue0009/controle"]
  }, {
    cwd: roots.workspace,
    memory_home: roots.memoryHome
  }));
  const receipts = await varrerReceiptsDeFalha(roots.memoryHome, roots.workspace, "remember-");
  assert.equal(receipts.length, 0, "payload rejeitado não pode deixar receipt de falha");
});
