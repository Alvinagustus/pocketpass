"use client";

import { Suspense, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Keypair } from "@stellar/stellar-sdk";
import {
  Copy,
  ExternalLink,
  Loader2,
  Plus,
  RefreshCw,
  Send,
  Shield,
  ShieldAlert,
  Sparkles,
  Wallet,
} from "lucide-react";
import { TactileCard } from "@/components/TactileCard";
import { ApprovalBanner } from "@/components/ApprovalBanner";
import { PolicyControls } from "@/components/PolicyControls";
import { ActivityLog, type ActivityEntry } from "@/components/ActivityLog";
import { isValidStellarDestination } from "@/lib/policies";
import { parseSep7PayUri } from "@/lib/sep7";
import {
  executeOwnerAddRule,
  executeOwnerRemoveRule,
  executeSpenderTransfer,
  fundVaultFromOwnerFriendbot,
  type LocalSignerConfig,
} from "@/lib/soroban-browser";
import { registerPocketPasskey } from "@/lib/webauthn-p256";
import {
  STELLAR_CONFIG,
  getAssetConfig,
  getExplorerContractUrl,
  getExplorerTxUrl,
  type AssetCode,
} from "@/lib/stellar-config";
import type { ClaimRecord } from "@/lib/claims";

type ActiveTab = "owner" | "spender";

interface OwnerVault {
  contractId: string;
  signerType?: "webauthn" | "ed25519";
  ownerSecret?: string;
  ownerPublicKey?: string;
  ownerPublicKeyHex: string;
  credentialId?: string;
  vaultToken: string;
  deployTxHash?: string;
}

function getOwnerSignerConfig(vault: OwnerVault): LocalSignerConfig {
  if (vault.signerType === "webauthn" && vault.credentialId) {
    return {
      signerType: "webauthn",
      publicKeyHex: vault.ownerPublicKeyHex,
      credentialId: vault.credentialId,
    };
  }
  if (!vault.ownerSecret) {
    throw new Error("Owner signer credentials are missing.");
  }
  return { signerType: "ed25519", secret: vault.ownerSecret };
}

function getSpenderSignerConfig(key: StoredSpenderKey): LocalSignerConfig {
  if (key.signerType === "webauthn" && key.credentialId) {
    return {
      signerType: "webauthn",
      publicKeyHex: key.publicKeyHex,
      credentialId: key.credentialId,
    };
  }
  if (!key.secret) {
    throw new Error("Spender signer credentials are missing.");
  }
  return { signerType: "ed25519", secret: key.secret };
}

function generateVaultToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

interface StoredSpenderKey {
  signerType: "webauthn" | "ed25519";
  secret?: string;
  publicKey?: string;
  publicKeyHex: string;
  credentialId?: string;
  deviceLabel?: string;
}

interface LiveChainState {
  contractId: string;
  ruleId: number;
  ruleActive: boolean;
  ruleName: string | null;
  contextRulesCount: number;
  latestLedger: number;
  balanceXlm: number;
  balanceUsdc: number;
  spendingLimit: number;
  spent: number;
  remaining: number;
  periodLedgers: number;
}

const OWNER_STORAGE_KEY = "pocketpass:owner-vault";
const DEFAULT_RECIPIENT = "";

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function readSpenderKey(claimId: string): StoredSpenderKey | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(`pocketpass:spender:${claimId}`);
    return raw ? (JSON.parse(raw) as StoredSpenderKey) : null;
  } catch {
    return null;
  }
}

function listLocalClaimTokens(): Array<{ id: string; token: string }> {
  if (typeof window === "undefined") return [];
  const prefix = "pocketpass:claimtoken:";
  const results: Array<{ id: string; token: string }> = [];
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (key && key.startsWith(prefix)) {
      const token = localStorage.getItem(key);
      if (token) results.push({ id: key.slice(prefix.length), token });
    }
  }
  return results;
}

