#![no_std]

use soroban_sdk::{
    auth::Context, contract, contracterror, contractevent, contractimpl, contracttype,
    panic_with_error, symbol_short, Address, Env, TryFromVal, Vec,
};
use stellar_accounts::policies::spending_limit::{
    self, SpendingLimitAccountParams, SpendingLimitData, SPENDING_LIMIT_EXTEND_AMOUNT,
    SPENDING_LIMIT_TTL_THRESHOLD,
};
use stellar_accounts::policies::Policy;
use stellar_accounts::smart_account::{ContextRule, Signer};

#[contracterror]
#[derive(Copy, Clone, Debug, PartialEq)]
#[repr(u32)]
pub enum PausableSpendingLimitError {
    /// Spending is currently paused by the vault owner.
    PassPaused = 3250,
    /// Single transfer amount exceeds the configured per-transaction cap.
    PerTxLimitExceeded = 3251,
    /// Transfer destination is not in the configured merchant allowlist.
    RecipientNotAllowed = 3252,
    /// Per-transaction limit must be zero (unlimited) or positive.
    InvalidPerTxLimit = 3253,
}

#[contracttype]
pub enum PausableStorageKey {
    Paused(Address, u32),
    MaxPerTx(Address, u32),
    AllowedRecipients(Address, u32),
}

#[contractevent]
#[derive(Clone, Debug)]
pub struct SpendingLimitPaused {
    #[topic]
    pub smart_account: Address,
    pub context_rule_id: u32,
}

#[contractevent]
#[derive(Clone, Debug)]
pub struct SpendingLimitUnpaused {
    #[topic]
    pub smart_account: Address,
    pub context_rule_id: u32,
}

#[contractevent]
#[derive(Clone, Debug)]
pub struct PerTxLimitUpdated {
    #[topic]
    pub smart_account: Address,
    pub context_rule_id: u32,
    pub max_per_tx: i128,
}

#[contractevent]
#[derive(Clone, Debug)]
pub struct AllowedRecipientsUpdated {
    #[topic]
    pub smart_account: Address,
    pub context_rule_id: u32,
    pub count: u32,
}

#[contract]
pub struct PausableSpendingLimitContract;

#[contractimpl]
impl Policy for PausableSpendingLimitContract {
    type AccountParams = SpendingLimitAccountParams;

    fn enforce(
        e: &Env,
        context: Context,
        authenticated_signers: Vec<Signer>,
        context_rule: ContextRule,
        smart_account: Address,
    ) {
        if read_paused(e, &smart_account, context_rule.id) {
            panic_with_error!(e, PausableSpendingLimitError::PassPaused);
        }

        if let Context::Contract(ref cc) = context {
            if cc.fn_name == symbol_short!("transfer") && cc.args.len() >= 3 {
                let max_per_tx = read_max_per_tx(e, &smart_account, context_rule.id);
                if max_per_tx > 0 {
                    if let Some(amount_val) = cc.args.get(2) {
                        if let Ok(amount) = i128::try_from_val(e, &amount_val) {
                            if amount > max_per_tx {
                                panic_with_error!(e, PausableSpendingLimitError::PerTxLimitExceeded);
                            }
                        }
                    }
                }

                let allowed = read_allowed_recipients(e, &smart_account, context_rule.id);
                if !allowed.is_empty() {
                    if let Some(to_val) = cc.args.get(1) {
                        if let Ok(to) = Address::try_from_val(e, &to_val) {
                            if !allowed.contains(&to) {
                                panic_with_error!(
                                    e,
                                    PausableSpendingLimitError::RecipientNotAllowed
                                );
                            }
                        }
                    }
                }
            }
        }

        // Auth is enforced by spending_limit::enforce (calling require_auth twice in one frame panics).
        spending_limit::enforce(
            e,
            &context,
            &authenticated_signers,
            &context_rule,
            &smart_account,
        );
    }

    fn install(
        e: &Env,
        install_params: Self::AccountParams,
        context_rule: ContextRule,
        smart_account: Address,
    ) {
        // Auth is enforced by spending_limit::install.
        spending_limit::install(e, &install_params, &context_rule, &smart_account);
        write_paused(e, &smart_account, context_rule.id, false);
    }

    fn uninstall(e: &Env, context_rule: ContextRule, smart_account: Address) {
        // Auth is enforced first by spending_limit::uninstall before removing policy state.
        spending_limit::uninstall(e, &context_rule, &smart_account);
        e.storage()
            .persistent()
            .remove(&PausableStorageKey::Paused(smart_account.clone(), context_rule.id));
        e.storage()
            .persistent()
            .remove(&PausableStorageKey::MaxPerTx(smart_account.clone(), context_rule.id));
        e.storage()
            .persistent()
            .remove(&PausableStorageKey::AllowedRecipients(
                smart_account,
                context_rule.id,
            ));
    }
}

