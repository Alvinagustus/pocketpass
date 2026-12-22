"use client";

import { useState } from "react";
import Link from "next/link";
import { Keypair } from "@stellar/stellar-sdk";
import {
  ArrowLeft,
  CheckCircle2,
  Coffee,
  ExternalLink,
  KeyRound,
  Loader2,
  Lock,
  Pause,
  Play,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Wallet,
  XCircle,
} from "lucide-react";
import { PocketPassBrand, TactileCard } from "@/components/TactileCard";
import { StatusStrip } from "@/components/StatusStrip";
import { parseSep7PayUri } from "@/lib/sep7";
import { derivePassMuxId, encodePassMuxedAddress } from "@/lib/muxed-pass";
import {
  executeOwnerAddRule,
  executeOwnerPauseRule,
  executeOwnerUnpauseRule,
  executeSpenderTransfer,
  fundVaultFromOwnerFriendbot,
  topUpPassViaMuxedAddress,
} from "@/lib/soroban-browser";
import {
  STELLAR_CONFIG,
  getExplorerContractUrl,
  getExplorerTxUrl,
} from "@/lib/stellar-config";

const COFFEE_MERCHANT_ADDRESS =
  "CBOG7X7FRJ2KFINWRFTMMNBAXGRYDBWEVLC4RG7JHG2LFMDAZPRB6UWU";
const COFFEE_SEP7_URI = `web+stellar:pay?destination=${COFFEE_MERCHANT_ADDRESS}&amount=2&memo=PocketPass%20Coffee`;

interface SandboxLog {
  id: string;
  tone: "ok" | "blocked" | "info";
  title: string;
  detail: string;
  txHash?: string;
}

interface AttackResult {
  status: "idle" | "running" | "blocked" | "error" | "unexpected";
  detail?: string;
  txHash?: string;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function makeVaultToken(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return bytesToHex(bytes);
}

export default function SandboxPage() {
  const [ownerSecret, setOwnerSecret] = useState<string | null>(null);
  const [spenderSecret, setSpenderSecret] = useState<string | null>(null);
  const [vaultToken, setVaultToken] = useState<string | null>(null);
  const [vaultContractId, setVaultContractId] = useState<string | null>(null);
  const [claimId, setClaimId] = useState<string | null>(null);
  const [sasCode, setSasCode] = useState<string | null>(null);
  const [ruleId, setRuleId] = useState<number | null>(null);
  const [approved, setApproved] = useState(false);
  const [paused, setPaused] = useState(false);
  const [spentXlm, setSpentXlm] = useState(0);
  const [vaultBalanceXlm, setVaultBalanceXlm] = useState<number | null>(null);
  const [lastCap84Tx, setLastCap84Tx] = useState<{ hash: string; count: number } | null>(null);
  const [dailyCapXlm] = useState(5);
  const [busyStep, setBusyStep] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [logs, setLogs] = useState<SandboxLog[]>([]);
  const [attacks, setAttacks] = useState<Record<string, AttackResult>>({
    leaked: { status: "idle" },
    frozen: { status: "idle" },
    reset: { status: "idle" },
    peek: { status: "idle" },
  });

  function pushLog(entry: Omit<SandboxLog, "id">) {
    setLogs((prev) => [{ ...entry, id: crypto.randomUUID() }, ...prev]);
  }

  function setAttackState(key: string, next: AttackResult) {
    setAttacks((prev) => ({ ...prev, [key]: next }));
  }

  async function handleStep1DeployAndFund() {
    setBusyStep("deploy");
    setErrorBanner(null);
    try {
      const ownerKp = Keypair.random();
      const spenderKp = Keypair.random();
      const token = makeVaultToken();

      const deployRes = await fetch("/api/account/deploy", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          signerType: "ed25519",
          ownerPublicKeyHex: bytesToHex(ownerKp.rawPublicKey()),
        }),
      });
      const deployData = (await deployRes.json()) as {
        success?: boolean;
        contractId?: string;
        deployTxHash?: string;
        error?: string;
      };
      if (!deployRes.ok || !deployData.contractId) {
        throw new Error(deployData.error ?? "Failed to deploy Smart Account vault.");
      }

      setOwnerSecret(ownerKp.secret());
      setSpenderSecret(spenderKp.secret());
      setVaultToken(token);
      setVaultContractId(deployData.contractId);