function CardStudioInner() {
  const searchParams = useSearchParams();
  const [tab, setTab] = useState<ActiveTab>("owner");
  const [ownerVault, setOwnerVault] = useState<OwnerVault | null>(null);
  const [deployingVault, setDeployingVault] = useState(false);
  const [fundingVault, setFundingVault] = useState(false);

  const [claims, setClaims] = useState<ClaimRecord[]>([]);
  const [selectedPassId, setSelectedPassId] = useState<string | null>(null);
  const [busyClaimId, setBusyClaimId] = useState<string | null>(null);
  const [freezeBusy, setFreezeBusy] = useState(false);

  const [newPassOpen, setNewPassOpen] = useState(false);
  const [newPassAsset, setNewPassAsset] = useState<AssetCode>("XLM");
  const [newPassLabel, setNewPassLabel] = useState("Travel Phone");
  const [newPassCap, setNewPassCap] = useState(3);
  const [latestInvite, setLatestInvite] = useState<{ id: string; url: string } | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const [liveChain, setLiveChain] = useState<LiveChainState | null>(null);
  const [loadingChain, setLoadingChain] = useState(false);
  const [chainError, setChainError] = useState<string | null>(null);

  const [destination, setDestination] = useState<string>(DEFAULT_RECIPIENT);
  const [amountInput, setAmountInput] = useState("0.5");
  const [sep7Input, setSep7Input] = useState("");
  const [notice, setNotice] = useState<{ tone: "info" | "error"; text: string } | null>(null);
  const [spendBusy, setSpendBusy] = useState(false);
  const [feedback, setFeedback] = useState<"idle" | "approved" | "rejected">("idle");
  const [entries, setEntries] = useState<ActivityEntry[]>([]);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(OWNER_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as OwnerVault;
        if (!parsed.vaultToken) {
          parsed.vaultToken = generateVaultToken();
          localStorage.setItem(OWNER_STORAGE_KEY, JSON.stringify(parsed));
        }
        setOwnerVault(parsed);
      }
    } catch {
      // Ignore invalid local storage
    }
    const qTab = searchParams.get("tab");
    const qPass = searchParams.get("pass");
    if (qTab === "spender") setTab("spender");
    if (qPass) setSelectedPassId(qPass);
  }, [searchParams]);

  const loadClaims = useCallback(async () => {
    const merged = new Map<string, ClaimRecord>();

    // 1. Owner passes (authenticated by x-vault-token)
    if (ownerVault?.contractId && ownerVault?.vaultToken) {
      try {
        const res = await fetch(
          `/api/claims?vault=${encodeURIComponent(ownerVault.contractId)}`,
          {
            cache: "no-store",
            headers: { "x-vault-token": ownerVault.vaultToken },
          }
        );
        if (res.ok) {
          const data = (await res.json()) as { claims?: ClaimRecord[] };
          if (Array.isArray(data.claims)) {
            for (const c of data.claims) merged.set(c.id, c);
          }
        }
      } catch {
        // Ignore transient poll errors
      }
    }

    // 2. Spender passes claimed on THIS device (authenticated by per-claim x-claim-token)
    const localTokens = listLocalClaimTokens();
    if (localTokens.length > 0) {
      await Promise.all(
        localTokens.map(async ({ id, token }) => {
          if (merged.has(id)) return;
          try {
            const res = await fetch(`/api/claims/${encodeURIComponent(id)}`, {
              cache: "no-store",
              headers: { "x-claim-token": token },
            });
            if (!res.ok) return;
            const data = (await res.json()) as { claim?: ClaimRecord };
            if (data.claim) merged.set(data.claim.id, data.claim);
          } catch {
            // Ignore transient poll errors
          }
        })
      );
    }

    const combined = Array.from(merged.values()).sort((a, b) => b.createdAt - a.createdAt);
    setClaims(combined);
  }, [ownerVault]);

  useEffect(() => {
    loadClaims();
    const timer = setInterval(loadClaims, 4000);
    return () => clearInterval(timer);
  }, [loadClaims]);

  const approvedPasses = claims.filter((c) => c.status === "APPROVED");
  const ownerPasses = ownerVault
    ? approvedPasses.filter((p) => p.vaultContractId === ownerVault.contractId)
    : [];
  const spenderPasses = approvedPasses.filter((p) => readSpenderKey(p.id) !== null);
  const visiblePasses = tab === "owner" ? ownerPasses : spenderPasses;
  const selectedPass =
    visiblePasses.find((p) => p.id === selectedPassId) ?? visiblePasses[0] ?? null;

  const activeContractId =
    tab === "owner"
      ? (ownerVault?.contractId ?? "")
      : (selectedPass?.vaultContractId ?? "");
  const activeRuleId = selectedPass?.contextRuleId ?? 0;
  const activeAsset: AssetCode = selectedPass?.asset ?? "XLM";

  const loadLiveChainState = useCallback(async () => {
    if (!activeContractId) return;
    setLoadingChain(true);
    setChainError(null);
    try {
      const qs = new URLSearchParams({
        contractId: activeContractId,
        ruleId: String(activeRuleId),
        asset: activeAsset,
      });
      const res = await fetch(`/api/account/state?${qs.toString()}`, { cache: "no-store" });
      const data = (await res.json()) as LiveChainState & {
        success?: boolean;
        error?: string;
      };
      if (!res.ok || !data.success) {
        setChainError(data.error ?? "Failed to read on-chain state.");
        return;
      }
      setLiveChain(data);
    } catch {
      setChainError("Could not reach Stellar Testnet RPC.");
    } finally {
      setLoadingChain(false);
    }
  }, [activeContractId, activeRuleId, activeAsset]);

  useEffect(() => {
    loadLiveChainState();
  }, [loadLiveChainState]);

  function triggerFeedback(state: "approved" | "rejected") {
    setFeedback(state);
    setTimeout(() => setFeedback("idle"), 900);
  }

  function appendLog(entry: Omit<ActivityEntry, "id" | "timestamp">) {
    const timestamp = new Date().toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    setEntries((prev) => [{ ...entry, id: crypto.randomUUID(), timestamp }, ...prev]);
  }

  function copyText(text: string, tag: string) {
    navigator.clipboard?.writeText(text);
    setCopiedKey(tag);
    setTimeout(() => setCopiedKey(null), 1500);
  }

  async function handleDeployOwnerVault() {
    setDeployingVault(true);
    setNotice(null);
    try {
      const supportsWebAuthn =
        typeof window !== "undefined" && "PublicKeyCredential" in window;

      let signerType: "webauthn" | "ed25519" = "ed25519";
      let ownerPublicKeyHex = "";
      let credentialId: string | undefined;
      let ownerSecret: string | undefined;
      let ownerPublicKey: string | undefined;

      if (supportsWebAuthn) {
        const reg = await registerPocketPasskey({
          userName: `owner-${Date.now().toString(36)}`,
          displayName: "PocketPass Owner Vault",
        });
        signerType = "webauthn";
        ownerPublicKeyHex = reg.publicKeyHex;
        credentialId = reg.credentialId;
      } else {
        const kp = Keypair.random();
        ownerPublicKeyHex = bytesToHex(kp.rawPublicKey());
        ownerSecret = kp.secret();
        ownerPublicKey = kp.publicKey();
      }

      const res = await fetch("/api/account/deploy", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ownerPublicKeyHex,
          signerType,
          credentialId,
        }),
      });
      const data = (await res.json()) as {
        success?: boolean;
        contractId?: string;
        deployTxHash?: string;
        error?: string;
      };
      if (!res.ok || !data.success || !data.contractId) {
        setNotice({ tone: "error", text: data.error ?? "Vault deployment failed." });
        return;
      }

      const vault: OwnerVault = {
        contractId: data.contractId,
        signerType,
        ownerSecret,
        ownerPublicKey,
        ownerPublicKeyHex,
        credentialId,
        vaultToken: generateVaultToken(),
        deployTxHash: data.deployTxHash,
      };
      localStorage.setItem(OWNER_STORAGE_KEY, JSON.stringify(vault));
      setOwnerVault(vault);
      appendLog({
        status: "approved",
        title: "Vault Created",
        amountUsdc: 0,
        assetUnit: "XLM",
        destination: vault.contractId,
        detail:
          signerType === "webauthn"
            ? "Smart Account secured by your hardware Passkey (no private key stored in browser)."
            : "Smart Account deployed on Stellar Testnet. Click Fund 10 XLM (Friendbot) to load balance.",
        txHash: data.deployTxHash,
      });
      setNotice({
        tone: "info",
        text: `Owner Vault deployed (${vault.contractId.slice(0, 6)}...${vault.contractId.slice(-4)}) secured with ${signerType === "webauthn" ? "WebAuthn Passkey" : "Ed25519 key"}. Use "Fund 10 XLM (Friendbot)" to fund it.`,
      });
      await loadLiveChainState();
    } catch (err) {
      setNotice({
        tone: "error",
        text: err instanceof Error ? err.message : "Network error deploying vault.",
      });
    } finally {
      setDeployingVault(false);
    }
  }

  async function handleFundVaultWithFriendbot() {
    if (!ownerVault) return;
    setFundingVault(true);
    setNotice(null);
    try {
      // Ephemeral in-memory keypair for Friendbot funding only (never persisted to localStorage)
      const fundingSecret = ownerVault.ownerSecret ?? Keypair.random().secret();
      const res = await fundVaultFromOwnerFriendbot({
        ownerSecret: fundingSecret,
        vaultContractId: ownerVault.contractId,
        amountXlm: 10,
      });
      if (!res.success || !res.hash) {
        setNotice({ tone: "error", text: res.error ?? "Friendbot funding failed." });
        return;
      }
      appendLog({
        status: "approved",
        title: "Vault Funded · Friendbot",
        amountUsdc: 10,
        assetUnit: "XLM",
        destination: ownerVault.contractId,
        detail: "Funded from your own Stellar Testnet wallet (Friendbot).",
        txHash: res.hash,
      });
      setNotice({ tone: "info", text: "Added 10 XLM from SDF Friendbot to your Vault." });
      await loadLiveChainState();
    } finally {
      setFundingVault(false);
    }
  }

  async function handleCreateInvite() {
    setNotice(null);
    if (!ownerVault) {
      setNotice({ tone: "error", text: "Create your Owner Vault first before issuing passes." });
      return;
    }
    const trimmedLabel = newPassLabel.trim().slice(0, STELLAR_CONFIG.defaults.maxRuleNameLength);
    if (!trimmedLabel) {
      setNotice({ tone: "error", text: "Pass label is required (max 20 characters)." });
      return;
    }
    try {
      const res = await fetch("/api/claims", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-vault-token": ownerVault.vaultToken,
        },
        body: JSON.stringify({
          vaultContractId: ownerVault.contractId,
          label: trimmedLabel,
          asset: newPassAsset,
          dailyCapUsdc: newPassCap,
          validUntilLedgersFromNow: STELLAR_CONFIG.defaults.ledgersPerDay,
        }),
      });
      const data = (await res.json()) as { id?: string; url?: string; error?: string };
      if (!res.ok || !data.id) {
        setNotice({ tone: "error", text: data.error ?? "Failed to create invite." });
        return;
      }
      setLatestInvite({ id: data.id, url: data.url ?? `/pass/${data.id}` });
      await loadClaims();
    } catch {
      setNotice({ tone: "error", text: "Network error creating pass invite." });
    }
  }

  async function handleApproveClaimOnChain(claim: ClaimRecord) {
    setNotice(null);
    if (!ownerVault) {
      setNotice({
        tone: "error",
        text: "Create or connect your Owner Vault first before approving this pass.",
      });
      return;
    }
    if (!claim.publicKey) {
      setNotice({ tone: "error", text: "Recipient has not submitted a public key yet." });
      return;
    }

    setBusyClaimId(claim.id);
    try {
      const result = await executeOwnerAddRule({
        vaultContractId: ownerVault.contractId,
        ownerSigner: getOwnerSignerConfig(ownerVault),
        asset: claim.asset ?? "XLM",
        label: claim.label,
        dailyCap: claim.dailyCapUsdc,
        spenderSignerType: claim.signerType ?? "ed25519",
        spenderPublicKeyHex: claim.publicKey,
        spenderCredentialId: claim.credentialId,
      });

      if (!result.success || !result.hash) {
        triggerFeedback("rejected");
        setNotice({
          tone: "error",
          text: result.error ?? "Pass approval was rejected on-chain.",
        });
        return;
      }

      let ruleId = result.contextRuleId;
      if (ruleId === undefined) {
        const stateRes = await fetch(
          `/api/account/state?contractId=${encodeURIComponent(ownerVault.contractId)}`,
          { cache: "no-store" }
        );
        const stateData = (await stateRes.json()) as { contextRulesCount?: number };
        ruleId = Math.max(1, (stateData.contextRulesCount ?? 2) - 1);
      }

      const burnRes = await fetch(`/api/claims/${encodeURIComponent(claim.id)}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-vault-token": ownerVault.vaultToken,
        },
        body: JSON.stringify({
          action: "approve",
          vaultContractId: ownerVault.contractId,
          contextRuleId: ruleId,
          txHash: result.hash,
        }),
      });
      if (!burnRes.ok) {
        setNotice({
          tone: "error",
          text: `Rule #${ruleId} added on-chain (${result.hash}), but failed to update claim record.`,
        });
        return;
      }

      setSelectedPassId(claim.id);
      setNewPassOpen(false);
      setLatestInvite(null);
      triggerFeedback("approved");
      appendLog({
        status: "approved",
        title: `Pass Approved · ${claim.label}`,
        amountUsdc: claim.dailyCapUsdc,
        assetUnit: claim.asset ?? "XLM",
        destination: ownerVault.contractId,
        detail: `Daily limit ${claim.dailyCapUsdc} ${claim.asset ?? "XLM"}/day activated on-chain. Invite link closed.`,
        txHash: result.hash,
      });
      setNotice({
        tone: "info",
        text: `Pass "${claim.label}" approved on-chain. Invite link closed.`,
      });
      await loadClaims();
      await loadLiveChainState();
    } catch (err) {
      triggerFeedback("rejected");
      setNotice({
        tone: "error",
        text: err instanceof Error ? err.message : "Failed to approve claim on-chain.",
      });
    } finally {
      setBusyClaimId(null);
    }
  }

  async function handleRejectClaim(claim: ClaimRecord) {
    if (!ownerVault) return;
    setBusyClaimId(claim.id);
    try {
      await fetch(`/api/claims/${encodeURIComponent(claim.id)}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-vault-token": ownerVault.vaultToken,
        },
        body: JSON.stringify({ action: "reject" }),
      });
      await loadClaims();
    } finally {
      setBusyClaimId(null);
    }
  }

  async function handleFreezePassOnChain() {
    if (!ownerVault || !selectedPass || selectedPass.contextRuleId === undefined) return;
    setFreezeBusy(true);
    setNotice(null);
    try {
      const res = await executeOwnerRemoveRule({
        vaultContractId: ownerVault.contractId,
        ownerSigner: getOwnerSignerConfig(ownerVault),
        contextRuleId: selectedPass.contextRuleId,
      });
      if (!res.success || !res.hash) {
        triggerFeedback("rejected");
        setNotice({ tone: "error", text: res.error ?? "Failed to freeze pass on-chain." });
        return;
      }

      await fetch(`/api/claims/${encodeURIComponent(selectedPass.id)}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-vault-token": ownerVault.vaultToken,
        },
        body: JSON.stringify({ action: "freeze", txHash: res.hash }),
      });

      triggerFeedback("rejected");
      appendLog({
        status: "rejected",
        title: `Pass Frozen · ${selectedPass.label}`,
        amountUsdc: selectedPass.dailyCapUsdc,
        assetUnit: selectedPass.asset ?? "XLM",
        destination: ownerVault.contractId,
        detail: "Spending paused on-chain. You can unfreeze it anytime.",
        txHash: res.hash,
      });
      setNotice({
        tone: "info",
        text: `Pass "${selectedPass.label}" frozen on-chain.`,
      });
      await loadClaims();
      await loadLiveChainState();
    } finally {
      setFreezeBusy(false);
    }
  }

  async function handleUnfreezePassOnChain() {
    if (!ownerVault || !selectedPass || !selectedPass.publicKey) return;
    setFreezeBusy(true);
    setNotice(null);
    try {
      const result = await executeOwnerAddRule({
        vaultContractId: ownerVault.contractId,
        ownerSigner: getOwnerSignerConfig(ownerVault),
        asset: selectedPass.asset ?? "XLM",
        label: selectedPass.label,
        dailyCap: selectedPass.dailyCapUsdc,
        spenderSignerType: selectedPass.signerType ?? "ed25519",
        spenderPublicKeyHex: selectedPass.publicKey,
        spenderCredentialId: selectedPass.credentialId,
      });
      if (!result.success || !result.hash) {
        triggerFeedback("rejected");
        setNotice({ tone: "error", text: result.error ?? "Failed to unfreeze pass on-chain." });
        return;
      }

      let ruleId = result.contextRuleId;
      if (ruleId === undefined) {
        const stateRes = await fetch(
          `/api/account/state?contractId=${encodeURIComponent(ownerVault.contractId)}`,
          { cache: "no-store" }
        );
        const stateData = (await stateRes.json()) as { contextRulesCount?: number };
        ruleId = Math.max(1, (stateData.contextRulesCount ?? 2) - 1);
      }

      await fetch(`/api/claims/${encodeURIComponent(selectedPass.id)}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-vault-token": ownerVault.vaultToken,
        },
        body: JSON.stringify({
          action: "unfreeze",
          contextRuleId: ruleId,
          txHash: result.hash,
        }),
      });

      triggerFeedback("approved");
      appendLog({
        status: "approved",
        title: `Pass Unfrozen · ${selectedPass.label}`,
        amountUsdc: selectedPass.dailyCapUsdc,
        assetUnit: selectedPass.asset ?? "XLM",
        destination: ownerVault.contractId,
        detail: `Spending re-enabled (${selectedPass.dailyCapUsdc} ${selectedPass.asset ?? "XLM"}/day) on-chain.`,
        txHash: result.hash,
      });
      setNotice({
        tone: "info",
        text: `Pass "${selectedPass.label}" unfrozen on-chain.`,
      });
      await loadClaims();
      await loadLiveChainState();
    } catch (err) {
      triggerFeedback("rejected");
      setNotice({
        tone: "error",
        text: err instanceof Error ? err.message : "Failed to unfreeze pass on-chain.",
      });
    } finally {
      setFreezeBusy(false);
    }
  }

  async function handleSpenderSend(amount: number) {
    setNotice(null);
    if (!selectedPass || !selectedPass.vaultContractId || selectedPass.contextRuleId === undefined) {
      setNotice({ tone: "error", text: "Select an approved on-chain pass first." });
      return;
    }
    const localKey = readSpenderKey(selectedPass.id);
    if (
      !localKey ||
      (localKey.signerType === "ed25519" && !localKey.secret) ||
      (localKey.signerType === "webauthn" && !localKey.credentialId)
    ) {
      setNotice({
        tone: "error",
        text: "This browser does not hold the Passkey or signing key for this pass. Open the invite link /pass/[id] in the device that claimed it.",
      });
      return;
    }
    if (!isValidStellarDestination(destination)) {
      setNotice({ tone: "error", text: "Destination must be a valid Stellar G... or C... address." });
      return;
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      setNotice({ tone: "error", text: "Amount must be greater than zero." });
      return;
    }

    setSpendBusy(true);
    try {
      const result = await executeSpenderTransfer({
        vaultContractId: selectedPass.vaultContractId,
        contextRuleId: selectedPass.contextRuleId,
        asset: selectedPass.asset ?? "XLM",
        destination,
        amount,
        spenderSigner: getSpenderSignerConfig(localKey),
      });

      if (!result.success) {
        triggerFeedback("rejected");
        appendLog({
          status: "rejected",
          amountUsdc: amount,
          assetUnit: selectedPass.asset ?? "XLM",
          destination,
          detail: result.rejectedOnChain
            ? "Blocked by on-chain spending limit or frozen pass."
            : result.error ?? "Transfer failed.",
        });
        return;
      }

      triggerFeedback("approved");
      appendLog({
        status: "approved",
        amountUsdc: amount,
        assetUnit: selectedPass.asset ?? "XLM",
        destination,
        detail: `Signed by recipient key in browser, confirmed ledger #${result.ledger ?? "latest"} (0 XLM spender gas).`,
        txHash: result.hash,
      });
      await loadLiveChainState();
    } catch (err) {
      triggerFeedback("rejected");
      setNotice({
        tone: "error",
        text: err instanceof Error ? err.message : "Transfer failed.",
      });
    } finally {
      setSpendBusy(false);
    }
  }

  function handleApplySep7() {
    try {
      const parsed = parseSep7PayUri(sep7Input);
      setDestination(parsed.destination);
      if (parsed.amount) setAmountInput(parsed.amount);
      setNotice({ tone: "info", text: `Loaded SEP-7 payment${parsed.memo ? ` (${parsed.memo})` : ""}.` });
    } catch (err) {
      setNotice({ tone: "error", text: err instanceof Error ? err.message : "Invalid SEP-7 URI." });
    }
  }

  const assetCfg = getAssetConfig(activeAsset);
  const contractShort = activeContractId
    ? `${activeContractId.slice(0, 6)}...${activeContractId.slice(-4)}`
    : "No Vault";
  const dailyCap = selectedPass?.dailyCapUsdc ?? liveChain?.spendingLimit ?? 0;
  const spentOnChain = liveChain?.spent ?? 0;
  const vaultBalance =
    activeAsset === "USDC" ? (liveChain?.balanceUsdc ?? 0) : (liveChain?.balanceXlm ?? 0);
  const overLimitAmount = Number(((dailyCap || 1) + 1).toFixed(2));
  const selectedSpenderKey = selectedPass ? readSpenderKey(selectedPass.id) : null;
  const canFreezeSelected = Boolean(
    ownerVault &&
      selectedPass &&
      selectedPass.vaultContractId === ownerVault.contractId &&
      selectedPass.contextRuleId !== undefined
  );

  const auditSnapshot = {
    vaultContractId: activeContractId || null,
    contextRuleId: selectedPass?.contextRuleId ?? null,
    contextType: `CallContract(${activeAsset}_SAC)`,
    targetContract: assetCfg.sac,
    policyContract: STELLAR_CONFIG.contracts.spendingLimit,
    label: selectedPass?.label ?? "None",
    dailyCap,
    asset: activeAsset,
    ruleActiveOnChain: liveChain?.ruleActive ?? false,
    signerType: selectedPass?.signerType ?? null,
    keyFingerprint: selectedPass?.keyFingerprint ?? null,
    approvalTxHash: selectedPass?.txHash ?? null,
    freezeTxHash: selectedPass?.freezeTxHash ?? null,
    authDigestScheme: "protocol-27-preimage-v1",
  };

  return (
    <main className="mx-auto min-h-screen max-w-5xl px-4 py-8 sm:px-6 lg:py-10">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-[#ddd9cf] pb-5">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#111318] text-white">
            <Shield className="h-5 w-5 text-teal-400" />
          </div>
          <div>
            <h1 className="text-xl font-bold tracking-tight text-slate-900">PocketPass</h1>
            <p className="text-xs text-slate-600">
              Non-custodial XLM &amp; USDC spending passes on Stellar Testnet (OZ v0.8.0)
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {!ownerVault ? (
            <button
              type="button"
              disabled={deployingVault}
              onClick={handleDeployOwnerVault}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-teal-700 px-4 py-2 text-sm font-semibold text-white transition hover:bg-teal-800 disabled:opacity-50"
            >
              {deployingVault ? <Loader2 className="h-4 w-4 animate-spin" /> : <Wallet className="h-4 w-4" />}
              {deployingVault ? "Deploying Vault..." : "Create Owner Vault"}
            </button>
          ) : (
            <a
              href={getExplorerContractUrl(ownerVault.contractId)}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 rounded-xl border border-[#ddd9cf] bg-white px-3 py-2 text-xs font-medium text-slate-700 transition hover:bg-slate-50"
            >
              Vault {ownerVault.contractId.slice(0, 6)}...{ownerVault.contractId.slice(-4)}{" "}
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          )}
          {ownerVault && (
            <button
              type="button"
              onClick={() => {
                setNewPassOpen((v) => !v);
                setLatestInvite(null);
              }}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-[#111318] px-4 py-2 text-sm font-semibold text-white transition hover:bg-slate-800"
            >
              <Plus className="h-4 w-4" /> New Pass Invite
            </button>
          )}
        </div>
      </header>

      {ownerVault && (
        <section className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#ddd9cf] bg-white px-4 py-3 text-xs">
          <div className="flex flex-wrap items-center gap-4">
            <span className="font-semibold text-slate-800">
              XLM: <span className="font-mono">{liveChain?.balanceXlm ?? 0}</span>
            </span>
            <span className="font-semibold text-slate-800">
              USDC: <span className="font-mono">{liveChain?.balanceUsdc ?? 0}</span>
            </span>
            <button
              type="button"
              onClick={() => copyText(ownerVault.contractId, "vault")}
              className="inline-flex cursor-pointer items-center gap-1 text-slate-600 hover:text-slate-900"
            >
              <Copy className="h-3.5 w-3.5" />
              {copiedKey === "vault" ? "Copied Vault C..." : "Copy Vault Address"}
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={fundingVault}
              onClick={handleFundVaultWithFriendbot}
              className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-teal-700 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
            >
              {fundingVault ? <Loader2 className="h-3 w-3 animate-spin" /> : null}
              {fundingVault ? "Funding..." : "Fund 10 XLM (Friendbot)"}
            </button>
            <a
              href={STELLAR_CONFIG.circleFaucetUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 font-medium text-teal-700 underline hover:text-teal-900"
            >
              Get Testnet USDC <ExternalLink className="h-3 w-3" />
            </a>
            <button
              type="button"
              onClick={loadLiveChainState}
              disabled={loadingChain}
              className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[#ddd9cf] px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              <RefreshCw className={`h-3 w-3 ${loadingChain ? "animate-spin" : ""}`} /> Sync
            </button>
          </div>
        </section>
      )}

      {notice && (
        <div
          className={`mt-4 rounded-xl border px-4 py-3 text-xs font-medium ${
            notice.tone === "error"
              ? "border-rose-200 bg-rose-50 text-rose-800"
              : "border-teal-200 bg-teal-50 text-teal-900"
          }`}
        >
          {notice.text}
        </div>
      )}

      {newPassOpen && (
        <section className="mt-5 rounded-2xl border border-[#ddd9cf] bg-white p-5 shadow-xs">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="grid flex-1 gap-3 sm:grid-cols-3">
              <div>
                <label className="text-xs font-medium text-slate-600">Asset</label>
                <div className="mt-1 inline-flex w-full rounded-xl border border-[#ddd9cf] bg-[#f5f4f0] p-1">
                  {(["XLM", "USDC"] as const).map((code) => (
                    <button
                      key={code}
                      type="button"
                      onClick={() => setNewPassAsset(code)}
                      className={`flex-1 cursor-pointer rounded-lg py-1.5 text-xs font-semibold transition ${
                        newPassAsset === code ? "bg-white text-slate-900 shadow-xs" : "text-slate-600"
                      }`}
                    >
                      {code}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <label className="text-xs font-medium text-slate-600">
                  Pass label ({newPassLabel.length}/{STELLAR_CONFIG.defaults.maxRuleNameLength})
                </label>
                <input
                  value={newPassLabel}
                  maxLength={STELLAR_CONFIG.defaults.maxRuleNameLength}
                  onChange={(e) => setNewPassLabel(e.target.value)}
                  placeholder="Travel Phone"
                  className="mt-1 w-full rounded-xl border border-[#ddd9cf] px-3 py-2 text-sm outline-none focus:border-teal-700"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-slate-600">
                  Daily cap ({newPassAsset})
                </label>
                <input
                  type="number"
                  step="0.5"
                  min={STELLAR_CONFIG.defaults.minPassCapUsdc}
                  max={STELLAR_CONFIG.defaults.maxPassCapUsdc}
                  value={newPassCap}
                  onChange={(e) => setNewPassCap(Number(e.target.value))}
                  className="mt-1 w-full rounded-xl border border-[#ddd9cf] px-3 py-2 font-mono text-sm outline-none focus:border-teal-700"
                />
              </div>
            </div>
            <button
              type="button"
              onClick={handleCreateInvite}
              className="cursor-pointer rounded-xl bg-teal-700 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-teal-800"
            >
              Generate 2-Step Link
            </button>
          </div>

          {latestInvite && (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-teal-200 bg-teal-50 p-3">
              <div className="min-w-0 flex-1">
                <p className="text-xs font-semibold text-teal-900">
                  Zero-trust invite ready (15 min TTL, stored in Upstash Redis)
                </p>
                <p className="truncate font-mono text-xs text-teal-800">{latestInvite.url}</p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => copyText(latestInvite.url, "invite")}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-teal-300 bg-white px-3 py-1.5 text-xs font-medium text-teal-900 hover:bg-teal-100"
                >
                  <Copy className="h-3.5 w-3.5" /> {copiedKey === "invite" ? "Copied" : "Copy"}
                </button>
                <Link
                  href={`/pass/${latestInvite.id}`}
                  className="inline-flex items-center gap-1 rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-800"
                >
                  Open Claim Page
                </Link>
              </div>
            </div>
          )}
        </section>
      )}

      <div className="mt-6">
        <ApprovalBanner
          claims={claims}
          busyId={busyClaimId}
          onApprove={handleApproveClaimOnChain}
          onReject={handleRejectClaim}
        />
      </div>

      <div className="mt-6 inline-flex rounded-xl border border-[#ddd9cf] bg-[#eceae3] p-1">
        <button
          type="button"
          onClick={() => setTab("owner")}
          className={`cursor-pointer rounded-lg px-4 py-1.5 text-sm font-semibold transition ${
            tab === "owner" ? "bg-white text-slate-900 shadow-xs" : "text-slate-600"
          }`}
        >
          Owner Card Studio
        </button>
        <button
          type="button"
          onClick={() => setTab("spender")}
          className={`cursor-pointer rounded-lg px-4 py-1.5 text-sm font-semibold transition ${
            tab === "spender" ? "bg-white text-slate-900 shadow-xs" : "text-slate-600"
          }`}
        >
          Spender View ({spenderPasses.length})
        </button>
      </div>

      {visiblePasses.length > 0 && (
        <div className="mt-4 flex flex-wrap gap-2">
          {visiblePasses.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => setSelectedPassId(p.id)}
              className={`cursor-pointer rounded-full border px-3 py-1 text-xs font-medium transition ${
                selectedPass?.id === p.id
                  ? "border-teal-700 bg-teal-700 text-white"
                  : "border-[#ddd9cf] bg-white text-slate-700 hover:bg-slate-50"
              }`}
            >
              {p.label} · {p.dailyCapUsdc} {p.asset ?? "XLM"} {p.frozen ? "(Frozen)" : ""}
            </button>
          ))}
        </div>
      )}

      <section className="mt-5 grid gap-6 lg:grid-cols-12">
        <div className="space-y-5 lg:col-span-6">
          <TactileCard
            label={selectedPass?.label ?? "PocketPass Vault"}
            holderRole={
              selectedPass
                ? `Rule #${selectedPass.contextRuleId ?? "?"} · Vault: ${vaultBalance} ${activeAsset}`
                : ownerVault
                  ? `Owner Vault: ${vaultBalance} ${activeAsset}`
                  : "Create vault to start"
            }
            spentUsdc={spentOnChain}
            dailyCapUsdc={dailyCap || 1}
            assetUnit={activeAsset}
            frozen={Boolean(selectedPass?.frozen || (selectedPass && liveChain && !liveChain.ruleActive))}
            expiryLabel={liveChain ? `L#${liveChain.latestLedger}` : "Testnet"}
            contractShort={contractShort}
            feedback={feedback}
          />

          {tab === "owner" ? (
            <PolicyControls
              asset={activeAsset}
              dailyCap={dailyCap}
              ruleId={selectedPass?.contextRuleId ?? null}
              ruleActive={selectedPass ? Boolean(liveChain?.ruleActive && !selectedPass.frozen) : true}
              frozen={Boolean(selectedPass?.frozen)}
              freezeBusy={freezeBusy}
              freezeTxHash={selectedPass?.freezeTxHash}
              auditSnapshot={auditSnapshot}
              canFreezeOnChain={canFreezeSelected}
              onFreezeOnChain={handleFreezePassOnChain}
              onUnfreezeOnChain={handleUnfreezePassOnChain}
            />
          ) : (
            <div className="space-y-4 rounded-2xl border border-[#ddd9cf] bg-white p-5 shadow-xs">
              <div className="flex items-center gap-2 text-xs font-semibold text-teal-800 uppercase">
                <Sparkles className="h-3.5 w-3.5" /> Passkey Gasless Spend ({activeAsset})
              </div>
              {!selectedPass ? (
                <p className="text-sm text-slate-600">
                  No approved passes yet. Create an invite, claim it on <code className="font-mono">/pass/[id]</code>, and approve it on-chain from Owner Card Studio.
                </p>
              ) : (
                <>
                  <p className="text-xs text-slate-600">
                    {selectedSpenderKey?.signerType === "webauthn"
                      ? `Hardware Passkey linked (${selectedSpenderKey.deviceLabel ?? "Device"}). Every payment asks for biometric verification with 0 XLM spender gas.`
                      : selectedSpenderKey?.signerType === "ed25519"
                        ? `Fallback Ed25519 key loaded (${selectedSpenderKey.deviceLabel ?? "Device"}). Every transfer is signed inside your browser with 0 XLM spender gas.`
                        : "This browser does not hold the Passkey or signing key for this pass. Open /pass/[id] here to claim one."}
                  </p>
                  <div className="flex flex-wrap gap-2.5">
                    <button
                      type="button"
                      disabled={spendBusy}
                      onClick={() => handleSpenderSend(overLimitAmount)}
                      className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-rose-700 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-rose-800 disabled:opacity-50"
                    >
                      {spendBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldAlert className="h-4 w-4" />}
                      Try {overLimitAmount} {activeAsset} (Over-limit)
                    </button>
                    <button
                      type="button"
                      disabled={spendBusy}
                      onClick={() => handleSpenderSend(Math.min(0.5, dailyCap || 0.5))}
                      className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-teal-800 disabled:opacity-50"
                    >
                      {spendBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                      Send {Math.min(0.5, dailyCap || 0.5)} {activeAsset}
                    </button>
                  </div>

                  <div className="space-y-2 border-t border-[#eceae3] pt-3">
                    <label className="text-xs font-medium text-slate-600">SEP-7 pay URI (optional)</label>
                    <div className="flex gap-2">
                      <input
                        value={sep7Input}
                        onChange={(e) => setSep7Input(e.target.value)}
                        placeholder="web+stellar:pay?destination=G...&amount=0.5"
                        className="flex-1 rounded-xl border border-[#ddd9cf] px-3 py-2 font-mono text-xs outline-none focus:border-teal-700"
                      />
                      <button
                        type="button"
                        onClick={handleApplySep7}
                        className="cursor-pointer rounded-xl border border-[#ddd9cf] px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        Parse
                      </button>
                    </div>
                    <label className="block text-xs font-medium text-slate-600">
                      Recipient address (G... or C...)
                    </label>
                    <input
                      value={destination}
                      onChange={(e) => setDestination(e.target.value)}
                      placeholder="Enter Stellar G... or C... destination"
                      className="w-full rounded-xl border border-[#ddd9cf] px-3 py-2 font-mono text-xs outline-none focus:border-teal-700"
                    />
                    <div className="flex gap-2">
                      <input
                        type="number"
                        step="0.1"
                        min="0.01"
                        value={amountInput}
                        onChange={(e) => setAmountInput(e.target.value)}
                        className="w-32 rounded-xl border border-[#ddd9cf] px-3 py-2 font-mono text-sm outline-none focus:border-teal-700"
                      />
                      <button
                        type="button"
                        disabled={spendBusy}
                        onClick={() => handleSpenderSend(Number(amountInput))}
                        className="flex-1 cursor-pointer rounded-xl bg-[#111318] px-4 py-2 text-sm font-semibold text-white transition hover:bg-slate-800 disabled:opacity-50"
                      >
                        Send Custom {activeAsset}
                      </button>
                    </div>
                  </div>
                </>
              )}
            </div>
          )}
        </div>

        <div className="space-y-5 lg:col-span-6">
          <div className="rounded-2xl border border-[#ddd9cf] bg-white p-5 shadow-xs">
            <h3 className="text-sm font-semibold text-slate-900">Live On-Chain Ledger State</h3>
            {chainError ? (
              <p className="mt-2 text-xs font-medium text-rose-700">{chainError}</p>
            ) : (
              <dl className="mt-3 grid grid-cols-2 gap-3 text-xs sm:grid-cols-3">
                <div className="rounded-xl bg-[#f5f4f0] p-3">
                  <dt className="text-slate-500">XLM Balance</dt>
                  <dd className="mt-1 font-mono text-sm font-bold text-slate-900">
                    {liveChain?.balanceXlm ?? 0} XLM
                  </dd>
                </div>
                <div className="rounded-xl bg-[#f5f4f0] p-3">
                  <dt className="text-slate-500">USDC Balance</dt>
                  <dd className="mt-1 font-mono text-sm font-bold text-slate-900">
                    {liveChain?.balanceUsdc ?? 0} USDC
                  </dd>
                </div>
                <div className="rounded-xl bg-[#f5f4f0] p-3">
                  <dt className="text-slate-500">Spent / Cap</dt>
                  <dd className="mt-1 font-mono text-sm font-bold text-slate-900">
                    {spentOnChain} / {dailyCap} {activeAsset}
                  </dd>
                </div>
              </dl>
            )}
            {selectedPass?.txHash && (
              <a
                href={getExplorerTxUrl(selectedPass.txHash)}
                target="_blank"
                rel="noreferrer"
                className="mt-3 inline-flex items-center gap-1 text-xs font-medium text-teal-700 underline hover:text-teal-900"
              >
                View approval transaction <ExternalLink className="h-3.5 w-3.5" />
              </a>
            )}
          </div>

          <ActivityLog entries={entries} />
        </div>
      </section>
    </main>
  );
}

export default function CardStudioPage() {
  return (
    <Suspense
      fallback={
        <main className="mx-auto min-h-screen max-w-5xl px-4 py-12 text-sm text-slate-500">
          Loading PocketPass Card Studio...
        </main>
      }
    >
      <CardStudioInner />
    </Suspense>
  );
}
