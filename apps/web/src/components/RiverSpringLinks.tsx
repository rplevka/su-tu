import type { PoiFeature, RiverSpring } from "../lib/api";
import { useI18n } from "../i18n/LanguageContext";
import { Icon } from "./Icon";

type RiverSpringLinksProps = {
  springs: RiverSpring[];
  onOpenSpring?: (spring: PoiFeature) => void;
};

export function RiverSpringLinks({ springs, onOpenSpring }: RiverSpringLinksProps) {
  const { t } = useI18n();
  if (springs.length === 0) return null;
  return (
    <div className="poi-sheet__river-springs" data-testid="river-spring-links">
      <span className="poi-sheet__river-springs-label">{t("detail.riverSprings")}</span>
      <div className="poi-sheet__river-springs-list">
        {springs.map(({ spring }) => {
          const label = t("detail.openRiverSpring", { name: spring.properties.name });
          return (
            <button
              key={spring.properties.id}
              type="button"
              className="poi-sheet__river-spring"
              data-testid={`river-spring-${spring.properties.id}`}
              aria-label={label}
              title={label}
              onClick={() => onOpenSpring?.(spring)}
            >
              <Icon name="droplet" size={16} />
              <span>{spring.properties.name}</span>
              <Icon name="chevron-right" size={14} />
            </button>
          );
        })}
      </div>
    </div>
  );
}
