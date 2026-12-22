import { describe, expect, it } from "vitest";
import {
  Account,
  Address,
  BASE_FEE,
  Keypair,
  Operation,
  TransactionBuilder,
  nativeToScVal,
  xdr,
} from "@stellar/stellar-sdk";
import { STELLAR_CONFIG } from "@/lib/stellar-config";
import { MAX_RELAY_FEE_STROOPS, validateRelayPayload } from "@/lib/relay-guard";

const SOURCE = Keypair.random().publicKey();
const XLM_SAC = STELLAR_CONFIG.contracts.nativeXlmSac;
const VAULT_CONTRACT = "CAVBF4GCGQEHN2SPOGATCJ5Y3RQYZSSCHKQMK6765P3G6BWRUXC24A5J";
const DEST_ACCOUNT = Keypair.random().publicKey();

function buildTxXdr(op: xdr.Operation, fee = BASE_FEE): string {
  return new TransactionBuilder(new Account(SOURCE, "1"), {
    fee,
    networkPassphrase: STELLAR_CONFIG.networkPassphrase,
  })
    .addOperation(op)
    .setTimeout(60)
    .build()
    .toXDR();
}

describe("validateRelayPayload", () => {
  it("allows InvokeHostFunction targeting PausableSpendingLimit pause", () => {
    const func = xdr.HostFunction.hostFunctionTypeInvokeContract(
      new xdr.InvokeContractArgs({
        contractAddress: Address.fromString(
          STELLAR_CONFIG.contracts.pausableSpendingLimit
        ).toScAddress(),
        functionName: "pause",
        args: [
          nativeToScVal(1, { type: "u32" }),
          Address.fromString(VAULT_CONTRACT).toScVal(),
        ],
      })
    );
    const txXdr = buildTxXdr(Operation.invokeHostFunction({ func, auth: [] }));
    expect(validateRelayPayload({ xdr: txXdr })).toEqual({ ok: true });
  });

  it("allows InvokeHostFunction targeting native XLM SAC transfer", () => {
    const func = xdr.HostFunction.hostFunctionTypeInvokeContract(
      new xdr.InvokeContractArgs({
        contractAddress: Address.fromString(XLM_SAC).toScAddress(),
        functionName: "transfer",
        args: [],
      })
    );
    expect(validateRelayPayload({ func: func.toXDR("base64") })).toEqual({ ok: true });
  });

  it("rejects disallowed methods such as mint on native XLM SAC", () => {
    const func = xdr.HostFunction.hostFunctionTypeInvokeContract(
      new xdr.InvokeContractArgs({
        contractAddress: Address.fromString(XLM_SAC).toScAddress(),
        functionName: "mint",
        args: [],
      })
    );
    const res = validateRelayPayload({ func: func.toXDR("base64") });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toContain("not permitted");
  });

  it("allows Smart Account add_context_rule on any C... vault address", () => {
    const func = xdr.HostFunction.hostFunctionTypeInvokeContract(
      new xdr.InvokeContractArgs({
        contractAddress: Address.fromString(VAULT_CONTRACT).toScAddress(),
        functionName: "add_context_rule",
        args: [],
      })
    );
    expect(validateRelayPayload({ func: func.toXDR("base64") })).toEqual({ ok: true });
  });

  it("rejects arbitrary execute on unlisted C... contracts", () => {
    const func = xdr.HostFunction.hostFunctionTypeInvokeContract(
      new xdr.InvokeContractArgs({
        contractAddress: Address.fromString(VAULT_CONTRACT).toScAddress(),
        functionName: "execute",
        args: [],
      })
    );
    const res = validateRelayPayload({ func: func.toXDR("base64") });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toContain("Unlisted contract");
  });

  it("rejects AccountMerge operations", () => {
    const txXdr = buildTxXdr(Operation.accountMerge({ destination: DEST_ACCOUNT }));
    const res = validateRelayPayload({ xdr: txXdr });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toContain("accountMerge");
  });

  it("rejects SetOptions operations", () => {
    const txXdr = buildTxXdr(Operation.setOptions({ homeDomain: "evil.example" }));
    const res = validateRelayPayload({ xdr: txXdr });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toContain("setOptions");
  });

  it("rejects unlisted contract calls with non-Smart-Account method", () => {
    const unlistedContract = "CCUXV2GVGQ2KVDUQBH66TINJW4TMMDAUM2PYJRSK6IP6M6OBLOYIO3Y7";
    const func = xdr.HostFunction.hostFunctionTypeInvokeContract(
      new xdr.InvokeContractArgs({
        contractAddress: Address.fromString(unlistedContract).toScAddress(),
        functionName: "drain_all",
        args: [],
      })
    );
    const res = validateRelayPayload({ func: func.toXDR("base64") });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toContain("Unlisted contract");
  });

  it("rejects malformed auth entries", () => {
    const func = xdr.HostFunction.hostFunctionTypeInvokeContract(
      new xdr.InvokeContractArgs({
        contractAddress: Address.fromString(XLM_SAC).toScAddress(),
        functionName: "transfer",
        args: [],
      })
    );
    const res = validateRelayPayload({
      func: func.toXDR("base64"),
      auth: ["invalid-auth-xdr!!!"],
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toContain("Malformed SorobanAuthorizationEntry");
  });

  it("rejects transactions exceeding MAX_RELAY_FEE_STROOPS", () => {
    const func = xdr.HostFunction.hostFunctionTypeInvokeContract(
      new xdr.InvokeContractArgs({
        contractAddress: Address.fromString(
          STELLAR_CONFIG.contracts.pausableSpendingLimit
        ).toScAddress(),
        functionName: "is_paused",
        args: [],
      })
    );
    const txXdr = buildTxXdr(
      Operation.invokeHostFunction({ func, auth: [] }),
      String(MAX_RELAY_FEE_STROOPS + 1)
    );
    const res = validateRelayPayload({ xdr: txXdr });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toContain("exceeds relay ceiling");
  });

  it("rejects malformed XDR", () => {
    const res = validateRelayPayload({ xdr: "not-valid-base64-xdr!!!" });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toContain("Malformed");
  });
});
