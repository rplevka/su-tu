import Svg, { Path } from "react-native-svg";
import { ICON_PATHS } from "@su-tu/shared";

type IconProps = {
  color?: string;
  size?: number;
};

/** Material-style funnel used for filter controls. */
export function FunnelIcon({ color = "#1e40af", size = 22 }: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path d="M3 5h18l-7 8v6l-4 2v-8L3 5z" fill={color} />
    </Svg>
  );
}

/** Material settings gear. */
export function GearIcon({ color = "#1e40af", size = 22 }: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path
        d="M19.14 12.94a7.43 7.43 0 0 0 .05-.94 7.43 7.43 0 0 0-.05-.94l2.03-1.58a.5.5 0 0 0 .12-.61l-1.92-3.32a.5.5 0 0 0-.59-.22l-2.39.96a7.03 7.03 0 0 0-1.62-.94l-.36-2.54a.5.5 0 0 0-.5-.42h-3.8a.5.5 0 0 0-.5.42l-.36 2.54a7.03 7.03 0 0 0-1.62.94l-2.39-.96a.5.5 0 0 0-.59.22L2.72 8.87a.5.5 0 0 0 .12.61l2.03 1.58a7.43 7.43 0 0 0 0 1.88l-2.03 1.58a.5.5 0 0 0-.12.61l1.92 3.32a.5.5 0 0 0 .59.22l2.39-.96a7.03 7.03 0 0 0 1.62.94l.36 2.54a.5.5 0 0 0 .5.42h3.8a.5.5 0 0 0 .5-.42l.36-2.54a7.03 7.03 0 0 0 1.62-.94l2.39.96a.5.5 0 0 0 .59-.22l1.92-3.32a.5.5 0 0 0-.12-.61zM12 15.5A3.5 3.5 0 1 1 15.5 12 3.5 3.5 0 0 1 12 15.5z"
        fill={color}
      />
    </Svg>
  );
}

/** Material share icon used in the POI detail header. */
export function ShareIcon({ color = "#1e40af", size = 22 }: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path d={ICON_PATHS.share} fill={color} />
    </Svg>
  );
}

/** Material droplet icon used for river spring links. */
export function DropletIcon({ color = "#1e40af", size = 16 }: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path d={ICON_PATHS.droplet} fill={color} />
    </Svg>
  );
}

/** Material chevron-right icon used for navigable list rows. */
export function ChevronRightIcon({ color = "#1e40af", size = 16 }: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path d={ICON_PATHS["chevron-right"]} fill={color} />
    </Svg>
  );
}
