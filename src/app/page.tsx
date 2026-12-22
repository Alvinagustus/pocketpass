"use client";

import { Suspense, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Keypair } from "@stellar/stellar-sdk";
import {
  ArrowRight,
  Check,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  CircleCheck,
  Copy,
  CreditCard,
  ExternalLink,
  Fingerprint,
  Link2,
  Loader2,
  Plus,
  RefreshCw,
  Send,
  ShieldAlert,
  ShieldCheck,
  Snowflake,
  Wallet,
  X,
  Zap,
} from "lucide-react";
import { PassPreview, PocketPassBrand, TactileCard } from "@/components/TactileCard";
import { ApprovalBanner } from "@/components/ApprovalBanner";
import { PolicyControls } from "@/components/PolicyControls";
import { ActivityLog, displayError, type ActivityEntry } from "@/components/ActivityLog";
import { StatusStrip } from "@/components/StatusStrip";
import { isValidStellarDestination } from "@/lib/policies";
import { derivePassMuxId, encodePassMuxedAddress } from "@/lib/muxed-pass";
import { parseSep7PayUri } from "@/lib/sep7";
import {
  executeOwnerAddRule,
  executeOwnerPauseRule,
  executeOwnerRemoveRule,
  executeOwnerSetSpendingLimit,
  executeOwnerUnpauseRule,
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
  policyContractId?: string;
  paused?: boolean;
  expired?: boolean;
  validUntil?: number | null;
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

function createOwnerPasskeyName(): string {
  return `owner-${Date.now().toString(36)}`;
}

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

const steps = [
  { icon: Fingerprint, title: "Create a passkey vault", detail: "Secure your vault with your device’s screen lock." },
  { icon: Link2, title: "Share a 2-step pass link", detail: "Set a daily limit, then verify the recipient’s code." },
  { icon: Zap, title: "Spend gasless", detail: "They pay no network fees. You can freeze the pass anytime." },
];

function HowItWorks() {
  return (
    <section aria-labelledby="how-it-works">
      <h2 id="how-it-works" className="eyebrow mb-4 text-slate-600">How it works</h2>
      <ol className="panel grid gap-5 md:grid-cols-3 md:gap-8 lg:gap-12 lg:p-8">
        {steps.map(({ icon: Icon, title, detail }, index) => (
          <li key={title} className="relative flex gap-4 md:flex-col lg:flex-row">
            <span className="icon-tile"><Icon /></span>
            <div>
              <h3 className="font-bold tracking-tight">{title}</h3>
              <p className="mt-1.5 text-sm leading-relaxed text-slate-600">{detail}</p>
            </div>
            {index < steps.length - 1 && <ChevronRight className="absolute top-1/2 -right-6 hidden size-4 -translate-y-1/2 text-slate-400 md:block lg:-right-8" />}
          </li>
        ))}
      </ol>
    </section>
  );
}

function Welcome({
  deploying,
  hasVault,
  onCreate,
  onOpenStudio,
}: {
  deploying: boolean;
  hasVault: boolean;
  onCreate: () => void;
  onOpenStudio: () => void;
}) {
  return (
    <>
      <section className="welcome">
        <div>
          <p className="eyebrow flex items-center gap-2 text-brand max-md:justify-center">
            <ShieldCheck size={18} /> Non-custodial spending
          </p>
          <h1 className="welcome-title">Share a pass.<br /><span className="text-brand">Keep control.</span></h1>
          <p className="max-w-[27rem] text-base leading-relaxed text-slate-600 max-md:mx-auto lg:text-lg">
            Let someone spend XLM or USDC from your vault. You set the daily limit and can freeze their pass anytime.
          </p>
          <div className="mt-6 flex flex-wrap items-center gap-3 max-md:justify-center sm:mt-8">
            {hasVault ? (
              <button type="button" onClick={onOpenStudio} className="action primary group min-h-14 gap-3 px-6 text-base">
                <CreditCard className="size-5" />
                Open Owner Studio
                <ArrowRight className="ml-2 transition-transform group-hover:translate-x-1" />
              </button>
            ) : (
              <button type="button" disabled={deploying} onClick={onCreate} className="action primary group min-h-14 gap-3 px-6 text-base">
                {deploying ? <Loader2 className="animate-spin" /> : <Fingerprint className="size-5" />}
                {deploying ? "Creating vault..." : "Create Owner Vault"}
                <ArrowRight className="ml-2 transition-transform group-hover:translate-x-1" />
              </button>
            )}
            <Link href="/sandbox" className="action secondary min-h-14 gap-2 px-5 text-sm font-semibold">
              Try 60-Second Solo Judge Demo (No Touch ID)
            </Link>
          </div>
        </div>
        <PassPreview />
      </section>
      <HowItWorks />
    </>
  );
}

function SpenderEmpty() {
  return (
    <section className="welcome">
      <div>
        <p className="eyebrow flex items-center gap-2 text-brand max-md:justify-center"><Wallet size={18} /> Spender View</p>
        <h1 className="welcome-title">Have a link?<br /><span className="text-brand">Claim a pass.</span></h1>
        <p className="max-w-[27rem] text-base leading-relaxed text-slate-600 max-md:mx-auto lg:text-lg">
          Open the invite link on this device and compare the four-digit code with the owner. Passes claimed here appear after approval.
        </p>
      </div>
      <PassPreview />
    </section>
  );
}

function CardStudioInner() {
  const searchParams = useSearchParams();
  const [tab, setTab] = useState<ActiveTab>("owner");
  const [showHome, setShowHome] = useState(true);
  const [ownerVault, setOwnerVault] = useState<OwnerVault | null>(null);
  const [deployingVault, setDeployingVault] = useState(false);
  const [fundingVault, setFundingVault] = useState(false);

  const [claims, setClaims] = useState<ClaimRecord[]>([]);
  const [selectedPassId, setSelectedPassId] = useState<string | null>(null);
  const [busyClaimId, setBusyClaimId] = useState<string | null>(null);
  const [freezeBusy, setFreezeBusy] = useState(false);
  const [limitBusy, setLimitBusy] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);

  const [newPassOpen, setNewPassOpen] = useState(false);
  const [creatingInvite, setCreatingInvite] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);
  const [newPassAsset, setNewPassAsset] = useState<AssetCode>("XLM");
  const [newPassLabel, setNewPassLabel] = useState("");
  const [newPassShortLabel, setNewPassShortLabel] = useState("");
  const [newPassCap, setNewPassCap] = useState(3);
  const [newPassExpiryDays, setNewPassExpiryDays] = useState<number>(0);
  const [newPassTint, setNewPassTint] = useState<"obsidian" | "cobalt" | "bronze">("obsidian");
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
    const timer = setTimeout(() => {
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
      if (qTab === "spender") {
        setTab("spender");
        setShowHome(false);
      }
      if (qPass) {
        setSelectedPassId(qPass);
        setShowHome(false);
      }
    }, 0);
    return () => clearTimeout(timer);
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
    const initial = setTimeout(() => {
      void loadClaims();
    }, 0);
    const timer = setInterval(loadClaims, 4000);
    return () => {
      clearTimeout(initial);
      clearInterval(timer);
    };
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
  const activePolicyContractId =
    selectedPass?.policyContractId ?? STELLAR_CONFIG.contracts.spendingLimit;

  useEffect(() => {
    const timer = setTimeout(() => {
      if (!activeContractId) {
        setEntries([]);
        return;
      }
      try {
        const raw = localStorage.getItem(`pocketpass:activity:${activeContractId}`);
        if (raw) {
          const parsed = JSON.parse(raw) as ActivityEntry[];
          if (Array.isArray(parsed)) setEntries(parsed);
        } else {
          setEntries([]);
        }
      } catch {
        setEntries([]);
      }
    }, 0);
    return () => clearTimeout(timer);
  }, [activeContractId]);

  async function loadLiveChainState() {
    if (!activeContractId) return;
    setLoadingChain(true);
    setChainError(null);
    try {
      const qs = new URLSearchParams({
        contractId: activeContractId,
        ruleId: String(activeRuleId),
        asset: activeAsset,
        policyContractId: activePolicyContractId,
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
  }

  useEffect(() => {
    if (!activeContractId) return;
    let active = true;
    const qs = new URLSearchParams({
      contractId: activeContractId,
      ruleId: String(activeRuleId),
      asset: activeAsset,
      policyContractId: activePolicyContractId,
    });
    const timer = setTimeout(() => {
      if (!active) return;
      setLoadingChain(true);
      setChainError(null);
      fetch(`/api/account/state?${qs.toString()}`, { cache: "no-store" })
        .then((res) => res.json().then((data) => ({ ok: res.ok, data })))
        .then(({ ok, data }) => {
          if (!active) return;
          const typed = data as LiveChainState & { success?: boolean; error?: string };
          if (!ok || !typed.success) {
            setChainError(typed.error ?? "Failed to read on-chain state.");
            return;
          }
          setLiveChain(typed);
        })
        .catch(() => {
          if (active) setChainError("Could not reach Stellar Testnet RPC.");
        })
        .finally(() => {
          if (active) setLoadingChain(false);
        });
    }, 0);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [activeContractId, activeRuleId, activeAsset, activePolicyContractId]);

  useEffect(() => {
    if (!newPassOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setNewPassOpen(false);
        setLatestInvite(null);
        setModalError(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [newPassOpen]);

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
    const nextEntry: ActivityEntry = { ...entry, id: crypto.randomUUID(), timestamp };
    setEntries((prev) => {
      const updated = [nextEntry, ...prev].slice(0, 50);
      const storageContract = activeContractId || entry.destination;
      if (storageContract && storageContract.startsWith("C")) {
        try {
          localStorage.setItem(
            `pocketpass:activity:${storageContract}`,
            JSON.stringify(updated)
          );
        } catch {
          // Ignore storage quota errors
        }
      }
      return updated;
    });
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
          userName: createOwnerPasskeyName(),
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
    } catch (err) {
      setNotice({
        tone: "error",
        text: err instanceof Error ? err.message : "Friendbot funding failed. Please retry.",
      });
    } finally {
      setFundingVault(false);
    }
  }

  async function handleCreateInvite() {
    setNotice(null);
    setModalError(null);
    if (!ownerVault) {
      setModalError("Create your Owner Vault first before issuing passes.");
      return;
    }
    const trimmedLabel = newPassLabel.trim().slice(0, STELLAR_CONFIG.defaults.maxRuleNameLength);
    if (!trimmedLabel) {
      setModalError("Pass name is required (max 20 characters).");
      return;
    }
    setCreatingInvite(true);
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
          shortLabel: newPassShortLabel.trim().slice(0, 16) || undefined,
          tint: newPassTint,
          asset: newPassAsset,
          dailyCapUsdc: newPassCap,
          validUntilLedgersFromNow:
            newPassExpiryDays > 0
              ? newPassExpiryDays * STELLAR_CONFIG.defaults.ledgersPerDay
              : 0,
        }),
      });
      const data = (await res.json()) as { id?: string; url?: string; error?: string };
      if (!res.ok || !data.id) {
        setModalError(data.error ?? "Failed to create invite.");
        return;
      }
      setLatestInvite({ id: data.id, url: data.url ?? `/pass/${data.id}` });
      await loadClaims();
    } catch {
      setModalError("Network error creating pass invite. Please retry.");
    } finally {
      setCreatingInvite(false);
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
        validUntilLedgersFromNow: claim.validUntilLedgersFromNow,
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
          policyContractId: result.policyContractId,
          validUntilLedger: result.validUntilLedger,
          txHash: result.hash,
          sasCode: claim.sasCode,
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
      const usePausable = Boolean(selectedPass.policyContractId);
      const res = usePausable
        ? await executeOwnerPauseRule({
            vaultContractId: ownerVault.contractId,
            ownerSigner: getOwnerSignerConfig(ownerVault),
            contextRuleId: selectedPass.contextRuleId,
            policyContractId: selectedPass.policyContractId,
          })
        : await executeOwnerRemoveRule({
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
        detail: usePausable
          ? "Spending paused on-chain. Prior daily usage is preserved when you unfreeze."
          : "Spending paused on-chain. You can unfreeze it anytime.",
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
    if (!ownerVault || !selectedPass) return;
    const usePausable =
      Boolean(selectedPass.policyContractId) && selectedPass.contextRuleId !== undefined;
    if (!usePausable && !selectedPass.publicKey) return;

    setFreezeBusy(true);
    setNotice(null);
    try {
      let txHash: string;
      let ruleId: number;

      if (usePausable && selectedPass.contextRuleId !== undefined) {
        const result = await executeOwnerUnpauseRule({
          vaultContractId: ownerVault.contractId,
          ownerSigner: getOwnerSignerConfig(ownerVault),
          contextRuleId: selectedPass.contextRuleId,
          policyContractId: selectedPass.policyContractId,
        });
        if (!result.success || !result.hash) {
          triggerFeedback("rejected");
          setNotice({ tone: "error", text: result.error ?? "Failed to unfreeze pass on-chain." });
          return;
        }
        txHash = result.hash;
        ruleId = selectedPass.contextRuleId;
      } else {
        const result = await executeOwnerAddRule({
          vaultContractId: ownerVault.contractId,
          ownerSigner: getOwnerSignerConfig(ownerVault),
          asset: selectedPass.asset ?? "XLM",
          label: selectedPass.label,
          dailyCap: selectedPass.dailyCapUsdc,
          spenderSignerType: selectedPass.signerType ?? "ed25519",
          spenderPublicKeyHex: selectedPass.publicKey!,
          spenderCredentialId: selectedPass.credentialId,
          policyContractId: STELLAR_CONFIG.contracts.spendingLimit,
        });
        if (!result.success || !result.hash) {
          triggerFeedback("rejected");
          setNotice({ tone: "error", text: result.error ?? "Failed to unfreeze pass on-chain." });
          return;
        }
        txHash = result.hash;
        ruleId = result.contextRuleId ?? 0;
        if (result.contextRuleId === undefined) {
          const stateRes = await fetch(
            `/api/account/state?contractId=${encodeURIComponent(ownerVault.contractId)}`,
            { cache: "no-store" }
          );
          const stateData = (await stateRes.json()) as { contextRulesCount?: number };
          ruleId = Math.max(1, (stateData.contextRulesCount ?? 2) - 1);
        }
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
          txHash,
        }),
      });

      triggerFeedback("approved");
      appendLog({
        status: "approved",
        title: `Pass Unfrozen · ${selectedPass.label}`,
        amountUsdc: selectedPass.dailyCapUsdc,
        assetUnit: selectedPass.asset ?? "XLM",
        destination: ownerVault.contractId,
        detail: usePausable
          ? "Spending resumed on-chain. Prior daily usage is preserved."
          : `Spending re-enabled (${selectedPass.dailyCapUsdc} ${selectedPass.asset ?? "XLM"}/day) on-chain.`,
        txHash,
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

  async function handleUpdateLimitOnChain(newCap: number) {
    if (!ownerVault || !selectedPass || selectedPass.contextRuleId === undefined || !selectedPass.policyContractId) {
      return;
    }
    setLimitBusy(true);
    setNotice(null);
    try {
      const res = await executeOwnerSetSpendingLimit({
        vaultContractId: ownerVault.contractId,
        ownerSigner: getOwnerSignerConfig(ownerVault),
        contextRuleId: selectedPass.contextRuleId,
        newDailyCap: newCap,
        policyContractId: selectedPass.policyContractId,
      });
      if (!res.success || !res.hash) {
        triggerFeedback("rejected");
        setNotice({ tone: "error", text: res.error ?? "Failed to update daily limit on-chain." });
        return;
      }

      await fetch(`/api/claims/${encodeURIComponent(selectedPass.id)}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-vault-token": ownerVault.vaultToken,
        },
        body: JSON.stringify({
          action: "update_limit",
          dailyCapUsdc: newCap,
          txHash: res.hash,
        }),
      });

      triggerFeedback("approved");
      appendLog({
        status: "approved",
        title: `Limit Updated · ${selectedPass.label}`,
        amountUsdc: newCap,
        assetUnit: selectedPass.asset ?? "XLM",
        destination: ownerVault.contractId,
        detail: `Daily limit updated to ${newCap} ${selectedPass.asset ?? "XLM"}/day on-chain. Prior daily usage is preserved.`,
        txHash: res.hash,
      });
      setNotice({
        tone: "info",
        text: `Updated "${selectedPass.label}" limit to ${newCap} ${selectedPass.asset ?? "XLM"}/day.`,
      });
      await loadClaims();
      await loadLiveChainState();
    } catch (err) {
      triggerFeedback("rejected");
      setNotice({
        tone: "error",
        text: err instanceof Error ? err.message : "Failed to update daily limit on-chain.",
      });
    } finally {
      setLimitBusy(false);
    }
  }

  async function handleDeletePassOnChain() {
    if (!ownerVault || !selectedPass) return;
    setDeleteBusy(true);
    setNotice(null);
    try {
      let txHash: string | undefined;
      const shouldRemoveOnChain =
        selectedPass.contextRuleId !== undefined &&
        (Boolean(selectedPass.policyContractId) || !selectedPass.frozen);
      if (shouldRemoveOnChain && selectedPass.contextRuleId !== undefined) {
        const res = await executeOwnerRemoveRule({
          vaultContractId: ownerVault.contractId,
          ownerSigner: getOwnerSignerConfig(ownerVault),
          contextRuleId: selectedPass.contextRuleId,
        });
        if (!res.success || !res.hash) {
          triggerFeedback("rejected");
          setNotice({ tone: "error", text: res.error ?? "Failed to delete pass on-chain." });
          return;
        }
        txHash = res.hash;
      }

      await fetch(`/api/claims/${encodeURIComponent(selectedPass.id)}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-vault-token": ownerVault.vaultToken,
        },
        body: JSON.stringify({ action: "revoke", txHash }),
      });

      appendLog({
        status: "rejected",
        title: `Pass Deleted · ${selectedPass.label}`,
        amountUsdc: selectedPass.dailyCapUsdc,
        assetUnit: selectedPass.asset ?? "XLM",
        destination: ownerVault.contractId,
        detail: "Pass permanently revoked on-chain.",
        txHash,
      });
      setSelectedPassId(null);
      setNotice({
        tone: "info",
        text: `Pass "${selectedPass.label}" permanently deleted.`,
      });
      await loadClaims();
      await loadLiveChainState();
    } catch (err) {
      triggerFeedback("rejected");
      setNotice({
        tone: "error",
        text: err instanceof Error ? err.message : "Failed to delete pass.",
      });
    } finally {
      setDeleteBusy(false);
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
  const isOwner = tab === "owner";

  const seenTx = new Set<string>();
  const mergedEntries: ActivityEntry[] = [];
  for (const e of entries) {
    if (e.txHash) seenTx.add(e.txHash);
    mergedEntries.push(e);
  }
  const activityPasses = isOwner ? ownerPasses : selectedPass ? [selectedPass] : [];
  for (const p of activityPasses) {
    const dest = p.vaultContractId ?? activeContractId;
    if (activeContractId && dest && dest !== activeContractId) continue;
    if (p.txHash && !seenTx.has(p.txHash)) {
      seenTx.add(p.txHash);
      mergedEntries.push({
        id: `claim-approve-${p.id}`,
        timestamp: p.resolvedAt
          ? new Date(p.resolvedAt).toLocaleTimeString([], {
              hour: "2-digit",
              minute: "2-digit",
              second: "2-digit",
            })
          : "On-chain",
        status: "approved",
        title: `Pass Approved · ${p.label}`,
        amountUsdc: p.dailyCapUsdc,
        assetUnit: p.asset ?? "XLM",
        destination: dest,
        detail: `Daily limit ${p.dailyCapUsdc} ${p.asset ?? "XLM"}/day activated on-chain.`,
        txHash: p.txHash,
      });
    }
    if (p.freezeTxHash && !seenTx.has(p.freezeTxHash)) {
      seenTx.add(p.freezeTxHash);
      mergedEntries.push({
        id: `claim-freeze-${p.id}`,
        timestamp: "On-chain",
        status: "rejected",
        title: `Pass Frozen · ${p.label}`,
        amountUsdc: p.dailyCapUsdc,
        assetUnit: p.asset ?? "XLM",
        destination: dest,
        detail: isOwner
          ? "Spending paused on-chain. You can unfreeze it anytime."
          : "Spending is paused by the owner.",
        txHash: p.freezeTxHash,
      });
    }
  }
  const contractShort = activeContractId
    ? `${activeContractId.slice(0, 6)}...${activeContractId.slice(-4)}`
    : "No Vault";
  const dailyCap = selectedPass?.dailyCapUsdc ?? liveChain?.spendingLimit ?? 0;
  const spentOnChain = liveChain?.spent ?? 0;
  const overLimitAmount = Number(((dailyCap || 1) + 1).toFixed(2));
  const selectedSpenderKey = selectedPass ? readSpenderKey(selectedPass.id) : null;
  const canFreezeSelected = Boolean(
    ownerVault &&
      selectedPass &&
      selectedPass.vaultContractId === ownerVault.contractId &&
      selectedPass.contextRuleId !== undefined
  );

  const vaultState = liveChain?.contractId === activeContractId ? liveChain : null;
  const passState = vaultState?.ruleId === activeRuleId ? vaultState : null;
  const frozen = Boolean(
    selectedPass?.frozen || passState?.paused || (passState && !passState.ruleActive)
  );

  const auditSnapshot = {
    vaultContractId: activeContractId || null,
    contextRuleId: selectedPass?.contextRuleId ?? null,
    contextType: `CallContract(${activeAsset}_SAC)`,
    targetContract: assetCfg.sac,
    policyContract: activePolicyContractId,
    validUntilLedger: passState?.validUntil ?? selectedPass?.validUntilLedger ?? null,
    expired: Boolean(passState?.expired),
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
    <main className="studio">
      <header className="studio-header">
        <button
          type="button"
          onClick={() => setShowHome(true)}
          aria-label="PocketPass home"
          className="cursor-pointer justify-self-start text-left transition-opacity hover:opacity-80"
        >
          <PocketPassBrand />
        </button>
        <nav aria-label="Pass view" className="switcher max-md:col-span-full max-md:row-start-2">
          <button type="button" onClick={() => { setShowHome(false); setTab("owner"); }} aria-pressed={!showHome && isOwner}>
            <CreditCard /> Owner Card Studio
          </button>
          <button type="button" onClick={() => { setShowHome(false); setTab("spender"); }} aria-pressed={!showHome && !isOwner}>
            <Wallet /> Spender View
            {spenderPasses.length > 0 && <span className="font-mono">({spenderPasses.length})</span>}
          </button>
        </nav>
        <span className="badge justify-self-end border border-line bg-white/60 text-slate-700">
          <span className="size-2 rounded-full bg-brand" />{" "}
          {STELLAR_CONFIG.network === "mainnet" ? "Stellar Mainnet" : "Stellar Testnet"}
        </span>
      </header>

      {!showHome && isOwner && ownerVault && (
        <ApprovalBanner
          claims={claims.filter((c) => c.vaultContractId === ownerVault.contractId)}
          busyId={busyClaimId}
          onApprove={handleApproveClaimOnChain}
          onReject={handleRejectClaim}
        />
      )}

      {notice && (
        <div
          role={notice.tone === "error" ? "alert" : "status"}
          className={`flex items-start gap-2.5 rounded-2xl border p-4 text-sm leading-relaxed font-medium ${
            notice.tone === "error" ? "border-rose-200 bg-rose-50 text-rose-900" : "border-teal-200 bg-teal-50 text-teal-950"
          }`}
        >
          {notice.tone === "error" ? <CircleAlert size={20} /> : <CircleCheck size={20} />}
          {notice.tone === "error" ? displayError(notice.text) : notice.text}
        </div>
      )}

      {(showHome || (isOwner && !ownerVault)) && (
        <Welcome
          deploying={deployingVault}
          hasVault={Boolean(ownerVault)}
          onCreate={handleDeployOwnerVault}
          onOpenStudio={() => {
            setShowHome(false);
            setTab("owner");
          }}
        />
      )}
      {!showHome && !isOwner && !selectedPass && <SpenderEmpty />}

      {!showHome && activeContractId && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <div>
              <h1 className="text-3xl font-extrabold tracking-tight sm:text-4xl">{isOwner ? "Owner Vault" : "My passes"}</h1>
              {isOwner && ownerVault ? (
                <div className="flex flex-wrap items-center gap-x-4">
                  <a href={getExplorerContractUrl(ownerVault.contractId)} target="_blank" rel="noreferrer" className="text-link font-mono text-slate-600">
                    {contractShort} <ExternalLink size={14} />
                  </a>
                  <button type="button" onClick={() => copyText(ownerVault.contractId, "vault")} className="text-link">
                    {copiedKey === "vault" ? <Check size={15} /> : <Copy size={15} />}
                    {copiedKey === "vault" ? "Copied" : "Copy vault address"}
                  </button>
                </div>
              ) : (
                <p className="mt-2 text-sm text-slate-600">Claimed on this device</p>
              )}
            </div>
            {isOwner && ownerVault && (
              <button
                type="button"
                aria-expanded={newPassOpen}
                onClick={() => {
                  setNewPassOpen((v) => !v);
                  setLatestInvite(null);
                }}
                className="action primary max-sm:w-full"
              >
                {newPassOpen ? <X /> : <Plus />} {newPassOpen ? "Close invite" : "New Pass Invite"}
              </button>
            )}
          </div>

          {isOwner && ownerVault && newPassOpen && (
            <div
              className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4 backdrop-blur-[2px]"
              onClick={(e) => {
                if (e.target === e.currentTarget) {
                  setNewPassOpen(false);
                  setLatestInvite(null);
                  setModalError(null);
                }
              }}
            >
              <div
                role="dialog"
                aria-modal="true"
                aria-labelledby="create-pass-title"
                className="max-h-[calc(100dvh-2rem)] w-full max-w-md overflow-y-auto rounded-3xl border border-line bg-white p-6 shadow-[0_24px_60px_-16px_rgba(15,23,42,0.32)]"
              >
                <div className="flex items-center justify-between gap-3">
                  <h2 id="create-pass-title" className="text-lg font-bold tracking-tight text-slate-900">
                    Create spending pass
                  </h2>
                  <button
                    type="button"
                    aria-label="Close modal"
                    onClick={() => {
                      setNewPassOpen(false);
                      setLatestInvite(null);
                      setModalError(null);
                    }}
                    className="grid size-11 cursor-pointer place-items-center rounded-xl text-slate-500 transition hover:bg-slate-100 hover:text-slate-900"
                  >
                    <X size={18} />
                  </button>
                </div>

                {modalError && (
                  <div
                    role="alert"
                    className="mt-4 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs font-medium text-rose-900"
                  >
                    <CircleAlert size={16} className="mt-0.5 shrink-0" />
                    <span>{modalError}</span>
                  </div>
                )}

                {!latestInvite ? (
                  <div className="mt-5 space-y-4">
                    <div>
                      <label className="form-label" htmlFor="pass-label">
                        Pass name{" "}
                        <span className="font-mono text-xs text-slate-500">
                          {newPassLabel.length}/{STELLAR_CONFIG.defaults.maxRuleNameLength}
                        </span>
                      </label>
                      <input
                        id="pass-label"
                        value={newPassLabel}
                        maxLength={STELLAR_CONFIG.defaults.maxRuleNameLength}
                        onChange={(e) => setNewPassLabel(e.target.value)}
                        placeholder="e.g. Tina"
                        className="control"
                      />
                    </div>

                    <div>
                      <label className="form-label" htmlFor="pass-short-label">
                        Label (purpose)
                      </label>
                      <input
                        id="pass-short-label"
                        value={newPassShortLabel}
                        maxLength={16}
                        onChange={(e) => setNewPassShortLabel(e.target.value)}
                        placeholder="e.g. Allowance"
                        className="control"
                      />
                    </div>

                    <div className="grid gap-4 sm:grid-cols-[0.85fr_1.15fr]">
                      <div>
                        <p id="asset-label" className="form-label">Asset</p>
                        <div className="switcher" role="group" aria-labelledby="asset-label">
                          {(["XLM", "USDC"] as const).map((code) => (
                            <button
                              type="button"
                              key={code}
                              aria-pressed={newPassAsset === code}
                              onClick={() => setNewPassAsset(code)}
                            >
                              {code}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div>
                        <label className="form-label" htmlFor="cap">
                          Daily {newPassAsset} cap
                        </label>
                        <input
                          id="cap"
                          type="number"
                          inputMode="decimal"
                          step="0.5"
                          min={STELLAR_CONFIG.defaults.minPassCapUsdc}
                          max={STELLAR_CONFIG.defaults.maxPassCapUsdc}
                          value={newPassCap}
                          onChange={(e) => setNewPassCap(Number(e.target.value))}
                          className="control font-mono"
                        />
                      </div>
                    </div>

                    <div>
                      <p className="form-label">Expires after</p>
                      <div className="flex flex-wrap gap-2" role="group" aria-label="Expires after">
                        {[
                          { days: 0, label: "No expiry" },
                          { days: 1, label: "1 day" },
                          { days: 7, label: "7 days" },
                          { days: 30, label: "30 days" },
                        ].map((opt) => {
                          const active = newPassExpiryDays === opt.days;
                          return (
                            <button
                              key={opt.days}
                              type="button"
                              aria-pressed={active}
                              onClick={() => setNewPassExpiryDays(opt.days)}
                              className={`cursor-pointer rounded-xl px-3.5 py-2 text-xs font-semibold transition ${
                                active
                                  ? "bg-[#111318] text-white shadow-xs"
                                  : "bg-[#f1f2f4] text-slate-700 hover:bg-[#e4e6ea]"
                              }`}
                            >
                              {opt.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div>
                      <p className="form-label">Titanium tint</p>
                      <div className="flex flex-wrap gap-2" role="group" aria-label="Titanium tint">
                        {(["obsidian", "cobalt", "bronze"] as const).map((t) => {
                          const active = newPassTint === t;
                          const label = t[0].toUpperCase() + t.slice(1);
                          return (
                            <button
                              key={t}
                              type="button"
                              aria-pressed={active}
                              onClick={() => setNewPassTint(t)}
                              className={`cursor-pointer rounded-xl px-4 py-2 text-sm font-semibold transition ${
                                active
                                  ? "bg-[#111318] text-white shadow-xs"
                                  : "bg-[#f1f2f4] text-slate-700 hover:bg-[#e4e6ea]"
                              }`}
                            >
                              {label}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="flex items-center justify-end gap-2.5 pt-2">
                      <button
                        type="button"
                        disabled={creatingInvite}
                        onClick={() => {
                          setNewPassOpen(false);
                          setLatestInvite(null);
                          setModalError(null);
                        }}
                        className="action secondary min-h-11"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={creatingInvite}
                        onClick={handleCreateInvite}
                        className="inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-xl bg-[#111318] px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-slate-800 disabled:opacity-60"
                      >
                        {creatingInvite && <Loader2 size={15} className="animate-spin" />}
                        {creatingInvite ? "Creating..." : "Create pass"}
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="mt-5 space-y-4">
                    <div className="rounded-2xl border border-teal-200 bg-teal-50 p-4 text-teal-950">
                      <p className="text-sm font-bold">Invite ready · Valid for 15 minutes</p>
                      <p className="mt-1 text-xs text-teal-900">
                        Share this link with the recipient, then verify their 4-digit code to activate the pass on-chain.
                      </p>
                      <p className="mt-3 break-all rounded-xl bg-white/80 px-3 py-2 font-mono text-xs text-teal-950">
                        {latestInvite.url}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => copyText(latestInvite.url, "invite")}
                        className="action primary"
                      >
                        {copiedKey === "invite" ? <Check /> : <Copy />}{" "}
                        {copiedKey === "invite" ? "Copied" : "Copy link"}
                      </button>
                      <Link href={`/pass/${latestInvite.id}`} className="action secondary">
                        Open invite
                      </Link>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {isOwner && ownerVault && (
            <section className="panel flex flex-wrap items-center justify-between gap-x-6 gap-y-4" aria-label="Vault balances">
              <div className="flex flex-wrap items-center gap-x-6 gap-y-2 sm:gap-x-10">
                {(["XLM", "USDC"] as const).map((code) => (
                  <div key={code}>
                    <p className="text-xs font-semibold text-slate-600">{code} balance</p>
                    <p className="mt-1 font-mono text-xl font-bold tracking-tight">
                      {vaultState ? (code === "XLM" ? vaultState.balanceXlm : vaultState.balanceUsdc) : "..."}
                    </p>
                  </div>
                ))}
                <button type="button" onClick={loadLiveChainState} disabled={loadingChain} className="text-link">
                  <RefreshCw size={16} className={loadingChain ? "animate-spin" : ""} /> Sync
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2 max-sm:w-full">
                <button type="button" disabled={fundingVault} onClick={handleFundVaultWithFriendbot} className="action secondary max-sm:grow">
                  {fundingVault ? <Loader2 className="animate-spin" /> : <Plus />}
                  {fundingVault ? "Funding..." : "Fund 10 XLM (Friendbot)"}
                </button>
                <a href={STELLAR_CONFIG.circleFaucetUrl} target="_blank" rel="noreferrer" className="text-link max-sm:grow max-sm:justify-center">
                  Get Testnet USDC <ExternalLink size={15} />
                </a>
              </div>
              {chainError && (
                <p role="alert" className="w-full text-sm font-medium text-rose-800">Couldn’t refresh the vault on Stellar Testnet. Select Sync to retry.</p>
              )}
            </section>
          )}

          {isOwner && !selectedPass && !newPassOpen && (
            <div className="flex items-start gap-4 py-4">
              <span className="icon-tile"><CreditCard /></span>
              <div>
                <h2 className="section-title">No approved passes yet</h2>
                <p className="mt-1 text-sm leading-relaxed text-slate-600">Fund your vault and share a new pass invite. Requests for approval will appear here.</p>
              </div>
            </div>
          )}

          {selectedPass && (
            <>
              <div className="pass-selector" role="group" aria-label="Select a spending pass">
                {visiblePasses.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setSelectedPassId(p.id)}
                    aria-pressed={selectedPass.id === p.id}
                    className="action secondary shrink-0 snap-start rounded-full"
                  >
                    {p.frozen ? <Snowflake /> : <CreditCard />}
                    <bdi>{p.label}{p.shortLabel ? ` · ${p.shortLabel}` : ""}</bdi>
                    <span className="font-mono text-xs">{p.dailyCapUsdc} {p.asset ?? "XLM"}</span>
                    {p.frozen && "(Frozen)"}
                  </button>
                ))}
              </div>
              <section className="grid gap-5 lg:grid-cols-2 lg:gap-7" aria-label="Selected pass">
                <div className="min-w-0">
                  <TactileCard
                    label={selectedPass.label}
                    subtitle={selectedPass.shortLabel}
                    spentUsdc={passState ? spentOnChain : null}
                    dailyCapUsdc={dailyCap}
                    assetUnit={activeAsset}
                    tint={selectedPass.tint ?? "obsidian"}
                    frozen={frozen}
                    syncing={loadingChain}
                    contractShort={contractShort}
                    feedback={feedback}
                  />
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-x-3 text-xs text-slate-600">
                    <div className="flex flex-wrap items-center gap-x-3">
                      {passState && <span className="font-mono">Ledger #{passState.latestLedger}</span>}
                      {(passState?.validUntil ?? selectedPass.validUntilLedger) && (
                        <span className={`font-mono ${passState?.expired ? "font-semibold text-rose-700" : ""}`}>
                          {passState?.expired
                            ? `Expired (L#${passState.validUntil})`
                            : `Expires L#${passState?.validUntil ?? selectedPass.validUntilLedger}`}
                        </span>
                      )}
                      {!isOwner && (
                        <button type="button" onClick={loadLiveChainState} disabled={loadingChain} className="text-link">
                          <RefreshCw size={13} className={loadingChain ? "animate-spin" : ""} /> Sync
                        </button>
                      )}
                    </div>
                    {selectedPass.txHash && (
                      <a href={getExplorerTxUrl(selectedPass.txHash)} target="_blank" rel="noreferrer" className="text-link">
                        View approval <ExternalLink size={14} />
                      </a>
                    )}
                  </div>
                </div>

                {isOwner ? (
                  <PolicyControls
                    asset={activeAsset}
                    dailyCap={dailyCap}
                    ruleActive={passState?.ruleActive}
                    frozen={Boolean(selectedPass.frozen)}
                    freezeBusy={freezeBusy}
                    limitBusy={limitBusy}
                    deleteBusy={deleteBusy}
                    freezeTxHash={selectedPass.freezeTxHash}
                    auditSnapshot={auditSnapshot}
                    canFreezeOnChain={canFreezeSelected}
                    canUpdateLimit={Boolean(canFreezeSelected && selectedPass.policyContractId)}
                    muxedTopUpAddress={
                      ownerVault && selectedPass.contextRuleId !== undefined
                        ? encodePassMuxedAddress(
                            ownerVault.contractId,
                            derivePassMuxId(selectedPass.contextRuleId)
                          )
                        : undefined
                    }
                    onFreezeOnChain={handleFreezePassOnChain}
                    onUnfreezeOnChain={handleUnfreezePassOnChain}
                    onUpdateLimit={handleUpdateLimitOnChain}
                    onDeletePass={handleDeletePassOnChain}
                  />
                ) : (
                  <div className="panel space-y-4">
                    <div>
                      <h2 className="section-title">Send {activeAsset}</h2>
                      <p className="mt-1.5 text-sm leading-relaxed text-slate-600">
                        {frozen
                          ? "Spending is paused. Ask the owner to unfreeze this pass."
                          : selectedSpenderKey?.signerType === "webauthn"
                            ? `Confirm with your passkey on ${selectedSpenderKey.deviceLabel ?? "this device"}. You pay no network fees.`
                            : `Sign with your browser key on ${selectedSpenderKey?.deviceLabel ?? "this device"}. You pay no network fees.`}
                      </p>
                    </div>
                    <div>
                      <label className="form-label" htmlFor="destination">Recipient address</label>
                      <input
                        id="destination"
                        value={destination}
                        onChange={(e) => setDestination(e.target.value)}
                        placeholder="Stellar G... or C... address"
                        autoComplete="off"
                        spellCheck={false}
                        className="control font-mono"
                      />
                    </div>
                    <div>
                      <label className="form-label" htmlFor="amount">Amount ({activeAsset})</label>
                      <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2">
                        <input
                          id="amount"
                          type="number"
                          inputMode="decimal"
                          step="0.1"
                          min="0.01"
                          value={amountInput}
                          onChange={(e) => setAmountInput(e.target.value)}
                          className="control font-mono"
                        />
                        <button
                          type="button"
                          disabled={spendBusy}
                          onClick={() => handleSpenderSend(Number(amountInput))}
                          className="action primary"
                        >
                          {spendBusy ? <Loader2 className="animate-spin" /> : <Send />} Send {activeAsset}
                        </button>
                      </div>
                    </div>
                    <details>
                      <summary className="text-link"><Link2 size={16} /> Use a SEP-7 payment link <ChevronDown size={15} /></summary>
                      <div className="mt-2 flex items-stretch gap-2">
                        <input
                          aria-label="SEP-7 payment link"
                          value={sep7Input}
                          onChange={(e) => setSep7Input(e.target.value)}
                          placeholder="web+stellar:pay?..."
                          className="control font-mono"
                        />
                        <button type="button" onClick={handleApplySep7} className="action secondary">Apply</button>
                      </div>
                    </details>
                    <div className="border-t border-line pt-4">
                      <h3 className="form-label">Quick payments</h3>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          disabled={spendBusy}
                          onClick={() => handleSpenderSend(Math.min(0.5, dailyCap || 0.5))}
                          className="action secondary grow"
                        >
                          {spendBusy ? <Loader2 className="animate-spin" /> : <Send />}
                          Send {Math.min(0.5, dailyCap || 0.5)} {activeAsset}
                        </button>
                        <button
                          type="button"
                          disabled={spendBusy}
                          onClick={() => handleSpenderSend(overLimitAmount)}
                          className="action grow border border-rose-200 bg-rose-50 text-rose-800 hover:bg-rose-100"
                        >
                          {spendBusy ? <Loader2 className="animate-spin" /> : <ShieldAlert />}
                          Try {overLimitAmount} {activeAsset} (over limit)
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </section>
            </>
          )}
          <ActivityLog entries={mergedEntries} />
        </>
      )}
      <StatusStrip />
      <footer className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 py-3 text-center text-xs font-medium text-slate-600">
        <span>
          {STELLAR_CONFIG.network === "mainnet"
            ? "Stellar Mainnet · Real funds active"
            : "Testnet default · No real funds are used"}
        </span>
        <span aria-hidden="true">·</span>
        <Link href="/sandbox" className="underline decoration-slate-300 underline-offset-4 transition hover:text-slate-900">
          60s Judge Sandbox
        </Link>
        <span aria-hidden="true">·</span>
        <Link href="/mainnet" className="underline decoration-slate-300 underline-offset-4 transition hover:text-slate-900">
          Mainnet Roadmap
        </Link>
      </footer>
    </main>
  );
}

export default function CardStudioPage() {
  return (
    <Suspense fallback={<main className="studio py-12 text-sm text-slate-600" role="status">Loading PocketPass...</main>}>
      <CardStudioInner />
    </Suspense>
  );
}
