"use strict";

const os = require("os");
const path = require("path");
const fsp = require("fs/promises");
const { createHash } = require("crypto");
const {
  MemoryRuntimeError,
  coordinateMemoryOperation,
  planMemoryOperation
} = require("./memory-v2-runtime-core");
const { l1CharsetErrorMessage, validateCandidate } = require("./memory-v2-route-executor");

const SCOPES = new Set(["project", "global", "theme", "dual"]);
const LAYERS = new Set(["L2", "L3"]);
const INPUT_KEYS = new Set([
  "body", "contract", "operation_id", "owner_skill", "scope", "slug",
  "supersedes", "supersedes_reason",
  "tags", "target_layer", "theme", "title", "trigger"
]);

function buildOperationRequest(normalized) {
  return {
    contract: "dex.memory.operation.request.v2",
    implementation_version: "v2",
    scope: normalized.scope,
    workspace_root: normalized.workspace_root,
    memory_home: normalized.memory_home,
    operation_id: normalized.operation_id,
    ...(normalized.theme ? { theme: normalized.theme } : {})
  };
}

async function rememberMemory(input, options = {}) {
  const normalized = normalizeRememberRequest(input, options);
  const operationRequest = buildOperationRequest(normalized);
  const candidate = {
    contract: "dex.memory.write.candidate.v2",
    target_layer: normalized.target_layer,
    slug: normalized.slug,
    trigger: normalized.trigger,
    title: normalized.title,
    body: normalized.body,
    tags: normalized.tags,
    ...(normalized.owner_skill ? { owner_skill: normalized.owner_skill } : {})
  };
  validateCandidate(candidate);
  if (normalized.supersedes !== undefined) {
    const pre = await precheckSupersedeTarget(normalized);
    if (pre.alreadySuperseded && !pre.sameOpCommitted) {
      // C-06: par já supersedido com operation_id novo — retorno tipado, zero escrita
      return {
        contract: "dex.memory.remember.receipt.v2",
        status: "SUPERSEDE_PAIR_REPLAY",
        superseded_by: normalized.slug,
        supersedes: normalized.supersedes,
        guidance: {
          mode: "manual_resolution",
          message: "par já supersedido; a unidade viva é " + normalized.slug,
          then_command: null
        },
        routes: [],
        route_receipts: {}
      };
    }
  }
  const plan = planMemoryOperation(operationRequest);
  const coordinator = await coordinateMemoryOperation(
    plan,
    (route) => options.execute_route(route, candidate, options.route_options || {})
  );
  // ISSUE-LOCAL-0010: supersede — depois do commit da nova, transforma a antiga
  // em stub SUPERSEDA (L2) e a linha do L1 em ponte, na mesma operação lógica.
  let supersedeInfo = null;
  const todasCommitted = Object.values(coordinator.route_receipts)
    .every((r) => r.status === "COMMITTED");
  const todasDeduplicated = Object.values(coordinator.route_receipts)
    .every((r) => r.deduplicated === true);
  if (normalized.supersedes !== undefined && todasCommitted && !todasDeduplicated) {
    supersedeInfo = await applySupersede(normalized, coordinator, options);
    if (supersedeInfo.replayed) {
      // operação nova sobre par já supersedido: retorno tipado, nada escrito
      return {
        contract: "dex.memory.remember.receipt.v2",
        status: "SUPERSEDE_PAIR_REPLAY",
        superseded_by: supersedeInfo.newSlug,
        supersedes: normalized.supersedes,
        guidance: {
          mode: "manual_resolution",
          message: `par já supersedido; a unidade viva é ${supersedeInfo.newSlug}`,
          then_command: null
        },
        routes: coordinator.routes,
        route_receipts: coordinator.route_receipts
      };
    }
  }
  const validations = Object.fromEntries(plan.routes.map((route) => {
    const receipt = coordinator.route_receipts[route.scope];
    return [route.scope, receipt.status === "COMMITTED" ? {
      contract: receipt.validation_contract,
      ok: receipt.validation_ok,
      receipt_path: receipt.validation_receipt_path,
      receipt_hash: receipt.validation_receipt_hash
    } : {
      contract: null,
      ok: false,
      failure_code: receipt.failure_code
    }];
  }));
  const committedReceipts = plan.routes.map((route) => coordinator.route_receipts[route.scope])
    .filter((receipt) => receipt.status === "COMMITTED");
  const pendingReceipts = plan.routes
    .map((route) => coordinator.route_receipts[route.scope])
    .filter((receipt) => receipt.status === "PENDING");
  const publicRequest = {
    contract: normalized.contract,
    scope: normalized.scope,
    target_layer: normalized.target_layer,
    slug: normalized.slug,
    operation_id: normalized.operation_id,
    workspace_root: normalized.workspace_root,
    memory_home: normalized.memory_home,
    ...(normalized.theme ? { theme: normalized.theme } : {}),
    ...(normalized.owner_skill ? { owner_skill: normalized.owner_skill } : {})
  };
  return {
    contract: "dex.memory.remember.receipt.v2",
    implementation_version: "v2",
    contract_revision: 2,
    status: coordinator.status,
    operation_id: normalized.operation_id,
    request_fingerprint: digest(JSON.stringify(normalized)),
    candidate_id: committedReceipts[0]?.candidate_id || null,
    content_hash: committedReceipts[0]?.content_hash || null,
    normalized_request: publicRequest,
    routes: coordinator.routes,
    route_receipts: coordinator.route_receipts,
    validations,
    recovery: pendingReceipts.length > 0 ? recoveryGuidance(normalized, pendingReceipts) : null,
    ...(supersedeInfo ? { superseded: supersedeInfo.oldSlug, supersedes_reason: normalized.supersedes_reason } : {})
  };
}