#[contractimpl]
impl PausableSpendingLimitContract {
    /// Pauses spending for a context rule without deleting its rule or resetting spent history.
    pub fn pause(e: &Env, context_rule_id: u32, smart_account: Address) {
        smart_account.require_auth();
        let _ = spending_limit::get_spending_limit_data(e, context_rule_id, &smart_account);
        write_paused(e, &smart_account, context_rule_id, true);
        SpendingLimitPaused {
            smart_account,
            context_rule_id,
        }
        .publish(e);
    }

    /// Resumes spending for a context rule while preserving its rolling-window spent history.
    pub fn unpause(e: &Env, context_rule_id: u32, smart_account: Address) {
        smart_account.require_auth();
        let _ = spending_limit::get_spending_limit_data(e, context_rule_id, &smart_account);
        write_paused(e, &smart_account, context_rule_id, false);
        SpendingLimitUnpaused {
            smart_account,
            context_rule_id,
        }
        .publish(e);
    }

    /// Returns whether spending is currently paused for the given context rule.
    pub fn is_paused(e: &Env, context_rule_id: u32, smart_account: Address) -> bool {
        read_paused(e, &smart_account, context_rule_id)
    }

    /// Configures a per-transaction cap (0 clears the cap). Negative values fail with InvalidPerTxLimit (3253).
    pub fn set_max_per_tx(e: &Env, context_rule_id: u32, max_per_tx: i128, smart_account: Address) {
        smart_account.require_auth();
        let _ = spending_limit::get_spending_limit_data(e, context_rule_id, &smart_account);
        if max_per_tx < 0 {
            panic_with_error!(e, PausableSpendingLimitError::InvalidPerTxLimit);
        }
        let key = PausableStorageKey::MaxPerTx(smart_account.clone(), context_rule_id);
        if max_per_tx == 0 {
            e.storage().persistent().remove(&key);
        } else {
            e.storage().persistent().set(&key, &max_per_tx);
            e.storage().persistent().extend_ttl(
                &key,
                SPENDING_LIMIT_TTL_THRESHOLD,
                SPENDING_LIMIT_EXTEND_AMOUNT,
            );
        }
        PerTxLimitUpdated {
            smart_account,
            context_rule_id,
            max_per_tx,
        }
        .publish(e);
    }

    /// Returns the configured per-transaction cap (0 means no per-tx cap).
    pub fn get_max_per_tx(e: &Env, context_rule_id: u32, smart_account: Address) -> i128 {
        read_max_per_tx(e, &smart_account, context_rule_id)
    }

    /// Configures an optional recipient/merchant allowlist. An empty Vec allows any destination.
    pub fn set_allowed_recipients(
        e: &Env,
        context_rule_id: u32,
        recipients: Vec<Address>,
        smart_account: Address,
    ) {
        smart_account.require_auth();
        let _ = spending_limit::get_spending_limit_data(e, context_rule_id, &smart_account);
        let key = PausableStorageKey::AllowedRecipients(smart_account.clone(), context_rule_id);
        let count = recipients.len();
        if recipients.is_empty() {
            e.storage().persistent().remove(&key);
        } else {
            e.storage().persistent().set(&key, &recipients);
            e.storage().persistent().extend_ttl(
                &key,
                SPENDING_LIMIT_TTL_THRESHOLD,
                SPENDING_LIMIT_EXTEND_AMOUNT,
            );
        }
        AllowedRecipientsUpdated {
            smart_account,
            context_rule_id,
            count,
        }
        .publish(e);
    }

    /// Returns the configured recipient allowlist (empty Vec means unrestricted).
    pub fn get_allowed_recipients(
        e: &Env,
        context_rule_id: u32,
        smart_account: Address,
    ) -> Vec<Address> {
        read_allowed_recipients(e, &smart_account, context_rule_id)
    }

    /// Returns the underlying OpenZeppelin SpendingLimitData for the context rule.
    pub fn get_spending_limit_data(
        e: &Env,
        context_rule_id: u32,
        smart_account: Address,
    ) -> SpendingLimitData {
        spending_limit::get_spending_limit_data(e, context_rule_id, &smart_account)
    }

