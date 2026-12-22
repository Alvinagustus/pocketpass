import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { rpc } from "@stellar/stellar-sdk";

const deploymentsPath = resolve(process.cwd(), "deployments/testnet.json");
const deployments = JSON.parse(readFileSync(deploymentsPath, "utf8"));

const rpcUrl = deployments.rpcUrl ?? "https://soroban-testnet.stellar.org";
const horizonUrl = deployments.horizonUrl ?? "https://horizon-testnet.stellar.org";

function collectTxProofs() {
  const seen = new Set();
  const proofs = [];

  const add = (label, hash) => {
    if (!hash || typeof hash !== "string" || !/^[0-9a-f]{64}$/i.test(hash)) return;
    if (seen.has(hash)) return;
    seen.add(hash);
    proofs.push({ label, hash });
  };

  add("hardwarePasskey.approvedSpendTx", deployments.verifiedHardwarePasskeyDemo?.approvedSpendTx);

  const sections = [
    ["pausableV2", deployments.verifiedPausableV2Proof],
    ["cap84", deployments.verifiedProtocol30Cap84Proof],
    ["pausableV1", deployments.verifiedPausablePolicyProof],
  ];
  for (const [prefix, obj] of sections) {
    if (!obj) continue;
    for (const [key, val] of Object.entries(obj)) {
      if (key.endsWith("Tx") || key === "setMaxPerTx") add(`${prefix}.${key}`, val);
    }
  }

  const txHashes = deployments.txHashes ?? {};
  for (const [key, val] of Object.entries(txHashes)) {
    if (key === "rejectedOverspendDiagnostic") continue;
    add(`txHashes.${key}`, val);
  }

  return proofs;
}

async function main() {
  let passed = 0;
  let total = 0;

  console.log("PocketPass Testnet Proof Verifier");
  console.log(`RPC: ${rpcUrl}`);
  console.log(`Horizon: ${horizonUrl}\n`);

  total += 1;
  const server = new rpc.Server(rpcUrl);
  const policyId = deployments.contracts?.pausableSpendingLimit;
  const expectedHash = deployments.contracts?.pausableSpendingLimitWasmHash;
  try {
    const ledger = await server.getLatestLedger();
    const wasmBytes = await server.getContractWasmByContractId(policyId);
    const actualHash = createHash("sha256").update(wasmBytes).digest("hex");
    if (actualHash === expectedHash) {
      passed += 1;
      console.log(
        `[PASS] Contract ${policyId} (WASM hash matched, Protocol ${ledger.protocolVersion}, L#${ledger.sequence})`
      );
    } else {
      console.log(`[FAIL] Contract ${policyId} WASM mismatch: ${actualHash} !== ${expectedHash}`);
    }
  } catch (err) {
    console.log(`[FAIL] Contract ${policyId} check failed: ${err instanceof Error ? err.message : String(err)}`);
  }

  const proofs = collectTxProofs();
  for (const proof of proofs) {
    total += 1;
    try {
      const res = await fetch(`${horizonUrl}/transactions/${proof.hash}`);
      if (!res.ok) {
        console.log(`[FAIL] ${proof.label} (${proof.hash.slice(0, 12)}...): HTTP ${res.status}`);
        continue;
      }
      const data = await res.json();
      if (data.successful === true) {
        passed += 1;
        console.log(`[PASS] ${proof.label} (${proof.hash.slice(0, 12)}..., L#${data.ledger})`);
      } else {
        console.log(`[FAIL] ${proof.label} (${proof.hash.slice(0, 12)}...): successful=${String(data.successful)}`);
      }
    } catch (err) {
      console.log(`[FAIL] ${proof.label} (${proof.hash.slice(0, 12)}...): ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  console.log(`\n${passed}/${total} ON-CHAIN PROOFS VERIFIED`);
  if (passed !== total) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
