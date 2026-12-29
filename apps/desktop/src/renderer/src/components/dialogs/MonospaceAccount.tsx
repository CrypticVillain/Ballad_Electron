import { CloudIcon, HardDriveIcon, KeyRoundIcon, LogOutIcon, MailIcon } from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Label } from '@/components/shared/bits';
import { Field, FIELD } from '@/components/shared/Field';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { accountName, useAccounts } from '@/stores/accounts';
import { startCloudStatus, useCloud } from '@/stores/cloud';
import { useUi } from '@/stores/ui';
import { cloudFor, cloudWhy, DELETION_GRACE_DAYS, signInCode, type CloudAnswer } from '../../../../shared/cloud/status';
import { OWN_FULL_NOTE } from '../../../../shared/table/online';

/**
 * The Monospace account, in a local account's Account Settings
 * (main/cloud/: the suite's one sign-in, Google or a code by email). One
 * local account on this computer can be linked to it: signing in here links
 * this one, Sign Out Of It unlinks it. Linked, campaigns can go online and
 * characters sync between computers (docs/shared-table.md); Cloud Storage…
 * opens Settings on what that takes. Without a cloud in this copy of Ballad it
 * says signing in isn't set up, and nothing else.
 *
 *   SignInDialog     Continue With Google, or Email Me A Code
 *   RecoveryKey      the recovery key, made and shown once (the first computer, or a new one)
 *   DeleteAccount    the suite's Delete Account: a code emailed, then Delete In 30 Days
 */
