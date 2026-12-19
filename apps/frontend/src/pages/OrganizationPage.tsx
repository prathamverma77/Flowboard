import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import {
  ArrowRight,
  Building2,
  Crown,
  Mail,
  Plus,
  ShieldCheck,
  Trash2,
  UserMinus,
  Users,
} from "lucide-react";
import ConfirmDialog from "../components/ConfirmDialog";
import Navbar, { UserAvatar } from "../components/Navbar";
import { useAuth } from "../context/AuthContext";
import { apiFetch } from "../lib/api";
import type { Invitation, Organization, OrgMember, Role } from "../types";

export default function OrganizationPage() {
  const { user } = useAuth();
  const [orgs, setOrgs] = useState<Organization[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  // Create org form
  const [orgName, setOrgName] = useState("");
  const [orgDesc, setOrgDesc] = useState("");
  const [creatingOrg, setCreatingOrg] = useState(false);

  // Selected org for Team & Invites panel
  const [selectedOrg, setSelectedOrg] = useState<Organization | null>(null);
  const [members, setMembers] = useState<OrgMember[]>([]);
  const [invitations, setInvitations] = useState<Invitation[]>([]);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<"ADMIN" | "MEMBER">("MEMBER");
  const [sendingInvite, setSendingInvite] = useState(false);
  const [confirmDeleteOrg, setConfirmDeleteOrg] =
    useState<Organization | null>(null);
  const [deletingOrg, setDeletingOrg] = useState(false);

  const loadOrgs = useCallback(async () => {
    try {
      const data = await apiFetch<{ organizations: Organization[] }>(
        "/organizations"
      );
      setOrgs(data.organizations);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to load organizations"
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadOrgs();
  }, [loadOrgs]);

  const loadTeamDetails = useCallback(async (org: Organization) => {
    setSelectedOrg(org);
    setError(null);
    try {
      const membersRes = await apiFetch<{ members: OrgMember[] }>(
        `/organization/${org.id}/members`
      );
      setMembers(membersRes.members);

      if (org.role === "OWNER" || org.role === "ADMIN") {
        const invRes = await apiFetch<{ invitations: Invitation[] }>(
          `/invitations?orgId=${org.id}`
        );
        setInvitations(invRes.invitations);
      } else {
        setInvitations([]);
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to load team details"
      );
    }
  }, []);

  const handleCreateOrg = async (e: FormEvent) => {
    e.preventDefault();
    if (!orgName.trim() || creatingOrg) return;
    setError(null);
    setCreatingOrg(true);
    try {
      await apiFetch("/organization", {
        method: "POST",
        body: JSON.stringify({
          name: orgName.trim(),
          ...(orgDesc.trim() ? { description: orgDesc.trim() } : {}),
        }),
      });
      setOrgName("");
      setOrgDesc("");
      setToast("Workspace created.");
      await loadOrgs();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create workspace");
    } finally {
      setCreatingOrg(false);
    }
  };

  const handleDeleteOrg = async () => {
    if (!confirmDeleteOrg) return;
    setDeletingOrg(true);
    try {
      await apiFetch("/organization", {
        method: "DELETE",
        body: JSON.stringify({ orgId: confirmDeleteOrg.id }),
      });
      if (selectedOrg?.id === confirmDeleteOrg.id) setSelectedOrg(null);
      setConfirmDeleteOrg(null);
      await loadOrgs();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete workspace");
      setConfirmDeleteOrg(null);
    } finally {
      setDeletingOrg(false);
    }
  };

  const handleSendInvite = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedOrg || !inviteEmail.trim() || sendingInvite) return;
    setError(null);
    setSendingInvite(true);
    try {
      const targetEmail = inviteEmail.trim();
      await apiFetch("/invite", {
        method: "POST",
        body: JSON.stringify({
          orgId: selectedOrg.id,
          email: targetEmail,
          role: inviteRole,
        }),
      });
      setToast(
        `Invitation email sent to ${targetEmail}. Ask them to check Spam if it doesn't appear in Primary.`
      );
      setInviteEmail("");
      await loadTeamDetails(selectedOrg);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to send invitation");
    } finally {
      setSendingInvite(false);
    }
  };

  const handleRevokeInvite = async (inviteId: string) => {
    if (!selectedOrg) return;
    try {
      await apiFetch(`/invite/${inviteId}`, { method: "DELETE" });
      await loadTeamDetails(selectedOrg);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to revoke invite");
    }
  };

  const handleRoleChange = async (
    targetUserId: string,
    role: "ADMIN" | "MEMBER"
  ) => {
    if (!selectedOrg) return;
    try {
      await apiFetch("/membership/role", {
        method: "PATCH",
        body: JSON.stringify({
          orgId: selectedOrg.id,
          userId: targetUserId,
          role,
        }),
      });
      await loadTeamDetails(selectedOrg);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update role");
    }
  };

  const handleTransferOwnership = async (newOwnerId: string) => {
    if (!selectedOrg) return;
    try {
      await apiFetch("/organization/transfer-ownership", {
        method: "POST",
        body: JSON.stringify({ orgId: selectedOrg.id, newOwnerId }),
      });
      setToast("Ownership transferred.");
      await loadOrgs();
      await loadTeamDetails({ ...selectedOrg, role: "ADMIN" });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Transfer failed");
    }
  };

  const handleRemoveMember = async (targetUserId: string) => {
    if (!selectedOrg) return;
    try {
      await apiFetch("/membership", {
        method: "DELETE",
        body: JSON.stringify({ orgId: selectedOrg.id, userId: targetUserId }),
      });
      if (targetUserId === user?.id) {
        setSelectedOrg(null);
        await loadOrgs();
      } else {
        await loadTeamDetails(selectedOrg);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to remove member");
    }
  };

  const roleBadgeColor = (role: Role) => {
    if (role === "OWNER") return "bg-amber-100 text-amber-800";
    if (role === "ADMIN") return "bg-indigo-100 text-indigo-800";
    return "bg-slate-100 text-slate-700";
  };

  return (
    <div className="min-h-screen bg-slate-50">
      <Navbar subtitle="Workspaces" />

      <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">
              Your Organizations
            </h1>
            <p className="mt-1 text-sm text-slate-500">
              Create workspaces, manage team roles, and open project boards.
            </p>
          </div>
        </div>

        {toast && (
          <div className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-800">
            {toast}
          </div>
        )}
        {error && (
          <div className="mt-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-sm text-rose-700">
            {error}
          </div>
        )}

        {/* Create Organization Bar */}
        <form
          onSubmit={handleCreateOrg}
          className="mt-6 flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs sm:flex-row"
        >
          <input
            type="text"
            value={orgName}
            onChange={(e) => setOrgName(e.target.value)}
            placeholder="New organization name (e.g. Acme Engineering)"
            required
            className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
          />
          <input
            type="text"
            value={orgDesc}
            onChange={(e) => setOrgDesc(e.target.value)}
            placeholder="Short description (optional)"
            className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
          />
          <button
            type="submit"
            disabled={creatingOrg}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
          >
            <Plus className="h-4 w-4" />
            {creatingOrg ? "Creating..." : "Create Workspace"}
          </button>
        </form>

        <div className="mt-8 grid gap-6 lg:grid-cols-12">
          {/* Organizations List */}
          <div
            className={`${selectedOrg ? "lg:col-span-6" : "lg:col-span-12"} space-y-4`}
          >
            {loading ? (
              <p className="text-sm text-slate-500">Loading workspaces...</p>
            ) : orgs.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center">
                <Building2 className="mx-auto h-8 w-8 text-slate-300" />
                <p className="mt-2 text-sm font-medium text-slate-700">
                  No organizations yet
                </p>
                <p className="mt-1 text-xs text-slate-400">
                  Create your first workspace above or accept an email invite.
                </p>
              </div>
            ) : (
              <div
                className={`grid gap-4 ${
                  selectedOrg ? "grid-cols-1" : "sm:grid-cols-2 lg:grid-cols-3"
                }`}
              >
                {orgs.map((org) => (
                  <div
                    key={org.id}
                    className={`flex flex-col justify-between rounded-2xl border bg-white p-5 shadow-xs transition ${
                      selectedOrg?.id === org.id
                        ? "border-indigo-500 ring-2 ring-indigo-100"
                        : "border-slate-200 hover:border-slate-300"
                    }`}
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <h2 className="text-base font-semibold text-slate-900">
                          {org.name}
                        </h2>
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${roleBadgeColor(
                            org.role
                          )}`}
                        >
                          {org.role}
                        </span>
                      </div>
                      {org.description && (
                        <p className="mt-1 text-xs text-slate-500">
                          {org.description}
                        </p>
                      )}
                      <div className="mt-3 flex items-center gap-4 text-xs text-slate-500">
                        <span>{org._count?.boards ?? 0} boards</span>
                        <span>{org._count?.memberships ?? 1} members</span>
                      </div>
                    </div>

                    <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => void loadTeamDetails(org)}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                        >
                          <Users className="h-3.5 w-3.5" />
                          Team
                        </button>
                        {org.role === "OWNER" && (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteOrg(org)}
                            className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                            title="Delete Organization"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>

                      <Link
                        to={`/orgs/${org.id}/boards`}
                        className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
                      >
                        Open Boards
                        <ArrowRight className="h-3.5 w-3.5" />
                      </Link>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Team & Invitations Management Panel */}
          {selectedOrg && (
            <div className="lg:col-span-6">
              <div className="space-y-6 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
                <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                  <div>
                    <h2 className="text-base font-semibold text-slate-900">
                      {selectedOrg.name} — Team
                    </h2>
                    <p className="text-xs text-slate-500">
                      Manage members and tokenized email invitations.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSelectedOrg(null)}
                    className="text-xs text-slate-400 hover:text-slate-700"
                  >
                    Close
                  </button>
                </div>

                {/* Invite Form (OWNER / ADMIN) */}
                {(selectedOrg.role === "OWNER" ||
                  selectedOrg.role === "ADMIN") && (
                  <form onSubmit={handleSendInvite} className="space-y-2">
                    <label className="block text-xs font-semibold text-slate-700">
                      Invite Teammate via Email
                    </label>
                    <div className="flex gap-2">
                      <input
                        type="email"
                        value={inviteEmail}
                        onChange={(e) => setInviteEmail(e.target.value)}
                        placeholder="teammate@company.com"
                        required
                        className="flex-1 rounded-lg border border-slate-300 px-3 py-1.5 text-sm focus:border-indigo-500 focus:outline-none"
                      />
                      <select
                        value={inviteRole}
                        onChange={(e) =>
                          setInviteRole(e.target.value as "ADMIN" | "MEMBER")
                        }
                        className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium"
                      >
                        <option value="MEMBER">MEMBER</option>
                        <option value="ADMIN">ADMIN</option>
                      </select>
                      <button
                        type="submit"
                        disabled={sendingInvite}
                        className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                      >
                        <Mail className="h-3.5 w-3.5" />
                        {sendingInvite ? "Sending..." : "Invite"}
                      </button>
                    </div>
                  </form>
                )}

                {/* Pending Invitations */}
                {invitations.length > 0 && (
                  <div>
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-400">
                      Pending Invitations
                    </h3>
                    <div className="mt-2 divide-y divide-slate-100 rounded-xl border border-slate-200">
                      {invitations.map((inv) => (
                        <div
                          key={inv.id}
                          className="flex items-center justify-between px-3 py-2 text-xs"
                        >
                          <div>
                            <p className="font-medium text-slate-800">
                              {inv.email}
                            </p>
                            <p className="text-[11px] text-slate-400">
                              Role: {inv.role} • Expires{" "}
                              {new Date(inv.expiresAt).toLocaleDateString()}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => void handleRevokeInvite(inv.id)}
                            className="rounded-md px-2 py-1 text-rose-600 hover:bg-rose-50"
                          >
                            Revoke
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Active Members */}
                <div>
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-400">
                    Members ({members.length})
                  </h3>
                  <div className="mt-2 divide-y divide-slate-100 rounded-xl border border-slate-200">
                    {members.map((m) => {
                      const isSelf = m.userId === user?.id;
                      const isOwner = selectedOrg.role === "OWNER";
                      const canRemove =
                        (isSelf && m.role !== "OWNER") ||
                        (isOwner && !isSelf) ||
                        (selectedOrg.role === "ADMIN" && m.role === "MEMBER");

                      return (
                        <div
                          key={m.membershipId}
                          className="flex items-center justify-between gap-2 px-3 py-2.5"
                        >
                          <div className="flex min-w-0 items-center gap-2.5">
                            <UserAvatar
                              name={m.name}
                              email={m.email}
                              avatarUrl={m.avatarUrl}
                              size="sm"
                            />
                            <div className="min-w-0">
                              <p className="truncate text-xs font-semibold text-slate-900">
                                {m.name || m.email}{" "}
                                {isSelf && (
                                  <span className="text-slate-400">(you)</span>
                                )}
                              </p>
                              <p className="truncate text-[11px] text-slate-500">
                                {m.email}
                              </p>
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5">
                            {isOwner && m.role !== "OWNER" ? (
                              <>
                                <select
                                  value={m.role}
                                  onChange={(e) =>
                                    void handleRoleChange(
                                      m.userId,
                                      e.target.value as "ADMIN" | "MEMBER"
                                    )
                                  }
                                  className="rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium"
                                >
                                  <option value="MEMBER">MEMBER</option>
                                  <option value="ADMIN">ADMIN</option>
                                </select>
                                <button
                                  type="button"
                                  onClick={() =>
                                    void handleTransferOwnership(m.userId)
                                  }
                                  className="rounded p-1 text-amber-600 hover:bg-amber-50"
                                  title="Transfer Ownership"
                                >
                                  <Crown className="h-3.5 w-3.5" />
                                </button>
                              </>
                            ) : (
                              <span
                                className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ${roleBadgeColor(
                                  m.role
                                )}`}
                              >
                                <ShieldCheck className="h-3 w-3" />
                                {m.role}
                              </span>
                            )}

                            {canRemove && (
                              <button
                                type="button"
                                onClick={() => void handleRemoveMember(m.userId)}
                                className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                                title={isSelf ? "Leave org" : "Remove member"}
                              >
                                <UserMinus className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </main>

      <ConfirmDialog
        open={Boolean(confirmDeleteOrg)}
        title="Delete organization?"
        description={`"${confirmDeleteOrg?.name || "This organization"}" and all of its boards, columns, issues, and memberships will be permanently deleted.`}
        confirmLabel="Delete Workspace"
        busy={deletingOrg}
        onCancel={() => setConfirmDeleteOrg(null)}
        onConfirm={() => void handleDeleteOrg()}
      />
    </div>
  );
}