    /// Updates the spending limit without deleting the rule or resetting spent history.
    pub fn set_spending_limit(
        e: &Env,
        spending_limit_amount: i128,
        context_rule: ContextRule,
        smart_account: Address,
    ) {
        spending_limit::set_spending_limit(e, spending_limit_amount, &context_rule, &smart_account);
    }
}

fn read_paused(e: &Env, smart_account: &Address, context_rule_id: u32) -> bool {
    let key = PausableStorageKey::Paused(smart_account.clone(), context_rule_id);
    e.storage()
        .persistent()
        .get(&key)
        .inspect(|_| {
            e.storage().persistent().extend_ttl(
                &key,
                SPENDING_LIMIT_TTL_THRESHOLD,
                SPENDING_LIMIT_EXTEND_AMOUNT,
            );
        })
        .unwrap_or(false)
}

fn write_paused(e: &Env, smart_account: &Address, context_rule_id: u32, paused: bool) {
    let key = PausableStorageKey::Paused(smart_account.clone(), context_rule_id);
    e.storage().persistent().set(&key, &paused);
    e.storage().persistent().extend_ttl(
        &key,
        SPENDING_LIMIT_TTL_THRESHOLD,
        SPENDING_LIMIT_EXTEND_AMOUNT,
    );
}

fn read_max_per_tx(e: &Env, smart_account: &Address, context_rule_id: u32) -> i128 {
    let key = PausableStorageKey::MaxPerTx(smart_account.clone(), context_rule_id);
    e.storage()
        .persistent()
        .get(&key)
        .inspect(|_| {
            e.storage().persistent().extend_ttl(
                &key,
                SPENDING_LIMIT_TTL_THRESHOLD,
                SPENDING_LIMIT_EXTEND_AMOUNT,
            );
        })
        .unwrap_or(0)
}

fn read_allowed_recipients(
    e: &Env,
    smart_account: &Address,
    context_rule_id: u32,
) -> Vec<Address> {
    let key = PausableStorageKey::AllowedRecipients(smart_account.clone(), context_rule_id);
    e.storage()
        .persistent()
        .get(&key)
        .inspect(|_| {
            e.storage().persistent().extend_ttl(
                &key,
                SPENDING_LIMIT_TTL_THRESHOLD,
                SPENDING_LIMIT_EXTEND_AMOUNT,
            );
        })
        .unwrap_or_else(|| Vec::new(e))
}

#[cfg(test)]
mod test {
    use super::*;
    use soroban_sdk::{
        auth::ContractContext,
        symbol_short,
        testutils::{Address as _, Ledger},
        vec, IntoVal, String,
    };
    use stellar_accounts::smart_account::ContextRuleType;

    fn make_context_rule(e: &Env, id: u32, token: &Address) -> ContextRule {
        ContextRule {
            id,
            context_type: ContextRuleType::CallContract(token.clone()),
            name: String::from_str(e, "Tina"),
            signers: Vec::new(e),
            signer_ids: Vec::new(e),
            policies: Vec::new(e),
            policy_ids: Vec::new(e),
            valid_until: None,
        }
    }

    fn make_transfer_context(
        e: &Env,
        token: &Address,
        from: &Address,
        to: &Address,
        amount: i128,
    ) -> Context {
        Context::Contract(ContractContext {
            contract: token.clone(),
            fn_name: symbol_short!("transfer"),
            args: vec![e, from.into_val(e), to.into_val(e), amount.into_val(e)],
        })
    }

    fn make_signers(e: &Env, addr: &Address) -> Vec<Signer> {
        vec![e, Signer::Delegated(addr.clone())]
    }

    fn assert_contract_error(
        res: Result<Result<(), soroban_sdk::ConversionError>, Result<soroban_sdk::Error, soroban_sdk::InvokeError>>,
        err: PausableSpendingLimitError,
    ) {
        assert_eq!(res, Err(Ok(soroban_sdk::Error::from_contract_error(err as u32))));
    }