// Fonte unica da taxonomia de cura (issue #12: mata a alteracao divergente).
// O gate de instancia DERIVA daqui (modos, bijecao com CURE_PRECEDENCE e
// enum cure); a tabela de modos da docs e projecao conferida — mudou a
// fonte, schema/docs/gate viajam juntos (checklist CONTRIBUTING).
const FAILURE_CURES = Object.freeze({
  RECOVERY_REQUIRED: { bucket: "RECOVER" },
  ROLLBACK_REQUIRED: { bucket: "RECOVER" },
  JOURNAL_CONFLICT: { bucket: "RECOVER" },
  TRANSACTION_ROLLED_BACK: { bucket: "RETRY_NEW" },
  IDEMPOTENCY_CONFLICT: { bucket: "RETRY_NEW" },
  ROUTE_BUSY: { bucket: "RETRY_SAME" },
  // Manuais DECLARADOS (issue #14: codigos do executor sem bucket curavel —
  // antes caam no default mudo; a tabela agora classifica MANUAL explicito):
  CASE_COLLISION: { bucket: "MANUAL" },
  ROUTE_CONFLICT: { bucket: "MANUAL" },
  SAFETY_BOUNDARY: { bucket: "MANUAL" },
  RECEIPT_JOURNAL_DIVERGENCE: { bucket: "MANUAL" },
  RECOVERY_CONFLICT: { bucket: "MANUAL" },
  PRODUCER_PROVENANCE_REQUIRED: { bucket: "MANUAL" },
  SUPERSEDE_TARGET_MISSING: { bucket: "MANUAL" },
  SUPERSEDE_TARGET_ALREADY_SUPERSEDED: { bucket: "MANUAL" },
  SUPERSEDE_PAIR_REPLAY: { bucket: "MANUAL" }
});
// Precedencia DECLARADA (antes morava na ordem dos ifs — P1 do issue #12):
// MANUAL primeiro (decisao humana antes de curar Irma); depois RECOVER vence
// RETRY_SAME (dual misto transiente + journal pendente cura o journal primeiro).
const CURE_PRECEDENCE = Object.freeze(["MANUAL", "RECOVER", "RETRY_NEW", "RETRY_SAME"]);
const MODE_BY_BUCKET = Object.freeze({
  MANUAL: "manual_resolution",
  RECOVER: "recover_then_retry_new_operation",
  RETRY_NEW: "retry_new_operation",
  RETRY_SAME: "retry_same_operation"
});
// Resolvedor UNICO da classificacao (issue #16 P3: dois resolvedores do mesmo
// fato divergindo so no default): cure carrega a verdade — UNCLASSIFIED =
// codigo fora da tabela — e a precedencia trata UNCLASSIFIED como MANUAL.
const cureOf = (failureCode) => FAILURE_CURES[failureCode]?.bucket ?? "UNCLASSIFIED";
const bucketOf = (failureCode) => {
  const cure = cureOf(failureCode);
  return cure === "UNCLASSIFIED" ? "MANUAL" : cure;
};

