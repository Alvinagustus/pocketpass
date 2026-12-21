#![no_std]

use soroban_sdk::{
    auth::Context, contract, contracterror, contractevent, contractimpl, contracttype,
    panic_with_error, Address, Env, Vec,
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
}

#[contracttype]
pub enum PausableStorageKey {
    Paused(Address, u32),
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
        // Auth is enforced first by spending_limit::uninstall before removing pause state.
        spending_limit::uninstall(e, &context_rule, &smart_account);
        let pause_key = PausableStorageKey::Paused(smart_account.clone(), context_rule.id);
        e.storage().persistent().remove(&pause_key);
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

    fn make_transfer_context(e: &Env, token: &Address, from: &Address, to: &Address, amount: i128) -> Context {
        Context::Contract(ContractContext {
            contract: token.clone(),
            fn_name: symbol_short!("transfer"),
            args: vec![e, from.into_val(e), to.into_val(e), amount.into_val(e)],
        })
    }

    fn make_signers(e: &Env, addr: &Address) -> Vec<Signer> {
        vec![e, Signer::Delegated(addr.clone())]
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

        // Install with 5 XLM/day cap (50_000_000 stroops)
        client.install(
            &SpendingLimitAccountParams {
                spending_limit: 50_000_000,
                period_ledgers: 17_280,
            },
            &rule,
            &smart_account,
        );
        assert!(!client.is_paused(&1, &smart_account));

        // Spend 1.5 XLM
        client.enforce(
            &make_transfer_context(&e, &token, &smart_account, &recipient, 15_000_000),
            &signers,
            &rule,
            &smart_account,
        );
        let before_pause = client.get_spending_limit_data(&1, &smart_account);
        assert_eq!(before_pause.cached_total_spent, 15_000_000);

        // Pause
        client.pause(&1, &smart_account);
        assert!(client.is_paused(&1, &smart_account));

        // Spend while paused MUST fail with PassPaused (3250)
        let paused_res = client.try_enforce(
            &make_transfer_context(&e, &token, &smart_account, &recipient, 5_000_000),
            &signers,
            &rule,
            &smart_account,
        );
        assert!(paused_res.is_err());

        // Unpause
        client.unpause(&1, &smart_account);
        assert!(!client.is_paused(&1, &smart_account));

        // Spent history MUST still be 1.5 XLM (NOT reset to 0!)
        let after_unpause = client.get_spending_limit_data(&1, &smart_account);
        assert_eq!(after_unpause.cached_total_spent, 15_000_000);

        // Spend 3.5 XLM succeeds (1.5 + 3.5 = 5.0 XLM)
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

        // Spend 0.1 XLM MUST fail with SpendingLimitExceeded (3221)
        let over_res = client.try_enforce(
            &make_transfer_context(&e, &token, &smart_account, &recipient, 1_000_000),
            &signers,
            &rule,
            &smart_account,
        );
        assert!(over_res.is_err());

        // After 1 day (17280 ledgers), rolling window resets and spending works again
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

        // Uninstall cleans up paused state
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

        let res = client.try_pause(&99, &smart_account);
        assert!(res.is_err());
    }
}
