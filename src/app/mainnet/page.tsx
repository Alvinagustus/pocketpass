import Link from "next/link";
import {
  ArrowLeft,
  Compass,
  CreditCard,
  FlaskConical,
  Rocket,
  ShieldCheck,
  SlidersHorizontal,
  KeyRound,
  QrCode,
} from "lucide-react";
import { PocketPassBrand } from "@/components/TactileCard";
import { STELLAR_NETWORKS } from "@/lib/stellar-config";

const MILESTONES = [
  {
    number: "01",
    title: "Mainnet Contract Deployment & Network Switch",
    status: "Ready to deploy",
    statusClass: "border-teal-200 bg-teal-50 text-teal-900",
    icon: Rocket,
    description:
      "Deploy PausableSpendingLimit v2 (contracts/pausable-spending-limit) to Stellar Mainnet with a 15-20 XLM deployer budget for WASM upload and ledger rent, verify the Mainnet OpenZeppelin v0.8.0 verifiers, and activate NEXT_PUBLIC_STELLAR_NETWORK=mainnet alongside NEXT_PUBLIC_MAINNET_POLICY_CONTRACT_ID.",
  },
  {
    number: "02",
    title: "Independent Security Audit & Audited Smart Account Runtime",
    status: "Pre-launch gate",
    statusClass: "border-amber-200 bg-amber-50 text-amber-900",
    icon: ShieldCheck,
    description:
      "Commission an external audit of PausableSpendingLimit v2 and upgrade from the unaudited hackathon smart-account-kit@0.11.1 package to an audited OpenZeppelin Stellar Smart Accounts release before routing real user funds.",
  },
  {
    number: "03",
    title: "Full v2 Policy Controls in Owner UI",
    status: "Contract live, UI next",
    statusClass: "border-sky-200 bg-sky-50 text-sky-900",
    icon: SlidersHorizontal,
    description:
      "Expose the already-deployed v2 Rust contract primitives (set_max_per_tx per-transaction tap caps and set_allowed_recipients merchant allowlists) directly inside Owner Card Studio alongside existing pause/unpause, daily limit updates, and expiry controls.",
  },
  {
    number: "04",
    title: "Mainnet Fee Sponsorship, KMS & Anti-Abuse Budgets",
    status: "Infra upgrade",
    statusClass: "border-slate-200 bg-slate-100 text-slate-800",
    icon: KeyRound,
    description:
      "Replace single-key environment gas sponsorship (TESTNET_DEMO_SPONSOR_SECRET) with KMS/HSM-backed OpenZeppelin Channels Mainnet relayers, per-vault daily gas budgets, and optional owner-funded fee reserves via Protocol 30 CAP-84 (W...) muxed addresses.",
  },
  {
    number: "05",
    title: "Passkey Social Recovery & Merchant SEP-7 Checkout",
    status: "Post-launch UX",
    statusClass: "border-violet-200 bg-violet-50 text-violet-900",
    icon: QrCode,
    description:
      "Wire OpenZeppelin WeightedThreshold / Threshold recovery guardians so an owner never loses vault access if a hardware Passkey device is lost, and add mobile QR scanning for instant SEP-7 web+stellar:pay merchant checkout.",
  },
];

