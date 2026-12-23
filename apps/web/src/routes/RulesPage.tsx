import { Link } from "react-router-dom";
import { useCategories } from "../hooks/useCategories";
import { buildRuleExamples } from "../lib/gamification";
import { useI18n } from "../i18n/LanguageContext";

type ConfigValue = { base: string; cooldown: string; pct: string; cap: string };

function readConfig(categories: { config: Record<string, unknown> }[]): ConfigValue {
  const config = categories.find((c) => c.config)?.config ?? {};
  const read = (key: string, fallback: string) => {
    const value = config[key];
    return typeof value === "number" || typeof value === "string"
      ? String(value)
      : fallback;
  };
  return {
    base: read("base_points", "100"),
    cooldown: read("revisit_cooldown_days", "30"),
    pct: read("revisit_points_pct", "25"),
    cap: read("max_paid_revisits_per_year", "4"),
  };
}

const ELEVATION_ROWS: Array<{ elevation: string; multiplier: string }> = [
  { elevation: "0 m", multiplier: "1.00" },
  { elevation: "500 m", multiplier: "1.33" },
  { elevation: "1000 m", multiplier: "1.50" },
  { elevation: "2000 m", multiplier: "1.67" },
  { elevation: "4000 m", multiplier: "1.80" },
  { elevation: "8000 m", multiplier: "1.89" },
];

const DISCOVERY_ROWS: Array<{ rank: string; bonus: string }> = [
  { rank: "1", bonus: "+100%" },
  { rank: "2", bonus: "+90%" },
  { rank: "3", bonus: "+80%" },
  { rank: "4", bonus: "+70%" },
  { rank: "5", bonus: "+60%" },
  { rank: "6", bonus: "+50%" },
  { rank: "7", bonus: "+40%" },
  { rank: "8", bonus: "+30%" },
  { rank: "9", bonus: "+20%" },
  { rank: "10", bonus: "+10%" },
];