    #[test]
    fn pause_and_unpause_preserve_spent_history() {
        let e = Env::default();
        e.mock_all_auths();
        e.ledger().set_sequence_number(1000);

        let contract_id = e.register(PausableSpendingLimitContract, ());
        let client = PausableSpendingLimitContractClient::new(&e, &contract_id);

        let smart_account = Address::generate(&e);
        let token = Address::generate(&e);
        let recipient = Address::generate(&e);
        let rule = make_context_rule(&e, 1, &token);
        let signers = make_signers(&e, &recipient);

        client.install(
            &SpendingLimitAccountParams {
                spending_limit: 50_000_000,
                period_ledgers: 17_280,
            },
            &rule,
            &smart_account,
        );
        assert!(!client.is_paused(&1, &smart_account));

        client.enforce(
            &make_transfer_context(&e, &token, &smart_account, &recipient, 15_000_000),
            &signers,
            &rule,
            &smart_account,
        );
        assert_eq!(
            client.get_spending_limit_data(&1, &smart_account).cached_total_spent,
            15_000_000
        );

        client.pause(&1, &smart_account);
        assert!(client.is_paused(&1, &smart_account));

        let paused_res = client.try_enforce(
            &make_transfer_context(&e, &token, &smart_account, &recipient, 5_000_000),
            &signers,
            &rule,
            &smart_account,
        );
        assert!(paused_res.is_err());

        client.unpause(&1, &smart_account);
        assert!(!client.is_paused(&1, &smart_account));
        assert_eq!(
            client.get_spending_limit_data(&1, &smart_account).cached_total_spent,
            15_000_000
        );

        client.enforce(
            &make_transfer_context(&e, &token, &smart_account, &recipient, 35_000_000),
            &signers,
            &rule,
            &smart_account,
        );
        assert_eq!(
            client.get_spending_limit_data(&1, &smart_account).cached_total_spent,
            50_000_000
        );

        assert!(client
            .try_enforce(
                &make_transfer_context(&e, &token, &smart_account, &recipient, 1_000_000),
                &signers,
                &rule,
                &smart_account,
            )
            .is_err());

        e.ledger().set_sequence_number(1000 + 17_280);
        client.enforce(
            &make_transfer_context(&e, &token, &smart_account, &recipient, 10_000_000),
            &signers,
            &rule,
            &smart_account,
        );
        assert_eq!(
            client.get_spending_limit_data(&1, &smart_account).cached_total_spent,
            10_000_000
        );

        client.pause(&1, &smart_account);
        client.uninstall(&rule, &smart_account);
        assert!(!client.is_paused(&1, &smart_account));
    }

    #[test]
    fn pause_nonexistent_rule_fails() {
        let e = Env::default();
        e.mock_all_auths();
        let contract_id = e.register(PausableSpendingLimitContract, ());
        let client = PausableSpendingLimitContractClient::new(&e, &contract_id);
        let smart_account = Address::generate(&e);

        assert!(client.try_pause(&99, &smart_account).is_err());
    }

    #[test]
    fn unauthorized_caller_rejected_on_pause_unpause_and_set_limit() {
        let e = Env::default();
        e.mock_all_auths();
        e.ledger().set_sequence_number(1000);

        let contract_id = e.register(PausableSpendingLimitContract, ());
        let client = PausableSpendingLimitContractClient::new(&e, &contract_id);
        let smart_account = Address::generate(&e);
        let token = Address::generate(&e);
        let rule = make_context_rule(&e, 1, &token);

        client.install(
            &SpendingLimitAccountParams {
                spending_limit: 50_000_000,
                period_ledgers: 17_280,
            },
            &rule,
            &smart_account,
        );

        e.mock_auths(&[]);
        assert!(client.try_pause(&1, &smart_account).is_err());
        assert!(client.try_unpause(&1, &smart_account).is_err());
        assert!(client
            .try_set_spending_limit(&25_000_000, &rule, &smart_account)
            .is_err());
    }

    #[test]
    fn spend_while_paused_returns_pass_paused_3250_without_mutating_history() {
        let e = Env::default();
        e.mock_all_auths();
        e.ledger().set_sequence_number(1000);

        let contract_id = e.register(PausableSpendingLimitContract, ());
        let client = PausableSpendingLimitContractClient::new(&e, &contract_id);
        let smart_account = Address::generate(&e);
        let token = Address::generate(&e);
        let recipient = Address::generate(&e);
        let rule = make_context_rule(&e, 1, &token);
        let signers = make_signers(&e, &recipient);

        client.install(
            &SpendingLimitAccountParams {
                spending_limit: 50_000_000,
                period_ledgers: 17_280,
            },
            &rule,
            &smart_account,
        );

        client.enforce(
            &make_transfer_context(&e, &token, &smart_account, &recipient, 15_000_000),
            &signers,
            &rule,
            &smart_account,
        );
        client.pause(&1, &smart_account);

        assert_contract_error(
            client.try_enforce(
                &make_transfer_context(&e, &token, &smart_account, &recipient, 5_000_000),
                &signers,
                &rule,
                &smart_account,
            ),
            PausableSpendingLimitError::PassPaused,
        );
        assert_eq!(
            client.get_spending_limit_data(&1, &smart_account).cached_total_spent,
            15_000_000
        );
    }

