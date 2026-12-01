export interface StoredTransfer<T> {
  fingerprint: string;
  result: T;
}

export class IdempotencyStore<T> {
  private readonly entries = new Map<string, StoredTransfer<T>>();

  get(key: string): StoredTransfer<T> | undefined {
    return this.entries.get(key);
  }

  set(key: string, fingerprint: string, result: T): void {
    this.entries.set(key, { fingerprint, result });
  }
}
