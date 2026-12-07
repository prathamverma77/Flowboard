import React, {useEffect, useState} from "react";
import { Link } from "react-router-dom";
import Navbar from "../components/Navbar";
import { apiFetch } from "../lib/api";
import { useAuth } from "../context/AuthContext";
import type { Organization } from "../types";

export default function OrganizationPage() {
    const {user} = useAuth();
    const [orgs, setOrgs] = useState<Organization[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [statusMsg, setStatusMsg] = useState<string | null>(null);

    const [name, setName] = useState("");
    const [description, setDescription] = useState("");
    const [acceptOrgId, setAcceptOrgId] = useState("");
    const [inviteEmails, setInviteEmails] = useState<Record<string, string>>({});

    const loadOrgs = async() =>{
        setLoading(true);
        setError(null);
        try {
            const res = await apiFetch<{organizations: Organization[]}>("/organizations");
            setOrgs(res.organizations);
        } catch(err: any) {
            setError(err.message);
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        void loadOrgs();
    }, []);

    const handleCreateOrg = async(e: React.FormEvent) => {
        e.preventDefault();
        if(!name.trim())return;
        setError(null);
        setStatusMsg(null);
        
        try {
            await apiFetch("/organization", {
                method: "POST",
                body: JSON.stringify({
                    name: name.trim(),
                    description: description.trim() || undefined,
                }),
            });
            setName("");
            setDescription("");
            await loadOrgs();
        } catch(err: any) {
            setError(err.message);
        }
    };

    const handleDeleteOrg = async(orgId: string) => {
        setError(null);
        try {
            await apiFetch("/organization", {
                method: "DELETE",
                body: JSON.stringify({orgId}),
            });
            setOrgs((prev) => prev.filter((o) => o.id !== orgId));
        } catch(err: any) {
            setError(err.message);
        }
    };

    const handleLeaveOrg = async (orgId: string) => {
    if (!user) return;
    setError(null);
    try {
      await apiFetch("/membership", {
        method: "DELETE",
        body: JSON.stringify({ userId: user.id, orgId }),
      });
      setOrgs((prev) => prev.filter((o) => o.id !== orgId));
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleInvite = async (e: React.FormEvent, orgId: string) => {
    e.preventDefault();
    const email = (inviteEmails[orgId] || "").trim();
    if (!email) return;
    setError(null);
    setStatusMsg(null);
    try {
      await apiFetch("/invite", {
        method: "POST",
        body: JSON.stringify({ email, orgId }),
      });
      setInviteEmails((prev) => ({ ...prev, [orgId]: "" }));
      setStatusMsg(`Invited ${email} to organization`);
      await loadOrgs();
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleAcceptInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!acceptOrgId.trim()) return;
    setError(null);
    setStatusMsg(null);
    try {
      await apiFetch("/accept", {
        method: "POST",
        body: JSON.stringify({ orgId: acceptOrgId.trim() }),
      });
      setAcceptOrgId("");
      setStatusMsg("Joined organization!");
      await loadOrgs();
    } catch (err: any) {
      setError(err.message);
    }
  };

  return (
    <div className="min-h-screen">
      <Navbar />
      <main className="mx-auto max-w-4xl px-4 py-6">
        <h2 className="mb-4 text-xl font-bold">Your Organizations</h2>

        {error && <p className="mb-3 text-sm text-red-600">{error}</p>}
        {statusMsg && <p className="mb-3 text-sm text-emerald-700">{statusMsg}</p>}

        <div className="mb-6 grid gap-4 md:grid-cols-2">
          <form
            onSubmit={handleCreateOrg}
            className="space-y-2.5 rounded border border-slate-200 bg-white p-4"
          >
            <h4 className="font-semibold">Create Organization</h4>
            <input
              placeholder="Organization name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
              className="w-full rounded border border-slate-300 px-3 py-1.5 text-sm"
            />
            <input
              placeholder="Description (optional)"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full rounded border border-slate-300 px-3 py-1.5 text-sm"
            />
            <button
              type="submit"
              className="rounded bg-slate-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-slate-800"
            >
              Create
            </button>
          </form>

          <form
            onSubmit={handleAcceptInvite}
            className="space-y-2.5 rounded border border-slate-200 bg-white p-4"
          >
            <h4 className="font-semibold">Join Organization by ID</h4>
            <input
              placeholder="Organization ID"
              value={acceptOrgId}
              onChange={(e) => setAcceptOrgId(e.target.value)}
              required
              className="w-full rounded border border-slate-300 px-3 py-1.5 text-sm"
            />
            <button
              type="submit"
              className="rounded bg-slate-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-slate-800"
            >
              Accept / Join
            </button>
          </form>
        </div>

        {loading ? (
          <p className="text-sm text-slate-500">Loading organizations...</p>
        ) : orgs.length === 0 ? (
          <p className="text-sm text-slate-500">
            No organizations yet. Create one above!
          </p>
        ) : (
          <div className="space-y-3">
            {orgs.map((org) => (
              <div
                key={org.id}
                className="rounded border border-slate-200 bg-white p-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <Link
                        to={`/orgs/${org.id}/boards`}
                        className="text-lg font-semibold text-slate-900 hover:underline"
                      >
                        {org.name}
                      </Link>
                      <span className="rounded bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
                        {org.role}
                      </span>
                    </div>
                    <div className="mt-1 text-xs text-slate-500">
                      ID: <code>{org.id}</code> | Boards: {org._count?.boards ?? 0} |
                      Members: {org._count?.memberships ?? 0}
                    </div>
                    {org.description && (
                      <p className="mt-2 text-sm text-slate-700">{org.description}</p>
                    )}
                  </div>

                  <div className="flex gap-2">
                    <Link
                      to={`/orgs/${org.id}/boards`}
                      className="rounded border border-slate-300 px-3 py-1 text-sm hover:bg-slate-100"
                    >
                      Open Boards
                    </Link>
                    {org.role === "OWNER" ? (
                      <button
                        onClick={() => handleDeleteOrg(org.id)}
                        className="rounded border border-red-300 px-3 py-1 text-sm text-red-600 hover:bg-red-50"
                      >
                        Delete Org
                      </button>
                    ) : (
                      <button
                        onClick={() => handleLeaveOrg(org.id)}
                        className="rounded border border-slate-300 px-3 py-1 text-sm hover:bg-slate-100"
                      >
                        Leave
                      </button>
                    )}
                  </div>
                </div>

                {(org.role === "OWNER" || org.role === "ADMIN") && (
                  <form
                    onSubmit={(e) => handleInvite(e, org.id)}
                    className="mt-3 flex gap-2 border-t border-slate-100 pt-3"
                  >
                    <input
                      type="email"
                      placeholder="Invite user by email..."
                      value={inviteEmails[org.id] || ""}
                      onChange={(e) =>
                        setInviteEmails((prev) => ({
                          ...prev,
                          [org.id]: e.target.value,
                        }))
                      }
                      className="flex-1 rounded border border-slate-300 px-3 py-1 text-sm"
                    />
                    <button
                      type="submit"
                      className="rounded bg-slate-900 px-3 py-1 text-sm text-white hover:bg-slate-800"
                    >
                      Invite
                    </button>
                  </form>
                )}
              </div>
            ))}
          </div>
        )}
      </main>
    </div>
  );
}