    #[test]
    fn rolling_window_boundary_across_pause_mid_window_vs_post_window() {
        let e = Env::default();
        e.mock_all_auths();
        e.ledger().set_sequence_number(1000);

        let contract_id = e.register(PausableSpendingLimitContract, ());
        let client = PausableSpendingLimitContractClient::new(&e, &contract_id);
        let smart_account = Address::generate(&e);
        let token = Address::generate(&e);
        let recipient = Address::generate(&e);
        let rule = make_context_rule(&e, 1, &token);
        let signers = make_signers(&e, &recipient);

        client.install(
            &SpendingLimitAccountParams {
                spending_limit: 50_000_000,
                period_ledgers: 17_280,
            },
            &rule,
            &smart_account,
        );

        client.enforce(
            &make_transfer_context(&e, &token, &smart_account, &recipient, 20_000_000),
            &signers,
            &rule,
            &smart_account,
        );

        e.ledger().set_sequence_number(1500);
        client.pause(&1, &smart_account);
        e.ledger().set_sequence_number(5000);
        client.unpause(&1, &smart_account);

        assert!(client
            .try_enforce(
                &make_transfer_context(&e, &token, &smart_account, &recipient, 40_000_000),
                &signers,
                &rule,
                &smart_account,
            )
            .is_err());
        client.enforce(
            &make_transfer_context(&e, &token, &smart_account, &recipient, 30_000_000),
            &signers,
            &rule,
            &smart_account,
        );

        client.pause(&1, &smart_account);
        e.ledger().set_sequence_number(5000 + 17_280);
        client.unpause(&1, &smart_account);

        client.enforce(
            &make_transfer_context(&e, &token, &smart_account, &recipient, 50_000_000),
            &signers,
            &rule,
            &smart_account,
        );
        assert_eq!(
            client.get_spending_limit_data(&1, &smart_account).cached_total_spent,
            50_000_000
        );
    }

    #[test]
    fn uninstall_clears_paused_flag_and_reinstall_starts_unpaused() {
        let e = Env::default();
        e.mock_all_auths();
        e.ledger().set_sequence_number(1000);

        let contract_id = e.register(PausableSpendingLimitContract, ());
        let client = PausableSpendingLimitContractClient::new(&e, &contract_id);
        let smart_account = Address::generate(&e);
        let token = Address::generate(&e);
        let recipient = Address::generate(&e);
        let rule = make_context_rule(&e, 1, &token);
        let signers = make_signers(&e, &recipient);

        client.install(
            &SpendingLimitAccountParams {
                spending_limit: 50_000_000,
                period_ledgers: 17_280,
            },
            &rule,
            &smart_account,
        );
        client.pause(&1, &smart_account);
        client.uninstall(&rule, &smart_account);
        assert!(!client.is_paused(&1, &smart_account));

        client.install(
            &SpendingLimitAccountParams {
                spending_limit: 50_000_000,
                period_ledgers: 17_280,
            },
            &rule,
            &smart_account,
        );
        assert!(!client.is_paused(&1, &smart_account));
        client.enforce(
            &make_transfer_context(&e, &token, &smart_account, &recipient, 10_000_000),
            &signers,
            &rule,
            &smart_account,
        );
    }

    #[test]
    fn multi_rule_and_multi_account_storage_isolation() {
        let e = Env::default();
        e.mock_all_auths();
        e.ledger().set_sequence_number(1000);

        let contract_id = e.register(PausableSpendingLimitContract, ());
        let client = PausableSpendingLimitContractClient::new(&e, &contract_id);
        let acct_a = Address::generate(&e);
        let acct_b = Address::generate(&e);
        let token = Address::generate(&e);
        let recipient = Address::generate(&e);
        let rule_1 = make_context_rule(&e, 1, &token);
        let rule_2 = make_context_rule(&e, 2, &token);
        let signers = make_signers(&e, &recipient);
        let params = SpendingLimitAccountParams {
            spending_limit: 50_000_000,
            period_ledgers: 17_280,
        };

        client.install(&params, &rule_1, &acct_a);
        client.install(&params, &rule_2, &acct_a);
        client.install(&params, &rule_1, &acct_b);

        client.pause(&1, &acct_a);
        assert!(client.is_paused(&1, &acct_a));
        assert!(!client.is_paused(&2, &acct_a));
        assert!(!client.is_paused(&1, &acct_b));

        assert_contract_error(
            client.try_enforce(
                &make_transfer_context(&e, &token, &acct_a, &recipient, 5_000_000),
                &signers,
                &rule_1,
                &acct_a,
            ),
            PausableSpendingLimitError::PassPaused,
        );

        client.enforce(
            &make_transfer_context(&e, &token, &acct_a, &recipient, 5_000_000),
            &signers,
            &rule_2,
            &acct_a,
        );
        client.enforce(
            &make_transfer_context(&e, &token, &acct_b, &recipient, 5_000_000),
            &signers,
            &rule_1,
            &acct_b,
        );
    }

