/**
 * local.ts — the table on one computer (today's): every account the table
 * reaches is an account on this computer, and its records are its vault file
 * (vault.json, or vault.backup.json if that's half-written). A transport
 * (transport.ts); the open account's own vault is the main window's to write.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { TableChange } from '../../shared/ipc';
import type { RecordsView } from '../../shared/table/protocol';
import { accountDir, getRegistry } from '../accounts';
import { replaceFileSync } from '../files';
import { applyChanges, type TableAccount, type TableTransport, type VaultFile } from './transport';

const vaultFileOf = (accountId: string) => {
  const dir = accountDir(accountId);
  return dir ? path.join(dir, 'vault.json') : null;
};

export class LocalTransport implements TableTransport {
  /** Changes a vault file couldn't take just then (it was held open by something else for too long): written with the next ones, or a moment later. */
  private readonly pending = new Map<string, TableChange[]>();

  accounts(): TableAccount[] {
    return getRegistry().accounts.map((a) => ({ id: a.id, name: a.name, email: a.email }));
  }

  read(accountId: string): VaultFile | null {
    const file = vaultFileOf(accountId);
    if (!file) return null;
    for (const name of [file, path.join(path.dirname(file), 'vault.backup.json')]) {
      try {
        return JSON.parse(fs.readFileSync(name, 'utf8')) as VaultFile;
      } catch {
        // missing or half-written: try the backup
      }
    }
    return null;
  }

  owed(accountId: string): TableChange[] {
    return this.pending.get(accountId) ?? [];
  }

  deliver(view: RecordsView) {
    this.write(view.to, view.changes, view.version);
  }

  /** A file that can't be written just now (Windows: something else has it open) keeps its changes for the next write, tried again in a second. */
  private write(accountId: string, fresh: TableChange[], version?: number) {
    const changes = [...(this.pending.get(accountId) ?? []), ...fresh];
    this.pending.delete(accountId);
    try {
      this.writeNow(accountId, changes, version);
    } catch (error) {
      console.error(`Could not write changes into the vault of ${accountId}; trying again shortly.`, error);
      this.pending.set(accountId, changes);
      setTimeout(() => this.pending.has(accountId) && this.write(accountId, [], version), 1000);
    }
  }

  private writeNow(accountId: string, changes: TableChange[], version?: number) {
    const file = vaultFileOf(accountId);
    if (!file) return;
    const vault = this.read(accountId) ?? (version ? ({ version } as VaultFile) : null);
    if (!vault || !applyChanges(vault, changes)) return;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(`${file}.tmp`, JSON.stringify(vault), 'utf8');
    replaceFileSync(`${file}.tmp`, file);
  }
}