function recoveryGuidance(normalized, pendingReceipts) {
  const actions = pendingReceipts.map((receipt) => {
    const bucket = bucketOf(receipt.failure_code);
    const recoverable = bucket === "RECOVER";
    return {
      scope: receipt.scope,
      failure_code: receipt.failure_code,
      cure: cureOf(receipt.failure_code),
      ...(receipt.failure_message ? { failure_message: receipt.failure_message } : {}),
      ...(receipt.failure_cause ? { failure_cause: receipt.failure_cause } : {}),
      command: recoverable ? "dex-memoria v2 recover" : null,
      ...(recoverable ? {
        command_input: {
          contract: "dex.memory.recover.request.v2",
          request: buildOperationRequest(normalized),
          scope: receipt.scope
        }
      } : {})
    };
  });
  const buckets = actions.map((action) => bucketOf(action.failure_code));
  const winningBucket = CURE_PRECEDENCE.find((candidate) => buckets.includes(candidate));
  // Defesa comentada (issue #16): bucket fora de CURE_PRECEDENCE nunca chega
  // aqui — a vacina do gate (bijecao precedence x MODE_BY_BUCKET) reprova no
  // CI; o fallback so existe para o receipt jamais nascer sem mode.
  const mode = MODE_BY_BUCKET[winningBucket] ?? "manual_resolution";
  const identity = actions.map((action) => `${action.scope}:${action.failure_code}`).join("|");
  const nextOperationId = `remember-retry-${digest(`${normalized.operation_id}:${identity}`).slice(0, 24)}`;
  const requiresNewOperation = buckets.some((bucket) => bucket === "RECOVER" || bucket === "RETRY_NEW");
  if (mode === "manual_resolution") {
    return {
      mode,
      actions,
      ...(requiresNewOperation ? {
        then_command: "dex-memoria v2 remember",
        next_operation_id: nextOperationId
      } : {})
    };
  }
  if (mode === "retry_same_operation") {
    return {
      mode,
      actions,
      then_command: "dex-memoria v2 remember"
    };
  }
  return {
    mode,
    actions,
    then_command: "dex-memoria v2 remember",
    next_operation_id: nextOperationId
  };
}

function normalizeRememberRequest(input, options = {}) {
  requireObject(input);
  const unknown = Object.keys(input).filter((key) => !INPUT_KEYS.has(key));
  if (unknown.length > 0) {
    invalid(
      `unknown fields: ${unknown.join(", ")} — campos validos: ${[...INPUT_KEYS].join(", ")}` +
      `; contrato completo dos campos: dex-memoria v2 remember --schema`
    );
  }
  if (input.contract !== undefined && input.contract !== "dex.memory.remember.request.v2") {
    invalid("contract must be dex.memory.remember.request.v2");
  }
  if (!SCOPES.has(input.scope)) invalid("scope must be project, global, theme or dual");
  const targetLayer = input.target_layer === undefined ? "L2" : input.target_layer;
  if (!LAYERS.has(targetLayer)) invalid("target_layer must be L2 or L3");
  for (const field of ["title", "trigger", "body"]) requireText(input[field], field);
  for (const field of ["title", "trigger"]) {
    const charsetError = l1CharsetErrorMessage(field, input[field]);
    if (charsetError !== null) invalid(charsetError);
  }
  if (!Array.isArray(input.tags) || input.tags.length === 0 || new Set(input.tags).size !== input.tags.length) {
    invalid("tags must be a non-empty unique array");
  }
  for (const tag of input.tags) {
    if (typeof tag !== "string" || !/^#[a-z0-9]+(?:-[a-z0-9]+)*(?:\/[a-z0-9]+(?:-[a-z0-9]+)*)+$/.test(tag)) {
      invalid("tags must use nested lowercase form such as #dex-memoria/entrada");
    }
  }
  if (input.scope === "theme") {
    if (typeof input.theme !== "string" || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(input.theme)) {
      invalid("theme is required for scope=theme and must use lowercase kebab-case");
    }
  } else if (input.theme !== undefined) invalid("theme is accepted only for scope=theme");
  if (targetLayer === "L3") requireText(input.owner_skill, "owner_skill");
  else if (input.owner_skill !== undefined) invalid("owner_skill is accepted only for target_layer=L3");
  const supersedes = input.supersedes === undefined ? undefined : validateSlug(input.supersedes);
  if (supersedes !== undefined && supersedes === input.slug) {
    invalid("supersedes must reference a different slug than the new unit");
  }
  if (supersedes !== undefined) requireText(input.supersedes_reason, "supersedes_reason");
  else if (input.supersedes_reason !== undefined) invalid("supersedes_reason is accepted only with supersedes");

  const workspaceRoot = path.resolve(options.cwd || process.cwd());
  const memoryHome = path.resolve(options.memory_home || process.env.DEX_MEMORIA_HOME || path.join(os.homedir(), ".agents", "memories"));
  const semanticIdentity = {
    scope: input.scope,
    theme: input.theme || null,
    target_layer: targetLayer,
    title: input.title.trim(),
    trigger: input.trigger.trim(),
    body: input.body.trim(),
    tags: [...input.tags],
    owner_skill: input.owner_skill?.trim() || null,
    workspace_root: workspaceRoot,
    memory_home: memoryHome
  };
  const identityHash = digest(JSON.stringify(semanticIdentity));
  const slug = input.slug === undefined ? deriveSlug(input.title, identityHash) : validateSlug(input.slug);
  const operationId = input.operation_id === undefined ? `remember-${identityHash.slice(0, 24)}` : validateOperationId(input.operation_id);
  return {
    contract: "dex.memory.remember.request.v2",
    scope: input.scope,
    target_layer: targetLayer,
    title: semanticIdentity.title,
    trigger: semanticIdentity.trigger,
    body: semanticIdentity.body,
    tags: semanticIdentity.tags,
    slug,
    operation_id: operationId,
    workspace_root: workspaceRoot,
    memory_home: memoryHome,
    ...(input.theme ? { theme: input.theme } : {}),
    ...(input.owner_skill ? { owner_skill: input.owner_skill.trim() } : {}),
    ...(supersedes !== undefined ? { supersedes, supersedes_reason: input.supersedes_reason.trim() } : {})
  };
}

