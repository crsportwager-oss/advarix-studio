import { useMutation, useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { AlertTriangle, Loader2, ShieldCheck, Trash2 } from "lucide-react";
import { useState } from "react";
import { AccountMenu } from "@/components/studio/AccountMenu";
import { AdvarixLogo } from "@/components/studio/Brand";
import { ErrorState, Loading, PageHeader, friendlyError } from "@/components/studio/parts";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { emailConfirms } from "@/lib/account-deletion";
import { deleteMyAccount, getAccountDeletion } from "@/lib/account-deletion-fns";
import { useAuth } from "@/lib/AuthContext";
import { LegalLinks } from "@/components/legal/LegalDocPage";
import { agreementsQuery } from "@/components/studio/AcceptanceGate";
import { legalDocument } from "@/lib/legal-docs";

export const Route = createFileRoute("/_authed/account")({
  head: () => ({ meta: [{ title: "Your account · Advarix Studio" }] }),
  component: AccountPage,
});

function AccountPage() {
  const { user } = useAuth();
  const info = useQuery({ queryKey: ["me", "account-deletion"], queryFn: () => getAccountDeletion() });
  const [open, setOpen] = useState(false);
  return (
    <div className="min-h-screen bg-background">
      <header className="border-b border-border">
        <div className="mx-auto flex max-w-3xl items-center justify-between px-6 py-4">
          <AdvarixLogo to="/workspaces" />
          <AccountMenu />
        </div>
      </header>
      <main id="main" tabIndex={-1} className="mx-auto max-w-3xl space-y-6 px-6 py-10">
        <PageHeader title="Your account" description={user?.email} />
        <section className="rounded-2xl border border-border bg-card p-6" aria-labelledby="security-h">
          <h2 id="security-h" className="font-medium">Security</h2>
          <p className="mt-1 text-sm text-muted-foreground">Two-factor authentication protects your account and the credits in your workspaces.</p>
          <Button asChild variant="outline" size="sm" className="mt-4"><a href="/mfa"><ShieldCheck className="mr-1 h-4 w-4" aria-hidden /> Manage two-factor authentication</a></Button>
        </section>
        <AgreementsSection />
        <section className="rounded-2xl border border-destructive/40 bg-card p-6" aria-labelledby="account-delete-h">
          <h2 id="account-delete-h" className="font-medium">Delete your account</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Your sign-in is removed and you leave every workspace. Your comments, notifications and devices are deleted, and your name and email are taken out of tasks, approvals, consent records and activity in every workspace. Where someone replied to a thread you started, it shows as a deleted comment so their replies still make sense. Purchase records are kept for billing, without your email. This can't be undone by you; Base44 keeps a removed sign-in for 30 days, and only the app's editors can bring it back, without your erased data.
          </p>
          {info.isPending && <Loading />}
          {info.error && <ErrorState error={info.error} onRetry={info.refetch} />}
          {info.data?.blockers.length > 0 && (
            <div role="status" className="mt-3 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-100">
              You're the only owner of {info.data.blockers.map((b) => b.name).join(", ")}. Make another member an owner, or delete {info.data.blockers.length === 1 ? "that workspace" : "those workspaces"}, first.
            </div>
          )}
          <Button variant="outline" size="sm" className="mt-4 border-destructive/50 text-destructive hover:bg-destructive/10 hover:text-destructive" disabled={!info.data || info.data.blockers.length > 0} onClick={() => setOpen(true)}>
            <Trash2 className="mr-1 h-4 w-4" aria-hidden /> Delete my account…
          </Button>
        </section>
      </main>
      {info.data && <DeleteAccountDialog open={open} onOpenChange={setOpen} email={info.data.email} workspaces={info.data.workspaces} />}
    </div>
  );
}

function DeleteAccountDialog({ open, onOpenChange, email, workspaces }) {
  const { logout } = useAuth();
  const [typed, setTyped] = useState("");
  const [done, setDone] = useState(null);
  const del = useMutation({ mutationFn: () => deleteMyAccount({ data: { confirmEmail: typed } }), onSuccess: (r) => setDone(r) });
  if (done) {
    return (
      <Dialog open onOpenChange={() => logout()}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Your account is deleted</DialogTitle>
            <DialogDescription>{done.finished ? "Your data has been erased from every workspace." : "Erasing your data from your workspaces will finish within the next 15 minutes."}</DialogDescription>
          </DialogHeader>
          <DialogFooter><Button onClick={() => logout()}>Sign out</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    );
  }
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!del.isPending) { onOpenChange(o); setTyped(""); del.reset(); } }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Delete your account?</DialogTitle>
          <DialogDescription>You'll leave {workspaces === 1 ? "1 workspace" : `${workspaces} workspaces`} and your comments in them will be deleted. You can't undo this yourself.</DialogDescription>
        </DialogHeader>
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (emailConfirms(typed, email)) del.mutate(); }}>
          <Label htmlFor="confirm-email">Type <span className="font-semibold">{email}</span> to confirm</Label>
          <Input id="confirm-email" autoComplete="off" value={typed} onChange={(e) => setTyped(e.target.value)} />
          {del.error && <p role="alert" className="flex gap-2 text-sm text-destructive"><AlertTriangle className="h-4 w-4 shrink-0" aria-hidden /> {friendlyError(del.error)}</p>}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)} disabled={del.isPending}>Keep my account</Button>
            <Button type="submit" variant="destructive" disabled={!emailConfirms(typed, email) || del.isPending}>
              {del.isPending && <Loader2 className="mr-1 h-4 w-4 animate-spin" aria-hidden />} Delete my account
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

const CONTEXT_LABEL = { signup: "Accepted", reacceptance: "Accepted an update", purchase: "Purchase" };

function AgreementsSection() {
  const { data } = useQuery(agreementsQuery);
  const history = data?.history ?? [];
  return (
    <section className="rounded-2xl border border-border bg-card p-6" aria-labelledby="legal-h">
      <h2 id="legal-h" className="font-medium">Legal</h2>
      <nav aria-label="Legal documents" className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm">
        <LegalLinks className="text-primary underline underline-offset-2" />
      </nav>
      <h3 className="mt-4 text-sm font-medium">What you've agreed to</h3>
      {history.length === 0 ? (
        <p className="mt-1 text-sm text-muted-foreground">Nothing yet. When our Terms of Service are published you'll be asked to accept them, and each purchase records the terms you agreed to.</p>
      ) : (
        <ul className="mt-2 space-y-1 text-sm text-muted-foreground">
          {history.map((a) => (
            <li key={a.id}>
              {new Date(a.accepted_at).toLocaleDateString(undefined, { dateStyle: "medium" })}: {CONTEXT_LABEL[a.context]}
              {a.documents.length > 0 ? ` · ${a.documents.map((d) => `${legalDocument(d.key)?.title ?? d.key} v${d.version}`).join(", ")}` : a.context === "purchase" ? " · price and renewal terms" : ""}
              {a.purchase_kind ? ` (${a.purchase_kind === "subscription" ? "plan" : "credit pack"})` : ""}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