    #[test]
    fn overspend_rejection_preserves_remaining_allowance() {
        let e = Env::default();
        e.mock_all_auths();
        e.ledger().set_sequence_number(1000);

        let contract_id = e.register(PausableSpendingLimitContract, ());
        let client = PausableSpendingLimitContractClient::new(&e, &contract_id);
        let smart_account = Address::generate(&e);
        let token = Address::generate(&e);
        let recipient = Address::generate(&e);
        let rule = make_context_rule(&e, 1, &token);
        let signers = make_signers(&e, &recipient);

        client.install(
            &SpendingLimitAccountParams {
                spending_limit: 50_000_000,
                period_ledgers: 17_280,
            },
            &rule,
            &smart_account,
        );

        client.enforce(
            &make_transfer_context(&e, &token, &smart_account, &recipient, 20_000_000),
            &signers,
            &rule,
            &smart_account,
        );
        assert!(client
            .try_enforce(
                &make_transfer_context(&e, &token, &smart_account, &recipient, 40_000_000),
                &signers,
                &rule,
                &smart_account,
            )
            .is_err());
        assert_eq!(
            client.get_spending_limit_data(&1, &smart_account).cached_total_spent,
            20_000_000
        );

        client.enforce(
            &make_transfer_context(&e, &token, &smart_account, &recipient, 30_000_000),
            &signers,
            &rule,
            &smart_account,
        );
        assert_eq!(
            client.get_spending_limit_data(&1, &smart_account).cached_total_spent,
            50_000_000
        );
    }

    #[test]
    fn set_spending_limit_updates_cap_without_resetting_spent_history() {
        let e = Env::default();
        e.mock_all_auths();
        e.ledger().set_sequence_number(1000);

        let contract_id = e.register(PausableSpendingLimitContract, ());
        let client = PausableSpendingLimitContractClient::new(&e, &contract_id);
        let smart_account = Address::generate(&e);
        let token = Address::generate(&e);
        let recipient = Address::generate(&e);
        let rule = make_context_rule(&e, 1, &token);
        let signers = make_signers(&e, &recipient);

        client.install(
            &SpendingLimitAccountParams {
                spending_limit: 50_000_000,
                period_ledgers: 17_280,
            },
            &rule,
            &smart_account,
        );
        client.enforce(
            &make_transfer_context(&e, &token, &smart_account, &recipient, 20_000_000),
            &signers,
            &rule,
            &smart_account,
        );

        client.set_spending_limit(&30_000_000, &rule, &smart_account);
        assert_eq!(
            client.get_spending_limit_data(&1, &smart_account).cached_total_spent,
            20_000_000
        );

        assert!(client
            .try_enforce(
                &make_transfer_context(&e, &token, &smart_account, &recipient, 15_000_000),
                &signers,
                &rule,
                &smart_account,
            )
            .is_err());
        client.enforce(
            &make_transfer_context(&e, &token, &smart_account, &recipient, 10_000_000),
            &signers,
            &rule,
            &smart_account,
        );
    }

    #[test]
    fn max_per_tx_blocks_oversized_single_tap_without_mutating_daily_spent() {
        let e = Env::default();
        e.mock_all_auths();
        e.ledger().set_sequence_number(1000);

        let contract_id = e.register(PausableSpendingLimitContract, ());
        let client = PausableSpendingLimitContractClient::new(&e, &contract_id);
        let smart_account = Address::generate(&e);
        let token = Address::generate(&e);
        let recipient = Address::generate(&e);
        let rule = make_context_rule(&e, 1, &token);
        let signers = make_signers(&e, &recipient);

        client.install(
            &SpendingLimitAccountParams {
                spending_limit: 50_000_000,
                period_ledgers: 17_280,
            },
            &rule,
            &smart_account,
        );
        client.set_max_per_tx(&1, &20_000_000, &smart_account);
        assert_eq!(client.get_max_per_tx(&1, &smart_account), 20_000_000);

        assert_contract_error(
            client.try_enforce(
                &make_transfer_context(&e, &token, &smart_account, &recipient, 30_000_000),
                &signers,
                &rule,
                &smart_account,
            ),
            PausableSpendingLimitError::PerTxLimitExceeded,
        );
        assert_eq!(
            client.get_spending_limit_data(&1, &smart_account).cached_total_spent,
            0
        );

        client.enforce(
            &make_transfer_context(&e, &token, &smart_account, &recipient, 15_000_000),
            &signers,
            &rule,
            &smart_account,
        );
        assert_eq!(
            client.get_spending_limit_data(&1, &smart_account).cached_total_spent,
            15_000_000
        );
    }

