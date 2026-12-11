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
      <Path d={ICON_PATHS.funnel} fill={color} />
    </Svg>
  );
}

/** Material settings gear. */
export function GearIcon({ color = "#1e40af", size = 22 }: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path d={ICON_PATHS.gear} fill={color} />
    </Svg>
  );
}
