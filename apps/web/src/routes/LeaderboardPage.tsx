import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { useLeaderboard } from "../hooks/useLeaderboard";
import { useCategories } from "../hooks/useCategories";
import { fetchMyLeaderboard, isAuthenticated } from "../lib/api";
import type { LeaderboardPeriod } from "../lib/api";
import { LanguageToggle, useI18n } from "../i18n/LanguageContext";

export function LeaderboardPage() {
  const { t } = useI18n();
  const [period, setPeriod] = useState<LeaderboardPeriod>("all");
  const [category, setCategory] = useState<string>("");
  const authed = isAuthenticated();

  const boardQ = useLeaderboard({ period, category: category || null, limit: 50 });
  const categoriesQ = useCategories();
  const meQ = useQuery({
    queryKey: ["leaderboard", "me", period, category || null],
    queryFn: () => fetchMyLeaderboard({ period, category: category || null }),
    enabled: authed,
    staleTime: 30 * 1000,
    retry: false,
  });

  const items = boardQ.data?.items ?? [];
  const myId = meQ.data?.user_id ?? null;
  const myRow = items.find((item) => item.user_id === myId) ?? null;

  return (
    <div className="page-shell" data-testid="leaderboard-page">
      <header className="page-header">
        <div>
          <h1>{t("leaderboard.title")}</h1>
          <p className="page-subtitle">{t("leaderboard.subtitle")}</p>
        </div>
        <nav className="page-nav">
          <Link to="/" className="btn btn--ghost btn--small">
            {t("nav.backToMap")}
          </Link>
          <Link to="/rules" className="btn btn--ghost btn--small">
            {t("nav.rules")}
          </Link>
          <LanguageToggle />
        </nav>
      </header>

      <div className="leaderboard-filters">
        <label>
          {t("leaderboard.period")}{" "}
          <select
            data-testid="leaderboard-period"
            value={period}
            onChange={(e) => setPeriod(e.target.value as LeaderboardPeriod)}
          >
            <option value="all">{t("leaderboard.periodAll")}</option>
            <option value="year">{t("leaderboard.periodYear")}</option>
            <option value="month">{t("leaderboard.periodMonth")}</option>
          </select>
        </label>
        <label>
          {t("leaderboard.category")}{" "}
          <select
            data-testid="leaderboard-category"
            value={category}
            onChange={(e) => setCategory(e.target.value)}
          >
            <option value="">{t("leaderboard.categoryAll")}</option>
            {(categoriesQ.data ?? []).map((c) => (
              <option key={c.slug} value={c.slug}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
      </div>

      {boardQ.isLoading && <div className="page-state">{t("common.loading")}</div>}
      {boardQ.error && (
        <div className="page-error">
          {t("leaderboard.loadFailed", { message: (boardQ.error as Error).message })}
        </div>
      )}

      {!boardQ.isLoading && !boardQ.error && items.length === 0 && (
        <div className="page-state" data-testid="leaderboard-empty">
          {t("leaderboard.empty")}
        </div>
      )}

      {items.length > 0 && (
        <table className="leaderboard-table" data-testid="leaderboard-list">
          <thead>
            <tr>
              <th>{t("leaderboard.rank")}</th>
              <th>{t("leaderboard.name")}</th>
              <th>{t("leaderboard.points")}</th>
              <th>{t("leaderboard.poiCount")}</th>
              <th>{t("leaderboard.firstFinds")}</th>
            </tr>
          </thead>
          <tbody>
            {items.map((item) => (
              <tr
                key={item.user_id}
                data-testid={`leaderboard-row-${item.user_id}`}
                className={item.user_id === myId ? "leaderboard-row--me" : undefined}
              >
                <td>{item.rank ?? "-"}</td>
                <td>{item.display_name}</td>
                <td>{item.points}</td>
                <td>{item.poi_count}</td>
                <td>{item.first_finds}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {authed && meQ.data && !myRow && (
        <div className="leaderboard-me" data-testid="leaderboard-me">
          <h2>{t("leaderboard.yourRank")}</h2>
          <div className="leaderboard-me__row">
            <span>{meQ.data.rank ?? t("profile.unranked")}</span>
            <strong>{meQ.data.display_name}</strong>
            <span>{t("leaderboard.pointsValue", { points: meQ.data.points })}</span>
            <span>
              {t("leaderboard.poiCountValue", { count: meQ.data.poi_count })}
            </span>
            <span>
              {t("leaderboard.firstFindsValue", { count: meQ.data.first_finds })}
            </span>
          </div>
        </div>
      )}

      <footer className="page-footer">
        <Link to="/rules">{t("nav.rules")}</Link>
      </footer>
    </div>
  );
}