    #[test]
    fn max_per_tx_zero_clears_per_tx_cap() {
        let e = Env::default();
        e.mock_all_auths();
        e.ledger().set_sequence_number(1000);

        let contract_id = e.register(PausableSpendingLimitContract, ());
        let client = PausableSpendingLimitContractClient::new(&e, &contract_id);
        let smart_account = Address::generate(&e);
        let token = Address::generate(&e);
        let recipient = Address::generate(&e);
        let rule = make_context_rule(&e, 1, &token);
        let signers = make_signers(&e, &recipient);

        client.install(
            &SpendingLimitAccountParams {
                spending_limit: 50_000_000,
                period_ledgers: 17_280,
            },
            &rule,
            &smart_account,
        );
        assert_eq!(
            client.try_set_max_per_tx(&1, &-5, &smart_account),
            Err(Ok(soroban_sdk::Error::from_contract_error(
                PausableSpendingLimitError::InvalidPerTxLimit as u32
            )))
        );

        client.set_max_per_tx(&1, &10_000_000, &smart_account);
        client.set_max_per_tx(&1, &0, &smart_account);
        assert_eq!(client.get_max_per_tx(&1, &smart_account), 0);

        client.enforce(
            &make_transfer_context(&e, &token, &smart_account, &recipient, 40_000_000),
            &signers,
            &rule,
            &smart_account,
        );
    }

    #[test]
    fn allowed_recipients_blocks_unlisted_merchant_with_3252() {
        let e = Env::default();
        e.mock_all_auths();
        e.ledger().set_sequence_number(1000);

        let contract_id = e.register(PausableSpendingLimitContract, ());
        let client = PausableSpendingLimitContractClient::new(&e, &contract_id);
        let smart_account = Address::generate(&e);
        let token = Address::generate(&e);
        let merchant = Address::generate(&e);
        let stranger = Address::generate(&e);
        let rule = make_context_rule(&e, 1, &token);
        let signers = make_signers(&e, &merchant);

        client.install(
            &SpendingLimitAccountParams {
                spending_limit: 50_000_000,
                period_ledgers: 17_280,
            },
            &rule,
            &smart_account,
        );

        client.set_allowed_recipients(&1, &vec![&e, merchant.clone()], &smart_account);
        assert_eq!(client.get_allowed_recipients(&1, &smart_account).len(), 1);

        assert_contract_error(
            client.try_enforce(
                &make_transfer_context(&e, &token, &smart_account, &stranger, 10_000_000),
                &signers,
                &rule,
                &smart_account,
            ),
            PausableSpendingLimitError::RecipientNotAllowed,
        );

        client.enforce(
            &make_transfer_context(&e, &token, &smart_account, &merchant, 10_000_000),
            &signers,
            &rule,
            &smart_account,
        );

        // Clearing allowlist restores unrestricted destinations
        client.set_allowed_recipients(&1, &Vec::new(&e), &smart_account);
        assert_eq!(client.get_allowed_recipients(&1, &smart_account).len(), 0);
        client.enforce(
            &make_transfer_context(&e, &token, &smart_account, &stranger, 5_000_000),
            &signers,
            &rule,
            &smart_account,
        );
    }

    #[test]
    fn unauthorized_caller_rejected_on_max_per_tx_and_allowed_recipients() {
        let e = Env::default();
        e.mock_all_auths();
        e.ledger().set_sequence_number(1000);

        let contract_id = e.register(PausableSpendingLimitContract, ());
        let client = PausableSpendingLimitContractClient::new(&e, &contract_id);
        let smart_account = Address::generate(&e);
        let token = Address::generate(&e);
        let merchant = Address::generate(&e);
        let rule = make_context_rule(&e, 1, &token);

        client.install(
            &SpendingLimitAccountParams {
                spending_limit: 50_000_000,
                period_ledgers: 17_280,
            },
            &rule,
            &smart_account,
        );

        e.mock_auths(&[]);
        assert!(client
            .try_set_max_per_tx(&1, &10_000_000, &smart_account)
            .is_err());
        assert!(client
            .try_set_allowed_recipients(&1, &vec![&e, merchant], &smart_account)
            .is_err());
    }

