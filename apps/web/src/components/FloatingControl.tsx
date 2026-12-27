import type { IconName } from "@su-tu/shared";
import { Icon } from "./Icon";

export type FloatingControlProps = {
  label: string;
  icon: IconName;
  onClick: () => void;
  active?: boolean;
  pressed?: boolean;
  className?: string;
  testId?: string;
};

/**
 * Square map control with an icon, an accessible label, and an optional
 * active-state dot. The 44 px size comes from the shared control token.
 */
export function FloatingControl({
  label,
  icon,
  onClick,
  active = false,
  pressed,
  className,
  testId,
}: FloatingControlProps) {
  const classNames = [
    "floating-control",
    active ? "floating-control--active" : null,
    className,
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <button
      type="button"
      className={classNames}
      onClick={onClick}
      aria-label={label}
      aria-pressed={pressed}
      title={label}
      data-testid={testId}
    >
      <Icon name={icon} />
      {active && <span className="floating-control__dot" aria-hidden="true" />}
    </button>
  );
}