export function MonospaceAccount({ accountId }: { accountId: string }) {
  useEffect(startCloudStatus, []);
  const status = useCloud();
  const accounts = useAccounts((s) => s.accounts);
  const place = cloudFor(status, accountId);
  const [signingIn, setSigningIn] = useState(false);
  const [keyOpen, setKeyOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [recovery, setRecovery] = useState('');
  const [busy, setBusy] = useState(false);

  const said = (answer: CloudAnswer<unknown>, done?: string) => {
    if (answer.ok) {
      if (done) toast.success(done);
    } else if (answer.why !== 'canceled' && answer.why !== 'declined') toast.error(cloudWhy(answer.why, answer.message));
  };
  const run = async (step: () => Promise<CloudAnswer<unknown>>, done?: string) => {
    setBusy(true);
    try {
      said(await step(), done);
    } finally {
      setBusy(false);
    }
  };

  const deletionDay = status.deletion ? new Date(status.deletion).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }) : '';

  return (
    <section aria-label="Monospace Account" className="flex flex-col gap-2 rounded-xl border p-3">
      <Label className="flex items-center gap-1.5">
        <CloudIcon className="size-3.5" /> Monospace Account
      </Label>
      {place === 'unavailable' && <p className="text-[13px] text-muted-foreground">Signing in with a Monospace account isn’t set up in this copy of Ballad. This account stays on this computer.</p>}

      {place === 'signed-out' && (
        <>
          {status.note === 'ended' && <p className="text-[13px] text-destructive">Your Monospace sign-in ended. Sign in again to link this account.</p>}
          {status.note === 'deleted' && <p className="text-[13px] text-destructive">Your Monospace account’s key was deleted on another computer, so this one was signed out.</p>}
          {status.note === 'deleting' && deletionDay && <p className="text-[13px] text-muted-foreground">Your Monospace account is to be deleted on {deletionDay}. Sign in before then to keep it.</p>}
          <p className="text-[13px] text-muted-foreground">Link this account to your Monospace account: one sign-in for every Monospace app. Your characters then sync between your computers, and you can put campaigns online and join others’.</p>
          <Button type="button" variant="outline" className="self-start" onClick={() => setSigningIn(true)}>
            <CloudIcon /> Sign In With Your Monospace Account…
          </Button>
        </>
      )}

      {place === 'elsewhere' && (
        <p className="text-[13px] text-muted-foreground">
          Your Monospace account ({status.email}) is linked to {accountName(accounts.find((a) => a.id === status.linked))} on this computer. Sign out of it there to link this account instead.
        </p>
      )}

      {place === 'linked' && (
        <>
          <p className="text-sm">
            Linked to <span className="font-medium">{status.email}</span>
            {status.name ? ` (${status.name})` : ''}
          </p>
          {status.deletion && (
            <div className="flex items-center justify-between gap-2 rounded-lg bg-destructive/10 p-2 text-[13px]">
              <span>To be deleted on {deletionDay}.</span>
              <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void run(() => window.api.cloud.cancelDeletion(), 'Your Monospace account won’t be deleted')}>
                Cancel Deletion
              </Button>
            </div>
          )}
          {status.key === 'checking' && (
            <div className="flex items-center justify-between gap-2 text-[13px] text-muted-foreground">
              <span>Checking your account’s key…</span>
              <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => void run(() => window.api.cloud.check())}>
                Try Again
              </Button>
            </div>
          )}
          {status.key === 'ready' && <p className="text-[13px] text-muted-foreground">Your account’s key is on this computer.</p>}
          {status.key === 'ready' && <OwnRoom />}
          {status.key === 'new' && (
            <div className="flex flex-col gap-1.5">
              <p className="text-[13px] text-muted-foreground">Make your recovery key: you’ll need it to use your Monospace account on another computer, in Ballad and every other Monospace app.</p>
              <Button type="button" variant="outline" className="self-start" onClick={() => setKeyOpen(true)}>
                <KeyRoundIcon /> Make Your Recovery Key…
              </Button>
            </div>
          )}
          {/* Locked: the recovery key unlocks this computer. Ready without the account's root key (unlocked before there was one): typed once, a new one can be made here. */}
          {(status.key === 'locked' || (status.key === 'ready' && !status.rootKey)) && (
            <div className="flex flex-col gap-1.5">
              <p className="text-[13px] text-muted-foreground">
                {status.key === 'locked'
                  ? 'Type your Monospace recovery key to use your account here: the one you kept when you first set up Ballad, Nocturne or Libretto.'
                  : 'Your recovery key is your Monospace account’s, the same in every Monospace app. To make a new one, type the one you have here first.'}
              </p>
              <div className="flex gap-2">
                <Input
                  aria-label="Recovery key"
                  value={recovery}
                  onChange={(e) => setRecovery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key !== 'Enter') return;
                    e.preventDefault();
                    void run(() => window.api.cloud.unlock(recovery), status.key === 'locked' ? 'Unlocked' : 'That’s your recovery key');
                  }}
                  placeholder="XXXX XXXX XXXX XXXX XXXX XXXX XXXX XXXX"
                  maxLength={60}
                  className={`${FIELD} font-mono`}
                  autoComplete="off"
                  spellCheck={false}
                />
                <Button type="button" disabled={busy || !recovery.trim()} onClick={() => void run(() => window.api.cloud.unlock(recovery), status.key === 'locked' ? 'Unlocked' : 'That’s your recovery key')}>
                  {status.key === 'locked' ? 'Unlock' : 'Confirm'}
                </Button>
              </div>
            </div>
          )}
          <div className="flex flex-wrap gap-2 pt-1">
            {status.key === 'ready' && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  useUi.getState().openAccount(null);
                  useUi.getState().openSettings('storage');
                }}
              >
                <HardDriveIcon /> Cloud Storage…
              </Button>
            )}
            {status.key === 'ready' && status.rootKey && (
              <Button type="button" size="sm" variant="outline" onClick={() => setKeyOpen(true)}>
                <KeyRoundIcon /> Make A New Recovery Key…
              </Button>
            )}
            <Button type="button" size="sm" variant="outline" onClick={() => void window.api.cloud.signOut()}>
              <LogOutIcon /> Sign Out Of It
            </Button>
            {!status.deletion && (
              <Button type="button" size="sm" variant="outline" className="text-destructive" onClick={() => setDeleting(true)}>
                Delete Monospace Account…
              </Button>
            )}
          </div>
        </>
      )}

      <SignInDialog open={signingIn} accountId={accountId} onClose={() => setSigningIn(false)} />
      <RecoveryKey open={keyOpen} first={status.key === 'new'} onClose={() => setKeyOpen(false)} />
      <DeleteAccount open={deleting} email={status.email ?? ''} onClose={() => setDeleting(false)} />
    </section>
  );
}

const validEmail = (email: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());

/**
 * The account's own things have no room left in the Monospace account (32 MB): they aren't syncing to the person's
 * other computers. Said here until a sync goes through, with what to do and Try Again. Nothing while there's room.
 */
function OwnRoom() {
  const [full, setFull] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let on = true;
    const look = () => void window.api.table?.online.own().then((o) => on && setFull(Boolean(o?.full)));
    look();
    const stop = window.api.table?.online.onChanged(look);
    return () => {
      on = false;
      stop?.();
    };
  }, []);
  if (!full) return null;
  const again = async () => {
    setBusy(true);
    try {
      const answer = await window.api.table.online.syncOwn();
      if (!answer.ok) toast.error(answer.message);
      else if (answer.value.full) toast.error('Still full: delete a little more, then try again.');
      else {
        setFull(false);
        toast.success('Syncing again');
      }
    } finally {
      setBusy(false);
    }
  };
  return (
    <div role="alert" className="flex flex-col items-start gap-1.5">
      <p className="text-[13px] text-destructive">{OWN_FULL_NOTE}</p>
      <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void again()}>
        Try Again
      </Button>
    </div>
  );
}