function deriveSlug(title, identityHash) {
  const base = title.normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "memoria";
  return `${base.slice(0, 51).replace(/-+$/g, "") || "memoria"}-${identityHash.slice(0, 12)}`;
}

function validateSlug(value) {
  if (typeof value !== "string" || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value)) invalid("slug must use lowercase kebab-case");
  return value;
}

function validateOperationId(value) {
  requireText(value, "operation_id");
  if ([...value].length > 256) invalid("operation_id exceeds 256 code points");
  return value;
}

function requireObject(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) invalid("request must be an object");
}

function requireText(value, field) {
  if (typeof value !== "string" || value.trim().length === 0) invalid(`${field} must be a non-empty string`);
}

function invalid(message) {
  throw new MemoryRuntimeError("INVALID_REMEMBER_REQUEST", message);
}

function digest(value) {
  return createHash("sha256").update(value).digest("hex");
}

// ISSUE-LOCAL-0010: transforma a unidade antiga em stub SUPERSEDA (L2 com
// frontmatter válido + data, motivo e ponte) e troca a linha viva do L1 pela
// ponte. Idempotente por par (linha SUPERSEDA já presente => replay sem
// escrita). Alvo inexistente/ausente => erro tipado antes de escrever.
// ISSUE-LOCAL-0010 (C-08): alvo inexistente/ausente rejeita ANTES de qualquer
// escrita — leitura apenas, zero side-effect.
async function precheckSupersedeTarget(normalized) {
  const oldSlug = normalized.supersedes;
  const plan = planMemoryOperation({
    contract: "dex.memory.operation.request.v2",
    implementation_version: "v2",
    scope: normalized.scope,
    workspace_root: normalized.workspace_root,
    memory_home: normalized.memory_home,
    operation_id: normalized.operation_id,
    ...(normalized.theme ? { theme: normalized.theme } : {})
  });
  for (const route of plan.routes) {
    const candidates = normalized.target_layer === "L3"
      ? [path.join(route.resolved_root, "conhecimento", oldSlug, "README.md")]
      : [path.join(route.resolved_root, "memorias", oldSlug + ".md")];
    for (const candidate of candidates) {
      try {
        const corpo = await fsp.readFile(candidate, "utf8");
        const alreadySuperseded = corpo.includes("SUPERSEDA");
        if (alreadySuperseded) {
          // journal desta operation_id já COMMITTED? (retry do mesmo request)
          const txDir = path.join(route.resolved_root, ".dex-memoria", "transactions", route.transaction_id);
          let sameOpCommitted = false;
          try {
            const journal = JSON.parse(await fsp.readFile(path.join(txDir, "journal.json"), "utf8"));
            sameOpCommitted = journal.state === "COMMITTED" && route.operation_id === normalized.operation_id;
          } catch {}
          return { alreadySuperseded, sameOpCommitted };
        }
        return { alreadySuperseded: false, sameOpCommitted: false };
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
      }
    }
  }
  const error = new MemoryRuntimeError("SUPERSEDE_TARGET_MISSING",
    "supersedes target '" + oldSlug + "' not found as a live unit in the operation scopes");
  error.recoverable = false;
  throw error;
}

