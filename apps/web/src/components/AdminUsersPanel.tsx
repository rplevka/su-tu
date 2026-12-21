import { useCallback, useEffect, useState } from "react";
import type { FormEvent } from "react";
import {
  listAdminUserVisits,
  listAdminUsers,
  patchAdminUser,
  rejectAdminVisit,
  type AdminUser,
  type AdminUserStatusFilter,
  type AdminVisit,
} from "../lib/api";
import { userMessage } from "../lib/errors";
import { useI18n } from "../i18n/LanguageContext";

type AdminUsersPanelProps = {
  currentUserId: number;
};

export function AdminUsersPanel({ currentUserId }: AdminUsersPanelProps) {
  const { t } = useI18n();
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [usersLoading, setUsersLoading] = useState(false);
  const [usersError, setUsersError] = useState<string | null>(null);
  const [searchInput, setSearchInput] = useState("");
  const [searchTerm, setSearchTerm] = useState("");
  const [statusFilter, setStatusFilter] = useState<AdminUserStatusFilter>("all");
  const [userBusyId, setUserBusyId] = useState<number | null>(null);
  const [userMsg, setUserMsg] = useState<string | null>(null);

  const [selectedUser, setSelectedUser] = useState<AdminUser | null>(null);
  const [visits, setVisits] = useState<AdminVisit[]>([]);
  const [visitsLoading, setVisitsLoading] = useState(false);
  const [visitsError, setVisitsError] = useState<string | null>(null);
  const [visitBusyId, setVisitBusyId] = useState<number | null>(null);
  const [visitMsg, setVisitMsg] = useState<string | null>(null);

  const loadUsers = useCallback(async () => {
    setUsersLoading(true);
    setUsersError(null);
    try {
      const data = await listAdminUsers({
        q: searchTerm,
        status: statusFilter,
        limit: 50,
        offset: 0,
      });
      setUsers(data.items);
      setSelectedUser((current) =>
        current ? (data.items.find((item) => item.id === current.id) ?? current) : null
      );
    } catch (e) {
      setUsersError(userMessage(e, t));
    } finally {
      setUsersLoading(false);
    }
  }, [searchTerm, statusFilter, t]);

  useEffect(() => {
    void loadUsers();
  }, [loadUsers]);

  const loadVisits = useCallback(
    async (userId: number) => {
      setVisitsLoading(true);
      setVisitsError(null);
      try {
        const data = await listAdminUserVisits(userId, { limit: 50, offset: 0 });
        setVisits(data.items);
      } catch (e) {
        setVisitsError(userMessage(e, t));
      } finally {
        setVisitsLoading(false);
      }
    },
    [t]
  );

  const handleSearch = (event: FormEvent) => {
    event.preventDefault();
    setSearchTerm(searchInput.trim());
  };

  const handleSelectUser = (user: AdminUser) => {
    setSelectedUser(user);
    setVisitMsg(null);
    setVisits([]);
    void loadVisits(user.id);
  };

  const handleToggleActive = async (user: AdminUser) => {
    setUserBusyId(user.id);
    setUserMsg(null);
    setUsersError(null);
    try {
      const updated = await patchAdminUser(user.id, { is_active: !user.is_active });
      setUsers((current) => current.map((item) => (item.id === updated.id ? updated : item)));
      setSelectedUser((current) => (current?.id === updated.id ? updated : current));
      setUserMsg(
        updated.is_active
          ? t("admin.userActivatedMsg", { id: updated.id })
          : t("admin.userDeactivatedMsg", { id: updated.id })
      );
    } catch (e) {
      setUsersError(userMessage(e, t));
    } finally {
      setUserBusyId(null);
    }
  };

  const handleRejectVisit = async (visit: AdminVisit) => {
    if (!window.confirm(t("admin.submissionRejectConfirm"))) return;
    setVisitBusyId(visit.id);
    setVisitMsg(null);
    setVisitsError(null);
    try {
      await rejectAdminVisit(visit.id);
      setVisitMsg(t("admin.submissionRejectedMsg", { id: visit.id }));
      if (selectedUser) {
        await Promise.all([loadVisits(selectedUser.id), loadUsers()]);
      }
    } catch (e) {
      setVisitsError(userMessage(e, t));
    } finally {
      setVisitBusyId(null);
    }
  };

  return (
    <>
      <section className="admin-subsection" data-testid="admin-users-section">
        <h2>{t("admin.usersTitle")}</h2>
        <p>{t("admin.usersDesc")}</p>
        <form className="admin-users-toolbar" onSubmit={handleSearch}>
          <label className="admin-field">
            <span className="admin-field__label">{t("admin.userSearch")}</span>
            <input
              className="input"
              data-testid="admin-user-search"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder={t("admin.userSearchPlaceholder")}
            />
          </label>
          <label className="admin-field admin-field--compact">
            <span className="admin-field__label">{t("admin.userStatusFilter")}</span>
            <select
              className="input"
              data-testid="admin-user-status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as AdminUserStatusFilter)}
            >
              <option value="all">{t("admin.userStatusAll")}</option>
              <option value="active">{t("admin.userStatusActive")}</option>
              <option value="inactive">{t("admin.userStatusInactive")}</option>
            </select>
          </label>
          <button
            type="submit"
            className="btn btn--primary btn--small"
            data-testid="admin-user-search-submit"
          >
            {t("admin.userSearch")}
          </button>
          <button
            type="button"
            className="btn btn--ghost btn--small"
            data-testid="admin-user-refresh"
            disabled={usersLoading}
            onClick={() => void loadUsers()}
          >
            {usersLoading ? t("common.loading") : t("admin.userRefresh")}
          </button>
        </form>
        {userMsg && (
          <div
            className="admin-note admin-note--success"
            role="status"
            data-testid="admin-users-msg"
          >
            {userMsg}
          </div>
        )}
        {usersError && (
          <div
            className="admin-note admin-note--error"
            role="alert"
            data-testid="admin-users-error"
          >
            {usersError}
          </div>
        )}
        {usersLoading && users.length === 0 ? (
          <div>{t("common.loading")}</div>
        ) : users.length === 0 ? (
          <p className="admin-empty" data-testid="admin-users-empty">
            {t("admin.userEmpty")}
          </p>
        ) : (
          <div className="admin-table-wrap">
            <table className="admin-table" data-testid="admin-user-list">
              <thead>
                <tr>
                  <th>{t("admin.userColName")}</th>
                  <th>{t("admin.userColEmail")}</th>
                  <th>{t("admin.userColStatus")}</th>
                  <th>{t("admin.userColVisits")}</th>
                  <th>{t("admin.userColPoints")}</th>
                  <th>{t("admin.userColLastLogin")}</th>
                  <th>{t("admin.userColActions")}</th>
                </tr>
              </thead>
              <tbody>
                {users.map((user) => {
                  const selected = selectedUser?.id === user.id;
                  const isSelf = user.id === currentUserId;
                  return (
                    <tr
                      key={user.id}
                      data-testid={`admin-user-row-${user.id}`}
                      className={selected ? "admin-table__row--selected" : undefined}
                    >
                      <td>
                        <strong>{user.display_name}</strong>
                        <div className="admin-table__sub">
                          #{user.id} - {user.role}
                        </div>
                      </td>
                      <td>{user.email}</td>
                      <td>
                        <span
                          className={`admin-badge ${
                            user.is_active ? "admin-badge--high" : "admin-badge--low"
                          }`}
                        >
                          {user.is_active
                            ? t("admin.userStatusActive")
                            : t("admin.userStatusInactive")}
                        </span>
                      </td>
                      <td>{user.visit_count}</td>
                      <td>{user.points}</td>
                      <td>
                        {user.last_login_at
                          ? new Date(user.last_login_at).toLocaleDateString()
                          : "-"}
                      </td>
                      <td>
                        <div className="admin-row-actions">
                          <button
                            type="button"
                            className="btn btn--ghost btn--small"
                            data-testid={`admin-user-visits-${user.id}`}
                            onClick={() => handleSelectUser(user)}
                          >
                            {t("admin.viewSubmissions")}
                          </button>
                          <button
                            type="button"
                            className={`btn btn--small ${
                              user.is_active ? "btn--ghost" : "btn--secondary"
                            }`}
                            data-testid={`admin-user-toggle-${user.id}`}
                            disabled={isSelf || userBusyId === user.id}
                            title={isSelf ? t("admin.userSelfHint") : undefined}
                            onClick={() => void handleToggleActive(user)}
                          >
                            {userBusyId === user.id
                              ? t("common.loading")
                              : user.is_active
                                ? t("admin.userDeactivate")
                                : t("admin.userActivate")}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="admin-subsection" data-testid="admin-submissions-section">
        <h2>{t("admin.submissionsTitle")}</h2>
        <p>
          {selectedUser
            ? t("admin.submissionsDesc", { name: selectedUser.display_name })
            : t("admin.submissionsPickUser")}
        </p>
        {visitMsg && (
          <div
            className="admin-note admin-note--success"
            role="status"
            data-testid="admin-visits-msg"
          >
            {visitMsg}
          </div>
        )}
        {visitsError && (
          <div
            className="admin-note admin-note--error"
            role="alert"
            data-testid="admin-visits-error"
          >
            {visitsError}
          </div>
        )}
        {selectedUser &&
          (visitsLoading && visits.length === 0 ? (
            <div data-testid="admin-visits-loading">{t("admin.submissionsLoading")}</div>
          ) : visits.length === 0 ? (
            <p className="admin-empty" data-testid="admin-visits-empty">
              {t("admin.submissionsEmpty")}
            </p>
          ) : (
            <div className="admin-table-wrap">
              <table className="admin-table" data-testid="admin-visit-list">
                <thead>
                  <tr>
                    <th>{t("admin.submissionColPoi")}</th>
                    <th>{t("admin.submissionColVisited")}</th>
                    <th>{t("admin.submissionColRating")}</th>
                    <th>{t("admin.submissionColComment")}</th>
                    <th>{t("admin.submissionColPoints")}</th>
                    <th>{t("admin.submissionColStatus")}</th>
                    <th>{t("admin.submissionColActions")}</th>
                  </tr>
                </thead>
                <tbody>
                  {visits.map((visit) => (
                    <tr key={visit.id} data-testid={`admin-visit-row-${visit.id}`}>
                      <td>
                        {visit.poi_name ?? t("admin.submissionUnknownPoi", { id: visit.poi_id })}
                        {visit.category_slug && (
                          <div className="admin-table__sub">{visit.category_slug}</div>
                        )}
                      </td>
                      <td>
                        {visit.visited_at ? new Date(visit.visited_at).toLocaleString() : "-"}
                      </td>
                      <td>{visit.rating != null ? "★".repeat(visit.rating) : "-"}</td>
                      <td>{visit.comment ?? "-"}</td>
                      <td>{visit.points}</td>
                      <td>
                        <span
                          className={`admin-badge ${
                            visit.status === "active" ? "admin-badge--high" : "admin-badge--low"
                          }`}
                        >
                          {visit.status === "active"
                            ? t("admin.submissionActive")
                            : t("admin.submissionRemoved")}
                        </span>
                      </td>
                      <td>
                        {visit.status === "active" && (
                          <button
                            type="button"
                            className="btn btn--ghost btn--small"
                            data-testid={`admin-visit-reject-${visit.id}`}
                            disabled={visitBusyId === visit.id}
                            onClick={() => void handleRejectVisit(visit)}
                          >
                            {visitBusyId === visit.id
                              ? t("common.loading")
                              : t("admin.submissionReject")}
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
      </section>
    </>
  );
}
