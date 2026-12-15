import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { CheckCircle2, MailPlus } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { apiFetch } from "../lib/api";

export default function InvitePage() {
  const { token: authToken, user, signout } = useAuth();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();

  const inviteToken = searchParams.get("token") || "";
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const redirectParam = encodeURIComponent(`/invite?token=${inviteToken}`);

  const handleAccept = async () => {
    if (!inviteToken) return;
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<{ membership: { orgId: string } }>("/accept", {
        method: "POST",
        body: JSON.stringify({ token: inviteToken }),
      });
      navigate(`/orgs/${res.membership.orgId}/boards`, { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to accept invite");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 p-4">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-xl">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-indigo-50 text-indigo-600">
          <MailPlus className="h-6 w-6" />
        </div>

        <h1 className="mt-4 text-xl font-bold text-slate-900">
          Workspace Invitation
        </h1>

        {!inviteToken ? (
          <p className="mt-2 text-sm text-rose-600">
            Missing invitation token in URL.
          </p>
        ) : !authToken ? (
          <>
            <p className="mt-2 text-sm text-slate-600">
              Sign in or create an account matching the invited email address to
              join this FlowBoard organization.
            </p>
            <div className="mt-6 flex flex-col gap-2.5">
              <Link
                to={`/signin?redirect=${redirectParam}`}
                className="rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700"
              >
                Sign In to Accept
              </Link>
              <Link
                to={`/signup?redirect=${redirectParam}`}
                className="rounded-lg border border-slate-300 px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
              >
                Create Account
              </Link>
            </div>
          </>
        ) : (
          <>
            <p className="mt-2 text-sm text-slate-600">
              Signed in as{" "}
              <span className="font-semibold text-slate-900">{user?.email}</span>.
            </p>

            {error && (
              <div className="mt-4 rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700">
                {error}
              </div>
            )}

            {error && (
              <button
                type="button"
                onClick={() => void signout()}
                className="mt-3 text-xs font-medium text-indigo-600 hover:text-indigo-700"
              >
                Switch account
              </button>
            )}

            <button
              type="button"
              disabled={loading}
              onClick={() => void handleAccept()}
              className="mt-6 inline-flex w-full items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
            >
              <CheckCircle2 className="h-4 w-4" />
              {loading ? "Joining workspace..." : "Accept & Join Workspace"}
            </button>

            <Link
              to="/orgs"
              className="mt-4 inline-block text-xs text-slate-500 hover:text-slate-700"
            >
              Back to my organizations
            </Link>
          </>
        )}
      </div>
    </div>
  );
}