function SignInDialog({ open, accountId, onClose }: { open: boolean; accountId: string; onClose: () => void }) {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [code, setCode] = useState('');
  const [waiting, setWaiting] = useState<'google' | 'email' | 'code' | null>(null);
  const [problem, setProblem] = useState('');
  useEffect(() => {
    if (!open) return;
    setEmail('');
    setSent(false);
    setCode('');
    setWaiting(null);
    setProblem('');
  }, [open]);

  const finished = (answer: CloudAnswer) => {
    if (answer.ok) {
      toast.success('Signed in with your Monospace account');
      onClose();
    } else if (answer.why !== 'canceled') setProblem(cloudWhy(answer.why, answer.message));
  };
  const close = () => {
    void window.api.cloud.cancelSignIn();
    onClose();
  };
  const google = async () => {
    setProblem('');
    setWaiting('google');
    const answer = await window.api.cloud.signInWithGoogle(accountId);
    setWaiting(null);
    finished(answer);
  };
  const send = async () => {
    if (!validEmail(email)) return;
    setProblem('');
    setWaiting('email');
    const answer = await window.api.cloud.sendCode(email, accountId);
    setWaiting(null);
    if (!answer.ok) return setProblem(cloudWhy(answer.why, answer.message));
    setSent(true);
    // The email's link signs in too: it comes back to Ballad by itself.
    void window.api.cloud.waitForLink().then((linked) => linked.ok && finished(linked));
  };
  const verify = async () => {
    if (!signInCode(code)) return;
    setProblem('');
    setWaiting('code');
    const answer = await window.api.cloud.verifyCode(email, code);
    setWaiting(null);
    finished(answer);
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && close()}>
      <DialogContent className="sm:max-w-[420px]">
        <DialogHeader>
          <DialogTitle>Sign In With Your Monospace Account</DialogTitle>
          <DialogDescription>One sign-in for every Monospace app. It’s linked to this account on this computer; nothing is synced yet.</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-4">
          <Button type="button" variant="outline" disabled={waiting !== null} onClick={() => void google()}>
            {waiting === 'google' ? 'Waiting For Your Browser…' : 'Continue With Google'}
          </Button>
          <div className="flex items-center gap-3 text-[12px] text-muted-foreground">
            <span className="h-px flex-1 bg-border" /> or <span className="h-px flex-1 bg-border" />
          </div>
          {!sent ? (
            <form
              className="flex flex-col gap-2"
              onSubmit={(e) => {
                // (Not the Account Settings form it sits in: React carries events out of a dialog.)
                e.preventDefault();
                e.stopPropagation();
                void send();
              }}
            >
              <Field label="Email">
                <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" maxLength={320} className={FIELD} />
              </Field>
              <Button type="submit" disabled={!validEmail(email) || waiting !== null}>
                <MailIcon /> {waiting === 'email' ? 'Sending…' : 'Email Me A Code'}
              </Button>
            </form>
          ) : (
            <form
              className="flex flex-col gap-2"
              onSubmit={(e) => {
                // (Not the Account Settings form it sits in: React carries events out of a dialog.)
                e.preventDefault();
                e.stopPropagation();
                void verify();
              }}
            >
              <p className="text-[13px] text-muted-foreground">We emailed {email.trim().toLowerCase()} a code and a link. Type the code, or click the link: either signs you in.</p>
              <Field label="Code">
                <Input inputMode="numeric" value={code} onChange={(e) => setCode(e.target.value)} placeholder="123456" maxLength={12} className={`${FIELD} font-mono tracking-widest`} autoComplete="one-time-code" autoFocus />
              </Field>
              <Button type="submit" disabled={!signInCode(code) || waiting !== null}>
                {waiting === 'code' ? 'Signing In…' : 'Sign In'}
              </Button>
            </form>
          )}
          {problem && (
            <p role="alert" className="text-[13px] text-destructive">
              {problem}
            </p>
          )}
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={close}>
            Cancel
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function RecoveryKey({ open, first, onClose }: { open: boolean; first: boolean; onClose: () => void }) {
  const [shown, setShown] = useState('');
  const [lastFour, setLastFour] = useState('');
  const [problem, setProblem] = useState('');
  useEffect(() => {
    if (!open) return;
    setShown('');
    setLastFour('');
    setProblem('');
    void window.api.cloud.beginKey().then((answer) => {
      if (answer.ok) setShown(answer.value);
      else {
        if (answer.why !== 'declined') toast.error(cloudWhy(answer.why, answer.message));
        onClose();
      }
    });
    // Only when it opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const close = () => {
    void window.api.cloud.cancelKey();
    onClose();
  };
  const done = async () => {
    const answer = await window.api.cloud.finishKey(lastFour);
    if (answer.ok) {
      toast.success(first ? 'Your recovery key is made' : 'Your new recovery key is the one now');
      onClose();
    } else setProblem(cloudWhy(answer.why, answer.message));
  };
  return (
    <Dialog open={open} onOpenChange={(o) => !o && close()}>
      <DialogContent className="sm:max-w-[460px]">
        <DialogHeader>
          <DialogTitle>{first ? 'Your Recovery Key' : 'A New Recovery Key'}</DialogTitle>
          <DialogDescription>
            Write it down, or keep it in your password manager. It’s your Monospace account’s, the same in every Monospace app: you’ll need it to use your account on another computer, and it’s shown only now.
            {!first && ' The one you have now stops working once you’ve kept this one.'}
          </DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            // (Not the Account Settings form it sits in: React carries events out of a dialog.)
            e.preventDefault();
            e.stopPropagation();
            void done();
          }}
        >
          <p aria-label="Recovery key" className="rounded-xl border bg-muted/40 p-3 text-center font-mono text-base tracking-wider select-all">
            {shown || '…'}
          </p>
          <Field label="Type Its Last Four Characters">
            <Input value={lastFour} onChange={(e) => setLastFour(e.target.value)} maxLength={8} className={`${FIELD} font-mono`} autoComplete="off" spellCheck={false} />
          </Field>
          {problem && <p className="text-[13px] text-destructive">{problem}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={close}>
              Cancel
            </Button>
            <Button type="submit" disabled={!shown || lastFour.replace(/[\s-]/g, '').length !== 4}>
              I’ve Kept It
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function DeleteAccount({ open, email, onClose }: { open: boolean; email: string; onClose: () => void }) {
  const [sentTo, setSentTo] = useState('');
  const [code, setCode] = useState('');
  const [linked, setLinked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  useEffect(() => {
    if (!open) return;
    setSentTo('');
    setCode('');
    setLinked(false);
    setProblem('');
  }, [open]);
  const close = () => {
    void window.api.cloud.endDeletion();
    onClose();
  };
  const send = async () => {
    setBusy(true);
    setProblem('');
    const answer = await window.api.cloud.deletionCode();
    setBusy(false);
    if (!answer.ok) return setProblem(cloudWhy(answer.why, answer.message));
    setSentTo(answer.value);
    void window.api.cloud.deletionLink().then(setLinked);
  };
  const remove = async () => {
    setBusy(true);
    setProblem('');
    const answer = await window.api.cloud.deleteAccount(code);
    setBusy(false);
    if (!answer.ok) return setProblem(cloudWhy(answer.why, answer.message));
    toast.success(`Your Monospace account is to be deleted on ${new Date(answer.value).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })}`);
    onClose();
  };
  return (
    <Dialog open={open} onOpenChange={(o) => !o && close()}>
      <DialogContent className="sm:max-w-[440px]">
        <DialogHeader>
          <DialogTitle>Delete Your Monospace Account?</DialogTitle>
          <DialogDescription>
            It’s deleted in {DELETION_GRACE_DAYS} days, with everything of it in every Monospace app; until then, signing in again lets you cancel. Ballad’s accounts and worlds on this computer stay. To be sure it’s you, we email {email} a code.
          </DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            // (Not the Account Settings form it sits in: React carries events out of a dialog.)
            e.preventDefault();
            e.stopPropagation();
            void (sentTo ? remove() : send());
          }}
        >
          {sentTo && !linked && (
            <Field label="Code">
              <Input inputMode="numeric" value={code} onChange={(e) => setCode(e.target.value)} placeholder="123456" maxLength={12} className={`${FIELD} font-mono tracking-widest`} autoComplete="one-time-code" autoFocus />
            </Field>
          )}
          {linked && <p className="text-[13px] text-muted-foreground">The email’s link was clicked: no code needed.</p>}
          {problem && <p className="text-[13px] text-destructive">{problem}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={close}>
              Cancel
            </Button>
            {sentTo ? (
              <Button type="submit" variant="destructive" disabled={busy || (!linked && !signInCode(code))}>
                Delete In {DELETION_GRACE_DAYS} Days
              </Button>
            ) : (
              <Button type="submit" disabled={busy}>
                <MailIcon /> Email Me A Code
              </Button>
            )}
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