    #[test]
    fn uninstall_clears_max_per_tx_and_allowed_recipients() {
        let e = Env::default();
        e.mock_all_auths();
        e.ledger().set_sequence_number(1000);

        let contract_id = e.register(PausableSpendingLimitContract, ());
        let client = PausableSpendingLimitContractClient::new(&e, &contract_id);
        let smart_account = Address::generate(&e);
        let token = Address::generate(&e);
        let merchant = Address::generate(&e);
        let rule = make_context_rule(&e, 1, &token);

        client.install(
            &SpendingLimitAccountParams {
                spending_limit: 50_000_000,
                period_ledgers: 17_280,
            },
            &rule,
            &smart_account,
        );
        client.set_max_per_tx(&1, &20_000_000, &smart_account);
        client.set_allowed_recipients(&1, &vec![&e, merchant], &smart_account);

        client.uninstall(&rule, &smart_account);
        assert_eq!(client.get_max_per_tx(&1, &smart_account), 0);
        assert_eq!(client.get_allowed_recipients(&1, &smart_account).len(), 0);

        client.install(
            &SpendingLimitAccountParams {
                spending_limit: 50_000_000,
                period_ledgers: 17_280,
            },
            &rule,
            &smart_account,
        );
        assert_eq!(client.get_max_per_tx(&1, &smart_account), 0);
        assert_eq!(client.get_allowed_recipients(&1, &smart_account).len(), 0);
    }

    #[test]
    fn i128_max_per_tx_cap_handles_boundary_without_overflow() {
        let e = Env::default();
        e.mock_all_auths();
        e.ledger().set_sequence_number(1000);

        let contract_id = e.register(PausableSpendingLimitContract, ());
        let client = PausableSpendingLimitContractClient::new(&e, &contract_id);
        let smart_account = Address::generate(&e);
        let token = Address::generate(&e);
        let recipient = Address::generate(&e);
        let rule = make_context_rule(&e, 1, &token);
        let signers = make_signers(&e, &recipient);

        client.install(
            &SpendingLimitAccountParams {
                spending_limit: 50_000_000,
                period_ledgers: 17_280,
            },
            &rule,
            &smart_account,
        );
        client.set_max_per_tx(&1, &i128::MAX, &smart_account);
        assert_eq!(client.get_max_per_tx(&1, &smart_account), i128::MAX);

        client.enforce(
            &make_transfer_context(&e, &token, &smart_account, &recipient, 10_000_000),
            &signers,
            &rule,
            &smart_account,
        );
        assert_eq!(
            client.get_spending_limit_data(&1, &smart_account).cached_total_spent,
            10_000_000
        );
    }

    #[test]
    fn rolling_period_reset_preserves_pause_and_max_per_tx() {
        let e = Env::default();
        e.mock_all_auths();
        e.ledger().set_sequence_number(1000);

        let contract_id = e.register(PausableSpendingLimitContract, ());
        let client = PausableSpendingLimitContractClient::new(&e, &contract_id);
        let smart_account = Address::generate(&e);
        let token = Address::generate(&e);
        let recipient = Address::generate(&e);
        let rule = make_context_rule(&e, 1, &token);
        let signers = make_signers(&e, &recipient);

        client.install(
            &SpendingLimitAccountParams {
                spending_limit: 50_000_000,
                period_ledgers: 100,
            },
            &rule,
            &smart_account,
        );
        client.set_max_per_tx(&1, &20_000_000, &smart_account);

        client.enforce(
            &make_transfer_context(&e, &token, &smart_account, &recipient, 15_000_000),
            &signers,
            &rule,
            &smart_account,
        );
        client.pause(&1, &smart_account);

        e.ledger().with_mut(|l| {
            l.sequence_number += 200;
        });

        assert!(client.is_paused(&1, &smart_account));
        assert_eq!(client.get_max_per_tx(&1, &smart_account), 20_000_000);

        client.unpause(&1, &smart_account);
        assert_contract_error(
            client.try_enforce(
                &make_transfer_context(&e, &token, &smart_account, &recipient, 25_000_000),
                &signers,
                &rule,
                &smart_account,
            ),
            PausableSpendingLimitError::PerTxLimitExceeded,
        );

        client.enforce(
            &make_transfer_context(&e, &token, &smart_account, &recipient, 20_000_000),
            &signers,
            &rule,
            &smart_account,
        );
        assert_eq!(
            client.get_spending_limit_data(&1, &smart_account).cached_total_spent,
            20_000_000
        );
    }
}