async function applySupersede(normalized, coordinator, options) {
  const scopeRoots = coordinator.routes.map((route) => route.resolved_root);
  const oldSlug = normalized.supersedes;
  const newSlug = normalized.slug;
  const reason = normalized.supersedes_reason;
  const today = new Date().toISOString().slice(0, 10);

  let oldFile = null;
  let oldL2Path = null;
  let oldL1Path = null;
  for (const root of scopeRoots) {
    const candidates = normalized.target_layer === "L3"
      ? [path.join(root, "conhecimento", oldSlug, "README.md")]
      : [path.join(root, "memorias", oldSlug + ".md")];
    for (const candidate of candidates) {
      try {
        const corpo = await fsp.readFile(candidate, "utf8");
        if (corpo.includes("SUPERSEDA")) {
          return { replayed: true, oldSlug, newSlug };
        }
        oldFile = corpo;
        oldL2Path = candidate;
        oldL1Path = path.join(root, normalized.target_layer === "L3" ? "LEMBRANCA.md" : "lembranca.md");
        if (!await existsFile(oldL1Path)) oldL1Path = path.join(root, "LEMBRANCA.md");
        break;
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
      }
    }
    if (oldFile !== null) break;
  }
  if (oldFile === null) {
    const error = new MemoryRuntimeError("SUPERSEDE_TARGET_MISSING",
      "supersedes target '" + oldSlug + "' not found as a live unit in the operation scopes");
    error.recoverable = false;
    throw error;
  }

  const l1Body = await fsp.readFile(oldL1Path, "utf8");
  const linhas = l1Body.split("\n");
  const idxAntiga = linhas.findIndex((l) => l.includes("^" + oldSlug));
  if (idxAntiga === -1) {
    const error = new MemoryRuntimeError("SUPERSEDE_TARGET_MISSING",
      "L1 line with block id ^" + oldSlug + " not found in " + oldL1Path);
    error.recoverable = false;
    throw error;
  }
  if (linhas[idxAntiga].includes("SUPERSEDA")) {
    return { replayed: true, oldSlug, newSlug };
  }

  const tagMatch = oldFile.match(/^tags:\n((?:  - .*\n)+)/m);
  const tagLine = tagMatch ? tagMatch[1] : "";
  const stub = [
    "---",
    "implementation_version: v2",
    "layer: " + normalized.target_layer,
    "slug: " + oldSlug,
    "tags:",
    tagLine + '  - "#superseded"',
    "---",
    "",
    "# SUPERSEDA -> " + newSlug,
    "",
    "Esta unidade foi SUPERSEDIDA em " + today + ".",
    "Motivo: " + reason,
    "Substituida por: [[memorias/" + newSlug + "|" + newSlug + "]]",
    "",
    "^" + oldSlug
  ].join("\n") + "\n";

  const linhaAntiga = linhas[idxAntiga];
  const tagsDaLinha = (linhaAntiga.match(/#[a-z0-9][a-z0-9-/]*/g) || [])
    .filter((tag) => !tag.startsWith("#superseded"));
  linhas[idxAntiga] = "- SUPERSEDA | " + today + " | -> " + newSlug + " | motivo: " + reason + " " + tagsDaLinha.join(" ") + " #superseded ^" + oldSlug;

  await fsp.writeFile(oldL2Path, stub, "utf8");
  await fsp.writeFile(oldL1Path, linhas.join("\n"), "utf8");
  return { replayed: false, oldSlug, newSlug };
}

async function existsFile(p) {
  try { await fsp.stat(p); return true; } catch { return false; }
}

module.exports = { normalizeRememberRequest, rememberMemory, FAILURE_CURES, CURE_PRECEDENCE, MODE_BY_BUCKET };