export function RulesPage() {
  const { t } = useI18n();
  const categoriesQ = useCategories();
  const config = readConfig(categoriesQ.data ?? []);
  const examples = buildRuleExamples(Number(config.base), Number(config.pct));
  const first = examples[0];

  return (
    <div className="page-shell" data-testid="rules-page">
      <header className="page-header">
        <div>
          <h1>{t("rules.title")}</h1>
          <p className="page-subtitle">{t("rules.subtitle")}</p>
        </div>
        <nav className="page-nav">
          <Link to="/" className="btn btn--ghost btn--small">
            {t("nav.backToMap")}
          </Link>
          <Link to="/leaderboard" className="btn btn--ghost btn--small">
            {t("nav.leaderboard")}
          </Link>
        </nav>
      </header>

      <section className="rules-section">
        <h2>{t("rules.baseTitle")}</h2>
        <p>{t("rules.baseDesc", { base: config.base })}</p>
      </section>

      <section className="rules-section">
        <h2>{t("rules.elevationTitle")}</h2>
        <p>{t("rules.elevationDesc")}</p>
        <pre className="rules-formula">
          <code>difficulty = 1 + elevation_m / (elevation_m + 1000)</code>
        </pre>
        <p>{t("rules.elevationBounded")}</p>
        <table className="rules-table" data-testid="rules-elevation-table">
          <thead>
            <tr>
              <th>{t("rules.elevationColumn")}</th>
              <th>{t("rules.multiplierColumn")}</th>
            </tr>
          </thead>
          <tbody>
            {ELEVATION_ROWS.map((row) => (
              <tr key={row.elevation}>
                <td>{row.elevation}</td>
                <td>{row.multiplier}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="rules-section">
        <h2>{t("rules.strahlerTitle")}</h2>
        <p>{t("rules.strahlerDesc")}</p>
        <pre className="rules-formula">
          <code>difficulty = min(1.6, 1 + 0.08 * (strahler_order - 1))</code>
        </pre>
        <p>{t("rules.strahlerMissing")}</p>
      </section>

      <section className="rules-section">
        <h2>{t("rules.discoveryTitle")}</h2>
        <p>{t("rules.discoveryDesc")}</p>
        <pre className="rules-formula">
          <code>bonus_pct = max(0, 110 - 10 * rank)</code>
        </pre>
        <table className="rules-table" data-testid="rules-discovery-table">
          <thead>
            <tr>
              <th>{t("rules.visitRankColumn")}</th>
              <th>{t("rules.bonusColumn")}</th>
            </tr>
          </thead>
          <tbody>
            {DISCOVERY_ROWS.map((row) => (
              <tr key={row.rank}>
                <td>{row.rank}</td>
                <td>{row.bonus}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p>{t("rules.discoveryAfter")}</p>
        <p>{t("rules.discoveryRevisit")}</p>
      </section>

      <section className="rules-section" data-testid="rules-revisit">
        <h2>{t("rules.revisitTitle")}</h2>
        <p>
          {t("rules.revisitDesc", {
            cooldown: config.cooldown,
            pct: config.pct,
            cap: config.cap,
          })}
        </p>
        <p>{t("rules.revisitCapDesc", { cap: config.cap })}</p>
        <p>{t("rules.revisitEarly")}</p>
        <p>{t("rules.revisitCapped")}</p>
      </section>

      <section className="rules-section" data-testid="rules-ranking">
        <h2>{t("rules.rankingTitle")}</h2>
        <p>{t("rules.rankingDesc")}</p>
        <p>
          <code>ORDER BY points desc, user_id asc</code>
        </p>
        <p>{t("rules.rankingPeriods")}</p>
        <p>{t("rules.rankingFilters")}</p>
      </section>

      <section className="rules-section" data-testid="rules-examples">
        <h2>{t("rules.examplesTitle")}</h2>
        <p>{t("rules.examplesDesc", { base: config.base })}</p>
        <table className="rules-table">
          <thead>
            <tr>
              <th>{t("rules.examplePoi")}</th>
              <th>{t("rules.exampleValue")}</th>
              <th>{t("rules.exampleFirst")}</th>
              <th>{t("rules.exampleRank10")}</th>
              <th>{t("rules.exampleRegular")}</th>
              <th>{t("rules.exampleRevisit")}</th>
            </tr>
          </thead>
          <tbody>
            {examples.map((example) => (
              <tr key={example.elevation}>
                <td>{example.elevation} m</td>
                <td>{example.value}</td>
                <td>{example.firstFinder}</td>
                <td>{example.rank10}</td>
                <td>{example.regular}</td>
                <td>{example.revisit}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="hint--muted">
          {t("rules.examplesCalc", {
            first: `${first.value} + ${first.firstFinder - first.value}`,
            rank10: `${first.value} + ${first.rank10 - first.value}`,
            revisit: `round(${first.value} * ${config.pct} / 100)`,
          })}
        </p>
      </section>

      <section className="rules-section" data-testid="rules-achievements">
        <h2>{t("rules.achievementsTitle")}</h2>
        <p>{t("rules.achievementsDesc")}</p>
        <p>{t("rules.achievementsHonors")}</p>
        <p>{t("rules.achievementsActivity")}</p>
        <p>{t("rules.achievementsDynamic")}</p>
      </section>

      <section className="rules-section">
        <h2>{t("rules.adminTitle")}</h2>
        <p>{t("rules.adminDesc")}</p>
        <ul>
          <li>
            {t("rules.adminBase", { base: config.base })}
          </li>
          <li>
            {t("rules.adminCooldown", { cooldown: config.cooldown })}
          </li>
          <li>
            {t("rules.adminPct", { pct: config.pct })}
          </li>
          <li>
            {t("rules.adminCap", { cap: config.cap })}
          </li>
        </ul>
      </section>

      <footer className="page-footer">
        <Link to="/">{t("nav.backToMap")}</Link>
        <Link to="/leaderboard">{t("nav.leaderboard")}</Link>
      </footer>
    </div>
  );
}
