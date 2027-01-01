import { useEffect } from 'react';
import { UpdatesSetting } from '@/components/dialogs/UpdatesSetting';
import { BalladMark } from '@/components/shared/BalladMark';
import { Button } from '@/components/ui/button';
import { followAppUpdate } from '@/stores/appUpdate';

/**
 * In the app's place when the vault was saved by a newer Ballad: this one
 * can't read all of it, so it's neither opened nor written over
 * (stores/vault.ts, main/vault.ts). Updating Ballad opens it.
 */
export function NewerVault() {
  useEffect(() => followAppUpdate(), []);
  return (
    <main className="flex h-screen items-center justify-center p-8">
      <div className="flex w-full max-w-xl flex-col gap-6">
        <BalladMark className="size-14" />
        <div className="flex flex-col gap-2">
          <h1 className="text-2xl font-semibold">Update Ballad to open your vault</h1>
          <p className="text-muted-foreground">A newer version of Ballad saved it, and this one can’t read everything in it. Nothing has been changed: your work is as you left it.</p>
        </div>
        <UpdatesSetting />
        <div>
          <Button variant="outline" size="sm" onClick={() => window.api.vault.reveal()}>
            Show The Vault Folder
          </Button>
        </div>
      </div>
    </main>
  );
}