      pushLog({
        tone: "ok",
        title: "Owner Smart Account Deployed",
        detail: `Ephemeral Ed25519 sandbox vault ${deployData.contractId.slice(0, 8)}... deployed on Stellar Testnet.`,
        txHash: deployData.deployTxHash,
      });

      const fundRes = await fundVaultFromOwnerFriendbot({
        ownerSecret: ownerKp.secret(),
        vaultContractId: deployData.contractId,
        amountXlm: 10,
      });
      if (!fundRes.success) {
        throw new Error(fundRes.error ?? "Failed to fund vault with 10 XLM via Friendbot.");
      }
      setVaultBalanceXlm(10);

      pushLog({
        tone: "ok",
        title: "Vault Funded (10 XLM via Friendbot)",
        detail: "Real Testnet XLM transferred into the new Smart Account vault.",
        txHash: fundRes.hash,
      });
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : "Deploy/fund failed.");
    } finally {
      setBusyStep(null);
    }
  }

  async function handleStep2CreateAndBindClaim() {
    if (!vaultContractId || !vaultToken || !spenderSecret) return;
    setBusyStep("claim");
    setErrorBanner(null);
    try {
      const createRes = await fetch("/api/claims", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-vault-token": vaultToken,
        },
        body: JSON.stringify({
          vaultContractId,
          label: "Judge Pass",
          shortLabel: "Sandbox",
          tint: "cobalt",
          asset: "XLM",
          dailyCapUsdc: dailyCapXlm,
          validUntilLedgersFromNow: 17280,
        }),
      });
      const createData = (await createRes.json()) as {
        success?: boolean;
        claim?: { id: string };
        error?: string;
      };
      if (!createRes.ok || !createData.claim) {
        throw new Error(createData.error ?? "Failed to create claim invite.");
      }

      const spenderKp = Keypair.fromSecret(spenderSecret);
      const patchRes = await fetch(
        `/api/claims/${encodeURIComponent(createData.claim.id)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            signerType: "ed25519",
            publicKey: bytesToHex(spenderKp.rawPublicKey()),
            deviceLabel: "Solo Judge Spender",
          }),
        }
      );
      const patchData = (await patchRes.json()) as {
        success?: boolean;
        claim?: { id: string; sasCode?: string };
        error?: string;
      };
      if (!patchRes.ok || !patchData.claim?.sasCode) {
        throw new Error(patchData.error ?? "Failed to bind spender key to invite.");
      }

      setClaimId(patchData.claim.id);
      setSasCode(patchData.claim.sasCode);
      pushLog({
        tone: "info",
        title: `2-Step SAS Generated (${patchData.claim.sasCode})`,
        detail: "Spender bound an Ed25519 public key. Invite link still holds 0 on-chain spending power.",
      });
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : "Failed to prepare SAS claim.");
    } finally {
      setBusyStep(null);
    }
  }

  async function handleStep2ApproveOnChain() {
    if (!vaultContractId || !vaultToken || !ownerSecret || !spenderSecret || !claimId || !sasCode) {
      return;
    }
    setBusyStep("approve");
    setErrorBanner(null);
    try {
      const spenderKp = Keypair.fromSecret(spenderSecret);
      const result = await executeOwnerAddRule({
        vaultContractId,
        ownerSigner: { signerType: "ed25519", secret: ownerSecret },
        asset: "XLM",
        label: "Judge Pass",
        dailyCap: dailyCapXlm,
        spenderSignerType: "ed25519",
        spenderPublicKeyHex: bytesToHex(spenderKp.rawPublicKey()),
        policyContractId: STELLAR_CONFIG.contracts.pausableSpendingLimit,
        validUntilLedgersFromNow: 17280,
      });
      if (!result.success || !result.hash) {
        throw new Error(result.error ?? "Failed to add PausableSpendingLimit rule on-chain.");
      }

      const assignedRuleId = result.contextRuleId ?? 1;
      const burnRes = await fetch(`/api/claims/${encodeURIComponent(claimId)}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-vault-token": vaultToken,
        },
        body: JSON.stringify({
          action: "approve",
          vaultContractId,
          contextRuleId: assignedRuleId,
          policyContractId: STELLAR_CONFIG.contracts.pausableSpendingLimit,
          validUntilLedger: result.validUntilLedger,
          txHash: result.hash,
          sasCode,
        }),
      });
      if (!burnRes.ok) {
        const burnErr = (await burnRes.json().catch(() => ({}))) as { error?: string };
        throw new Error(burnErr.error ?? "Rule added on-chain, but claim approval failed.");
      }

      setRuleId(assignedRuleId);
      setApproved(true);
      setPaused(false);
      pushLog({
        tone: "ok",
        title: `Pass Approved On-Chain (Rule #${assignedRuleId})`,
        detail: `PausableSpendingLimit installed (${dailyCapXlm} XLM/day). SAS code ${sasCode} verified and invite burned.`,
        txHash: result.hash,
      });
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : "On-chain approval failed.");
    } finally {
      setBusyStep(null);
    }
  }

  async function handleSpendAmount(amount: number, title: string, key: string) {
    if (!vaultContractId || !spenderSecret || ruleId === null) return;
    setBusyStep(key);
    setErrorBanner(null);
    try {
      const parsed = parseSep7PayUri(COFFEE_SEP7_URI);
      const res = await executeSpenderTransfer({
        vaultContractId,
        contextRuleId: ruleId,
        asset: "XLM",
        destination: parsed.destination,
        amount,
        spenderSigner: { signerType: "ed25519", secret: spenderSecret },
      });
      if (!res.success || !res.hash) {
        throw new Error(res.error ?? `Spend of ${amount} XLM rejected on-chain.`);
      }
      setSpentXlm((prev) => Number((prev + amount).toFixed(2)));
      setVaultBalanceXlm((prev) => (prev === null ? null : Number((prev - amount).toFixed(2))));
      pushLog({
        tone: "ok",
        title,
        detail: `Gasless SEP-7 transfer of ${amount} XLM confirmed (0 XLM spender gas).`,
        txHash: res.hash,
      });
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : "Spend failed.");
    } finally {
      setBusyStep(null);
    }
  }

  async function handleTogglePause(nextPause: boolean) {
    if (!vaultContractId || !ownerSecret || ruleId === null) return;
    setBusyStep(nextPause ? "pause" : "unpause");
    setErrorBanner(null);
    try {
      const res = nextPause
        ? await executeOwnerPauseRule({
            vaultContractId,
            ownerSigner: { signerType: "ed25519", secret: ownerSecret },
            contextRuleId: ruleId,
            policyContractId: STELLAR_CONFIG.contracts.pausableSpendingLimit,
          })
        : await executeOwnerUnpauseRule({
            vaultContractId,
            ownerSigner: { signerType: "ed25519", secret: ownerSecret },
            contextRuleId: ruleId,
            policyContractId: STELLAR_CONFIG.contracts.pausableSpendingLimit,
          });
      if (!res.success || !res.hash) {
        throw new Error(res.error ?? `Failed to ${nextPause ? "pause" : "unpause"} rule.`);
      }
      setPaused(nextPause);
      pushLog({
        tone: nextPause ? "blocked" : "ok",
        title: nextPause ? "Pass Paused On-Chain" : "Pass Unpaused On-Chain",
        detail: nextPause
          ? `Rule #${ruleId} paused. Spent history (${spentXlm} XLM) is preserved.`
          : `Rule #${ruleId} resumed. Spent history remains ${spentXlm} XLM (not reset to 0).`,
        txHash: res.hash,
      });
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : "Pause toggle failed.");
    } finally {
      setBusyStep(null);
    }
  }

  async function runAttack1LeakedLink() {
    if (!vaultContractId || ruleId === null) return;
    setAttackState("leaked", { status: "running" });
    try {
      const rogue = Keypair.random();
      const res = await executeSpenderTransfer({
        vaultContractId,
        contextRuleId: ruleId,
        asset: "XLM",
        destination: COFFEE_MERCHANT_ADDRESS,
        amount: 1,
        spenderSigner: { signerType: "ed25519", secret: rogue.secret() },
      });
      if (!res.success) {
        const msg = res.error ?? "Rejected on-chain (0 signer weight).";
        if (res.rejectedOnChain || /rejected|auth|invalidaction|signer|3250|3251|3252/i.test(msg)) {
          setAttackState("leaked", { status: "blocked", detail: msg });
          pushLog({
            tone: "blocked",
            title: "Attack 1 Blocked (Leaked Link)",
            detail: `Unapproved key rejected on-chain: ${msg}`,
          });
        } else {
          setAttackState("leaked", {
            status: "error",
            detail: `Inconclusive (network/RPC error): ${msg}`,
          });
        }
      } else {
        setAttackState("leaked", { status: "unexpected", detail: "Unexpectedly succeeded.", txHash: res.hash });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Network/RPC error.";
      setAttackState("leaked", {
        status: "error",
        detail: `Inconclusive (network/RPC error): ${msg}`,
      });
    }
  }

  async function runAttack2SpendWhileFrozen() {
    if (!vaultContractId || !ownerSecret || !spenderSecret || ruleId === null) return;
    setAttackState("frozen", { status: "running" });
    try {
      if (!paused) {
        const pRes = await executeOwnerPauseRule({
          vaultContractId,
          ownerSigner: { signerType: "ed25519", secret: ownerSecret },
          contextRuleId: ruleId,
          policyContractId: STELLAR_CONFIG.contracts.pausableSpendingLimit,
        });
        if (!pRes.success) {
          throw new Error(pRes.error ?? "Could not pause rule first.");
        }
        setPaused(true);
        pushLog({
          tone: "blocked",
          title: "Rule Paused for Attack 2",
          detail: `PassPaused (#3250) armed on Rule #${ruleId}.`,
          txHash: pRes.hash,
        });
      }

      const res = await executeSpenderTransfer({
        vaultContractId,
        contextRuleId: ruleId,
        asset: "XLM",
        destination: COFFEE_MERCHANT_ADDRESS,
        amount: 1,
        spenderSigner: { signerType: "ed25519", secret: spenderSecret },
      });
      if (!res.success) {
        const msg = res.error ?? "Blocked by PassPaused (#3250).";
        if (res.rejectedOnChain || /rejected|auth|invalidaction|paused|3250/i.test(msg)) {
          setAttackState("frozen", { status: "blocked", detail: msg });
          pushLog({
            tone: "blocked",
            title: "Attack 2 Blocked (Spend While Frozen)",
            detail: `On-chain rejection: ${msg}. Spent remains ${spentXlm} XLM.`,
          });
        } else {
          setAttackState("frozen", {
            status: "error",
            detail: `Inconclusive (network/RPC error): ${msg}`,
          });
        }
      } else {
        setAttackState("frozen", { status: "unexpected", detail: "Unexpectedly succeeded.", txHash: res.hash });
      }
    } catch (err) {
      setAttackState("frozen", {
        status: "error",
        detail: `Inconclusive (network/RPC error): ${err instanceof Error ? err.message : "Network/RPC error."}`,
      });
    }
  }

  async function runAttack3PauseResetExploit() {
    if (!vaultContractId || !ownerSecret || !spenderSecret || ruleId === null) return;
    setAttackState("reset", { status: "running" });
    try {
      if (paused) {
        const uRes = await executeOwnerUnpauseRule({
          vaultContractId,
          ownerSigner: { signerType: "ed25519", secret: ownerSecret },
          contextRuleId: ruleId,
          policyContractId: STELLAR_CONFIG.contracts.pausableSpendingLimit,
        });
        if (!uRes.success) {
          throw new Error(uRes.error ?? "Could not unpause rule first.");
        }
        setPaused(false);
        pushLog({
          tone: "ok",
          title: "Rule Unpaused for Attack 3",
          detail: `Resumed with ${spentXlm} XLM spent preserved in rolling window.`,
          txHash: uRes.hash,
        });
      }

      const res = await executeSpenderTransfer({
        vaultContractId,
        contextRuleId: ruleId,
        asset: "XLM",
        destination: COFFEE_MERCHANT_ADDRESS,
        amount: 4,
        spenderSigner: { signerType: "ed25519", secret: spenderSecret },
      });
      if (!res.success) {
        const msg = res.error ?? "Blocked: rolling window preserved.";
        if (res.rejectedOnChain || /rejected|auth|invalidaction|limit|3221/i.test(msg)) {
          setAttackState("reset", { status: "blocked", detail: msg });
          pushLog({
            tone: "blocked",
            title: "Attack 3 Blocked (Pause-Reset Exploit)",
            detail: `4 XLM overspend rejected because ${spentXlm} XLM spent was preserved: ${msg}`,
          });
        } else {
          setAttackState("reset", {
            status: "error",
            detail: `Inconclusive (network/RPC error): ${msg}`,
          });
        }
      } else {
        setAttackState("reset", { status: "unexpected", detail: "Unexpectedly succeeded.", txHash: res.hash });
      }
    } catch (err) {
      setAttackState("reset", {
        status: "error",
        detail: `Inconclusive (network/RPC error): ${err instanceof Error ? err.message : "Network/RPC error."}`,
      });
    }
  }

  async function runAttack4PeekVaultBalance() {
    if (!vaultContractId) return;
    setAttackState("peek", { status: "running" });
    try {
      const res = await fetch(
        `/api/claims?vault=${encodeURIComponent(vaultContractId)}`,
        { cache: "no-store" }
      );
      if (res.status === 401) {
        setAttackState("peek", {
          status: "blocked",
          detail: "HTTP 401 UNAUTHORIZED: zero-trust x-vault-token required.",
        });
        pushLog({
          tone: "blocked",
          title: "Attack 4 Blocked (Peek Owner Vault)",
          detail: "Unauthenticated GET /api/claims returned HTTP 401.",
        });
      } else {
        setAttackState("peek", {
          status: "unexpected",
          detail: `Expected 401, got HTTP ${res.status}.`,
        });
      }
    } catch (err) {
      setAttackState("peek", {
        status: "error",
        detail: `Inconclusive (network error): ${err instanceof Error ? err.message : "Request failed."}`,
      });
    }
  }

  const remainingXlm = Math.max(0, Number((dailyCapXlm - spentXlm).toFixed(2)));
  const contractShort = vaultContractId
    ? `${vaultContractId.slice(0, 6)}...${vaultContractId.slice(-4)}`
    : "Pending";
  const muxedPassAddress =
    vaultContractId && ruleId !== null
      ? encodePassMuxedAddress(vaultContractId, derivePassMuxId(ruleId))
      : null;

  async function handleCap84TopUp() {
    if (!ownerSecret || !muxedPassAddress) return;
    setBusyStep("cap84");
    setErrorBanner(null);
    try {
      const res = await topUpPassViaMuxedAddress({
        senderSecret: ownerSecret,
        muxedPassAddress,
        amountXlm: 1,
      });
      if (!res.success || !res.hash) {
        throw new Error(res.error ?? "Protocol 30 CAP-84 top-up failed.");
      }
      setLastCap84Tx((prev) => ({ hash: res.hash!, count: (prev?.count ?? 0) + 1 }));
      setVaultBalanceXlm((prev) => (prev === null ? null : Number((prev + 1).toFixed(2))));
      if (vaultContractId) {
        fetch(`/api/account/state?contractId=${encodeURIComponent(vaultContractId)}`, {
          cache: "no-store",
        })
          .then((r) => (r.ok ? r.json() : null))
          .then((data: { balanceXlm?: number } | null) => {
            if (typeof data?.balanceXlm === "number") {
              setVaultBalanceXlm(Number(data.balanceXlm.toFixed(2)));
            }
          })
          .catch(() => {});
      }
      pushLog({
        tone: "ok",
        title: "Vault Funded via CAP-84 W... (+1 XLM)",
        detail: `Routed directly to muxed pass address ${muxedPassAddress.slice(0, 12)}...${muxedPassAddress.slice(-6)} with no memo.`,
        txHash: res.hash,
      });
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : "CAP-84 top-up failed.");
    } finally {
      setBusyStep(null);
    }
  }

  return (
    <main className="studio space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <Link href="/" className="transition-opacity hover:opacity-80">
          <PocketPassBrand />
        </Link>
        <div className="flex flex-wrap items-center gap-2">
          <span className="badge border border-teal-200 bg-teal-50 text-teal-900">
            <Sparkles size={13} /> Solo Judge Sandbox
          </span>
          <Link href="/" className="action secondary">
            <ArrowLeft size={15} /> Hardware Passkey Mode
          </Link>
        </div>
      </header>

      <section className="panel space-y-2">
        <h1 className="text-2xl font-extrabold tracking-tight sm:text-3xl">
          60-Second Solo Judge Demo (No Touch ID Needed)
        </h1>
        <p className="max-w-3xl text-sm leading-relaxed text-slate-600">
          Actions below submit real Stellar Testnet transactions and live server auth checks using
          ephemeral in-memory Ed25519 signers so you can verify the full Owner/Spender flow,
          non-resetting <span className="font-mono text-slate-800">PausableSpendingLimit v2</span>,
          and live attack rejections on a single screen in Incognito or Linux VMs.
        </p>
      </section>

      <StatusStrip />

      {errorBanner && (
        <div role="alert" className="flex items-start gap-2.5 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-900">
          <XCircle size={18} className="mt-0.5 shrink-0" />
          <span>{errorBanner}</span>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        {/* OWNER PANEL */}
        <section className="panel space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <p className="eyebrow text-brand">Owner (Left)</p>
              <h2 className="section-title">Vault &amp; Policy Controls</h2>
            </div>
            {vaultContractId && (
              <div className="flex flex-col items-end gap-0.5 text-right">
                <a
                  href={getExplorerContractUrl(vaultContractId)}
                  target="_blank"
                  rel="noreferrer"
                  className="text-link font-mono text-xs"
                >
                  {contractShort} <ExternalLink size={13} />
                </a>
                {vaultBalanceXlm !== null && (
                  <span className="font-mono text-[11px] font-semibold text-teal-900">
                    Vault balance: {vaultBalanceXlm} XLM
                  </span>
                )}
              </div>
            )}
          </div>

          <TactileCard
            label="Judge Pass"
            subtitle="Sandbox"
            spentUsdc={approved ? spentXlm : null}
            dailyCapUsdc={dailyCapXlm}
            assetUnit="XLM"
            tint="cobalt"
            frozen={paused}
            syncing={busyStep === "deploy" || busyStep === "approve"}
            contractShort={contractShort}
            feedback="idle"
          />

          <div className="space-y-2.5">
            <button
              type="button"
              disabled={busyStep !== null || Boolean(vaultContractId)}
              onClick={handleStep1DeployAndFund}
              className="action primary w-full justify-between"
            >
              <span>1. Deploy &amp; Fund Vault (10 XLM)</span>
              {busyStep === "deploy" ? (
                <Loader2 size={16} className="animate-spin" />
              ) : vaultContractId ? (
                <CheckCircle2 size={16} />
              ) : (
                <Wallet size={16} />
              )}
            </button>

            <button
              type="button"
              disabled={busyStep !== null || !vaultContractId || Boolean(claimId)}
              onClick={handleStep2CreateAndBindClaim}
              className="action secondary w-full justify-between"
            >
              <span>2a. Create 5 XLM Pass &amp; Generate SAS</span>
              {busyStep === "claim" ? (
                <Loader2 size={16} className="animate-spin" />
              ) : claimId ? (
                <CheckCircle2 size={16} />
              ) : (
                <KeyRound size={16} />
              )}
            </button>

            {sasCode && (
              <div className="flex items-center justify-between rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-950">
                <span className="font-medium">Owner SAS code</span>
                <span className="font-mono text-xl font-bold tracking-[0.2em]">{sasCode}</span>
              </div>
            )}

            <button
              type="button"
              disabled={busyStep !== null || !sasCode || approved}
              onClick={handleStep2ApproveOnChain}
              className="action primary w-full justify-between"
            >
              <span>2b. Approve Pass On-Chain (Pausable)</span>
              {busyStep === "approve" ? (
                <Loader2 size={16} className="animate-spin" />
              ) : approved ? (
                <CheckCircle2 size={16} />
              ) : (
                <ShieldCheck size={16} />
              )}
            </button>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={busyStep !== null || !approved || paused}
                onClick={() => handleTogglePause(true)}
                className="action secondary justify-center"
              >
                {busyStep === "pause" ? <Loader2 size={15} className="animate-spin" /> : <Pause size={15} />}
                Pause Rule
              </button>
              <button
                type="button"
                disabled={busyStep !== null || !approved || !paused}
                onClick={() => handleTogglePause(false)}
                className="action secondary justify-center"
              >
                {busyStep === "unpause" ? <Loader2 size={15} className="animate-spin" /> : <Play size={15} />}
                Unpause Rule
              </button>
            </div>

            {muxedPassAddress && (
              <div className="space-y-2 rounded-xl border border-teal-200 bg-teal-50/70 p-3 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-teal-950">Refund / Fund Vault (Protocol 30 CAP-84)</span>
                  <span className="rounded-full bg-teal-100 px-2 py-0.5 font-mono text-[10px] font-semibold text-teal-900">
                    muxId={ruleId}
                  </span>
                </div>
                <p className="truncate font-mono text-[11px] text-teal-800">{muxedPassAddress}</p>
                <p className="text-[11px] leading-relaxed text-teal-900/80">
                  Routes +1 XLM into the Owner Vault tagged to Pass #{ruleId} (no memo). Daily spending cap stays {dailyCapXlm} XLM/day.
                </p>
                <button
                  type="button"
                  disabled={busyStep !== null}
                  onClick={handleCap84TopUp}
                  className="action secondary w-full justify-center text-xs"
                >
                  {busyStep === "cap84" ? (
                    <Loader2 size={14} className="animate-spin" />
                  ) : (
                    <Sparkles size={14} />
                  )}
                  Fund / Refund Vault +1 XLM via W... (CAP-84)
                </button>
                {lastCap84Tx && (
                  <div className="flex items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-[11px] font-medium text-emerald-900">
                    <span>✓ Vault funded +1 XLM (tagged muxId={ruleId})</span>
                    <a
                      href={getExplorerTxUrl(lastCap84Tx.hash)}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex shrink-0 items-center gap-1 font-semibold text-emerald-950 underline-offset-2 hover:underline"
                    >
                      View TX <ExternalLink size={11} />
                    </a>
                  </div>
                )}
              </div>
            )}
          </div>
        </section>

        {/* SPENDER PANEL */}
        <section className="panel space-y-4">
          <div>
            <p className="eyebrow text-slate-500">Spender (Right)</p>
            <h2 className="section-title">Gasless Checkout &amp; SAS View</h2>
          </div>

          <div className="rounded-xl border border-line bg-slate-50/80 p-4 text-sm">
            <div className="flex items-center justify-between">
              <span className="text-slate-600">Status</span>
              <span className={`font-semibold ${paused ? "text-rose-700" : approved ? "text-emerald-700" : "text-slate-500"}`}>
                {paused ? "Paused on-chain (#3250)" : approved ? "Active (0 XLM gas)" : "Waiting for approval"}
              </span>
            </div>
            <div className="mt-2 flex items-center justify-between">
              <span className="text-slate-600">Spent / Daily Cap</span>
              <span className="font-mono font-semibold text-slate-900">
                {spentXlm} / {dailyCapXlm} XLM
              </span>
            </div>
            <div className="mt-2 flex items-center justify-between">
              <span className="text-slate-600">Remaining Today</span>
              <span className="font-mono font-semibold text-brand">{remainingXlm} XLM</span>
            </div>
          </div>

          {sasCode && (
            <div className="flex items-center justify-between rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-950">
              <span className="font-medium">Spender SAS code</span>
              <span className="font-mono text-xl font-bold tracking-[0.2em]">{sasCode}</span>
            </div>
          )}

          <div className="space-y-2.5">
            <button
              type="button"
              disabled={busyStep !== null || !approved || paused || remainingXlm < 2}
              onClick={() => handleSpendAmount(2, "Coffee Shop SEP-7 Paid (2 XLM)", "coffee")}
              className="action primary w-full justify-between"
            >
              <span className="inline-flex items-center gap-2">
                <Coffee size={16} /> 3. Scan Coffee Shop SEP-7 QR (2 XLM)
              </span>
              {busyStep === "coffee" ? <Loader2 size={16} className="animate-spin" /> : <Send size={16} />}
            </button>

            <button
              type="button"
              disabled={busyStep !== null || !approved || paused || remainingXlm < 3}
              onClick={() => handleSpendAmount(3, "Remaining 3 XLM Spent (Exact Cap)", "remaining")}
              className="action secondary w-full justify-between"
            >
              <span>5. Spend Remaining 3 XLM (Cap Proof)</span>
              {busyStep === "remaining" ? <Loader2 size={16} className="animate-spin" /> : <Send size={16} />}
            </button>
          </div>

          <p className="rounded-xl border border-dashed border-line p-3 font-mono text-[11px] break-all text-slate-500">
            {COFFEE_SEP7_URI}
          </p>
        </section>
      </div>

      {/* ATTACK LAB */}
      <details open className="panel space-y-4">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldAlert size={18} className="text-rose-700" />
            <h2 className="section-title">Red-Team This Pass (Live On-Chain Attack Lab)</h2>
          </div>
          <span className="text-xs font-medium text-slate-500">4 live checks</span>
        </summary>

        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          {[
            {
              key: "leaked",
              title: "Attack 1: Steal Invite Link",
              desc: "Try spending with an unapproved rogue Ed25519 key.",
              run: runAttack1LeakedLink,
              disabled: !approved,
            },
            {
              key: "frozen",
              title: "Attack 2: Spend While Frozen",
              desc: "Pause rule on-chain, then try spending 1 XLM.",
              run: runAttack2SpendWhileFrozen,
              disabled: !approved,
            },
            {
              key: "reset",
              title: "Attack 3: Pause-Reset Exploit",
              desc: "Unpause rule, then try spending 4 XLM (exceeds remaining).",
              run: runAttack3PauseResetExploit,
              disabled: !approved || spentXlm < 2,
            },
            {
              key: "peek",
              title: "Attack 4: Peek Owner Vault Balance",
              desc: "Query GET /api/claims without x-vault-token.",
              run: runAttack4PeekVaultBalance,
              disabled: !vaultContractId,
            },
          ].map((item) => {
            const state = attacks[item.key];
            return (
              <div key={item.key} className="flex flex-col justify-between gap-3 rounded-2xl border border-line bg-slate-50/60 p-4">
                <div>
                  <h3 className="text-sm font-bold text-slate-900">{item.title}</h3>
                  <p className="mt-1 text-xs leading-relaxed text-slate-600">{item.desc}</p>
                </div>
                <div className="space-y-2">
                  <button
                    type="button"
                    disabled={item.disabled || state.status === "running"}
                    onClick={item.run}
                    className="action w-full justify-center border border-rose-200 bg-rose-50 text-xs text-rose-900 hover:bg-rose-100"
                  >
                    {state.status === "running" ? (
                      <Loader2 size={14} className="animate-spin" />
                    ) : (
                      <Lock size={14} />
                    )}
                    {state.status === "blocked" ? "Re-run Attack (Blocked)" : "Run Attack"}
                  </button>
                  {state.status !== "idle" && state.detail && (
                    <p
                      role="status"
                      aria-live="polite"
                      className={`rounded-lg px-2.5 py-1.5 text-xs leading-relaxed font-medium ${
                        state.status === "blocked"
                          ? "bg-emerald-50 text-emerald-900"
                          : state.status === "error"
                            ? "bg-rose-50 text-rose-900"
                            : "bg-amber-50 text-amber-900"
                      }`}
                    >
                      {state.status === "blocked" ? "BLOCKED: " : ""}
                      {state.detail}
                    </p>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </details>

      {/* LIVE TX PROOF LOG */}
      <section className="panel space-y-3" aria-live="polite">
        <h2 className="section-title">Live Testnet Proof Log</h2>
        {logs.length === 0 ? (
          <p className="text-sm text-slate-500">Click Step 1 above to deploy your sandbox vault on Stellar Testnet.</p>
        ) : (
          <ul className="divide-y divide-line">
            {logs.map((entry) => (
              <li key={entry.id} className="flex flex-wrap items-start justify-between gap-2 py-3 text-sm">
                <div className="space-y-0.5">
                  <p className="font-semibold text-slate-900">
                    {entry.tone === "ok" ? "✓ " : entry.tone === "blocked" ? "⊗ " : "• "}
                    {entry.title}
                  </p>
                  <p className="text-xs text-slate-600">{entry.detail}</p>
                </div>
                {entry.txHash && (
                  <a
                    href={getExplorerTxUrl(entry.txHash)}
                    target="_blank"
                    rel="noreferrer"
                    className="text-link shrink-0 text-xs"
                  >
                    Stellar Expert <ExternalLink size={12} />
                  </a>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