export default function MainnetRoadmapPage() {
  const { testnet, mainnet } = STELLAR_NETWORKS;

  const configRows = [
    {
      label: "Network Passphrase",
      testnet: testnet.networkPassphrase,
      mainnet: mainnet.networkPassphrase,
    },
    {
      label: "Soroban RPC",
      testnet: testnet.rpcUrl,
      mainnet: mainnet.rpcUrl,
    },
    {
      label: "Explorer",
      testnet: testnet.explorerBaseUrl,
      mainnet: mainnet.explorerBaseUrl,
    },
    {
      label: "Native XLM SAC",
      testnet: testnet.contracts.nativeXlmSac,
      mainnet: mainnet.contracts.nativeXlmSac,
    },
    {
      label: "USDC SAC",
      testnet: testnet.contracts.usdcSac,
      mainnet: mainnet.contracts.usdcSac,
    },
    {
      label: "USDC Issuer",
      testnet: testnet.contracts.usdcIssuer,
      mainnet: mainnet.contracts.usdcIssuer,
    },
  ];

  return (
    <main className="studio">
      <header className="studio-header">
        <Link
          href="/"
          aria-label="PocketPass home"
          className="justify-self-start transition-opacity hover:opacity-80"
        >
          <PocketPassBrand />
        </Link>
        <nav
          aria-label="Primary navigation"
          className="switcher max-md:col-span-full max-md:row-start-2"
        >
          <Link
            href="/"
            className="inline-flex items-center gap-2 rounded-full px-3.5 py-2 text-sm font-semibold text-slate-700 transition hover:bg-white/70 hover:text-slate-900"
          >
            <CreditCard size={16} /> Owner Studio
          </Link>
          <Link
            href="/sandbox"
            className="inline-flex items-center gap-2 rounded-full px-3.5 py-2 text-sm font-semibold text-slate-700 transition hover:bg-white/70 hover:text-slate-900"
          >
            <FlaskConical size={16} /> Judge Sandbox
          </Link>
        </nav>
        <span className="badge justify-self-end border border-line bg-white/60 text-slate-700">
          <Compass size={13} className="text-brand" /> Mainnet Roadmap
        </span>
      </header>

      <section className="panel space-y-4">
        <div className="inline-flex items-center gap-2 rounded-full border border-teal-200 bg-teal-50 px-3 py-1 text-xs font-semibold text-teal-900">
          <Compass size={13} /> Hackathon Testnet to Production
        </div>
        <h1 className="text-3xl font-extrabold tracking-tight text-slate-900 sm:text-4xl">
          Path to Stellar Mainnet
        </h1>
        <p className="max-w-3xl text-sm leading-relaxed text-slate-600 sm:text-base">
          PocketPass is intentionally defaulted to Stellar Testnet for the hackathon so judges and users can test Passkey vaults, 2-step SAS invites, pause/unpause, and Protocol 30 CAP-84 routing with zero real-fund risk. Mainnet endpoints and native asset contracts are already wired in{" "}
          <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-xs text-slate-800">
            src/lib/stellar-config.ts
          </code>
          . Below is the 5-milestone plan from hackathon build to Mainnet production.
        </p>
        <div className="flex flex-wrap gap-2 pt-1">
          <Link href="/sandbox" className="action primary">
            <FlaskConical size={16} /> Try 60s Sandbox (Testnet)
          </Link>
          <Link href="/" className="action secondary">
            <ArrowLeft size={16} /> Back to Owner Studio
          </Link>
        </div>
      </section>

      <section className="space-y-4">
        <div className="px-1">
          <h2 className="section-title">5-Milestone Roadmap to Mainnet Production</h2>
          <p className="mt-1 text-sm text-slate-600">
            Planned upgrades required before opening PocketPass to real user funds on Stellar Mainnet.
          </p>
        </div>
        <div className="grid gap-4">
          {MILESTONES.map((milestone) => {
            const Icon = milestone.icon;
            return (
              <article key={milestone.number} className="panel space-y-2.5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex items-start gap-3">
                    <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-xl bg-slate-900 font-mono text-xs font-bold text-white">
                      {milestone.number}
                    </span>
                    <div>
                      <h3 className="flex items-center gap-2 text-base font-bold text-slate-900">
                        <Icon size={16} className="shrink-0 text-brand" />
                        {milestone.title}
                      </h3>
                      <p className="mt-1.5 max-w-3xl text-sm leading-relaxed text-slate-600">
                        {milestone.description}
                      </p>
                    </div>
                  </div>
                  <span
                    className={`inline-flex shrink-0 items-center rounded-full border px-2.5 py-1 text-xs font-semibold ${milestone.statusClass}`}
                  >
                    {milestone.status}
                  </span>
                </div>
              </article>
            );
          })}
        </div>
      </section>

      <section className="panel space-y-4">
        <div>
          <h2 className="section-title">Already Configured for Mainnet</h2>
          <p className="mt-1 text-sm text-slate-600">
            Live constants read directly from{" "}
            <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-xs text-slate-800">
              STELLAR_NETWORKS.mainnet
            </code>{" "}
            compared against the default Testnet environment.
          </p>
        </div>
        <div className="overflow-x-auto rounded-2xl border border-line bg-white">
          <table className="w-full min-w-[680px] border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-line bg-slate-50 text-slate-600">
                <th className="px-4 py-3 font-semibold">Setting</th>
                <th className="px-4 py-3 font-semibold">Testnet (default)</th>
                <th className="px-4 py-3 font-semibold">Mainnet (pre-configured)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {configRows.map((row) => (
                <tr key={row.label} className="align-top">
                  <td className="px-4 py-3 font-semibold text-slate-900">
                    {row.label}
                  </td>
                  <td className="break-all px-4 py-3 font-mono text-slate-600">
                    {row.testnet}
                  </td>
                  <td className="break-all px-4 py-3 font-mono text-slate-800">
                    {row.mainnet}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <footer className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 py-3 text-center text-xs font-medium text-slate-600">
        <span>PocketPass · Testnet-to-Mainnet Roadmap</span>
        <span aria-hidden="true">·</span>
        <Link href="/" className="underline decoration-slate-300 underline-offset-4 transition hover:text-slate-900">
          Owner Studio
        </Link>
        <span aria-hidden="true">·</span>
        <Link href="/sandbox" className="underline decoration-slate-300 underline-offset-4 transition hover:text-slate-900">
          60s Judge Sandbox
        </Link>
      </footer>
    </main>
  );
}
