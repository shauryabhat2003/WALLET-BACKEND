import { randomUUID } from "node:crypto";
import { IdempotencyStore } from "./idempotency-store.js";

interface Account {
  id: string;
  balancePaise: number;
}

export interface TransferReceipt {
  transferId: string;
  fromAccountId: string;
  toAccountId: string;
  amountPaise: number;
  fromBalancePaise: number;
  toBalancePaise: number;
}

export class WalletError extends Error {
  constructor(
    message: string,
    readonly statusCode: number,
    readonly code: string,
  ) {
    super(message);
    this.name = "WalletError";
  }
}

export class WalletService {
  private readonly accounts = new Map<string, Account>();
  private readonly idempotency = new IdempotencyStore<TransferReceipt>();

  createAccount(): Account {
    const account = { id: randomUUID(), balancePaise: 0 };
    this.accounts.set(account.id, account);
    return { ...account };
  }

  deposit(accountId: string, amountPaise: number): Account {
    this.validateAmount(amountPaise);
    const account = this.findAccount(accountId);
    if (!Number.isSafeInteger(account.balancePaise + amountPaise)) {
      throw new WalletError("The resulting balance is too large.", 400, "AMOUNT_TOO_LARGE");
    }
    account.balancePaise += amountPaise;
    return { ...account };
  }

  getBalance(accountId: string): Account {
    return { ...this.findAccount(accountId) };
  }

  transfer(
    fromAccountId: string,
    toAccountId: string,
    amountPaise: number,
    idempotencyKey?: string,
  ): TransferReceipt {
    this.validateAmount(amountPaise);
    if (fromAccountId === toAccountId) {
      throw new WalletError("Source and destination accounts must be different.", 400, "SAME_ACCOUNT");
    }

    const fingerprint = JSON.stringify({ fromAccountId, toAccountId, amountPaise });
    if (idempotencyKey !== undefined) {
      const previous = this.idempotency.get(idempotencyKey);
      if (previous) {
        if (previous.fingerprint !== fingerprint) {
          throw new WalletError(
            "This idempotency key was already used for a different transfer.",
            409,
            "IDEMPOTENCY_KEY_REUSED",
          );
        }
        return { ...previous.result };
      }
    }

    const from = this.findAccount(fromAccountId);
    const to = this.findAccount(toAccountId);
    if (from.balancePaise < amountPaise) {
      throw new WalletError("Insufficient funds.", 409, "INSUFFICIENT_FUNDS");
    }
    if (!Number.isSafeInteger(to.balancePaise + amountPaise)) {
      throw new WalletError("The resulting balance is too large.", 400, "AMOUNT_TOO_LARGE");
    }

    // No await occurs between these changes, so one request cannot observe a half-applied transfer.
    from.balancePaise -= amountPaise;
    to.balancePaise += amountPaise;
    const receipt: TransferReceipt = {
      transferId: randomUUID(),
      fromAccountId,
      toAccountId,
      amountPaise,
      fromBalancePaise: from.balancePaise,
      toBalancePaise: to.balancePaise,
    };
    if (idempotencyKey !== undefined) {
      this.idempotency.set(idempotencyKey, fingerprint, receipt);
    }
    return receipt;
  }

  private findAccount(accountId: string): Account {
    const account = this.accounts.get(accountId);
    if (!account) {
      throw new WalletError("Account not found.", 404, "ACCOUNT_NOT_FOUND");
    }
    return account;
  }

  private validateAmount(amountPaise: number): void {
    if (!Number.isSafeInteger(amountPaise) || amountPaise <= 0) {
      throw new WalletError("amountPaise must be a positive safe integer.", 400, "INVALID_AMOUNT");
    }
  }
}
