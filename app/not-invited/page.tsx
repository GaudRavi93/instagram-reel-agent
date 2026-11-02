import { Button } from "@/components/ui/button";
import { signOut } from "@/lib/actions";
import { currentUser } from "@/lib/supabase/server";

/** A4 — signed in, but the email is not in OPERATOR_EMAILS. */
export default async function NotInvitedPage() {
  const user = await currentUser();
  return (
    <main className="flex min-h-screen items-center justify-center p-4">
      <div className="flex w-full max-w-[420px] flex-col gap-4 rounded-xl border border-line bg-card p-8 shadow-sm">
        <h1 className="text-lg font-semibold">This account is not invited</h1>
        <p className="text-sm text-muted">
          You signed in as <b className="text-ink">{user?.email ?? "an unknown account"}</b>, but this dashboard is limited to the operators listed in its configuration. Ask the owner to add your email to <code>OPERATOR_EMAILS</code>, then sign in again.
        </p>
        <form action={signOut}>
          <Button type="submit" variant="primary">
            Sign out
          </Button>
        </form>
      </div>
    </main>
  );
}
