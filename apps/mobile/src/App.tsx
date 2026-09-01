import { Text, View } from "react-native";

// Scaffolding — replace with Expo map per §9.3
// Screens mirror web: Map | List | Profile. Bottom tab. Map is primary.
// GPS flow: requestForegroundPermissionsAsync + accuracy circle + "Log visit" gated
// by accuracy < threshold && distance < radius (§11). Haptics on success.
// Share packages: import Zod schemas + haversine from @su-tu/shared.

export default function App() {
  return (
    <View style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: 24 }}>
      <Text style={{ fontSize: 22, fontWeight: "600" }}>su-tu — jsem tu</Text>
      <Text style={{ marginTop: 8, textAlign: "center", color: "#64748b" }}>
        Expo scaffold (§9.3). Future: MapLibre + GPS → POST /visits flow.
      </Text>
      <Text style={{ marginTop: 16, color: "#0f766e" }}>
        See docs/design.md §9.3 for mobile spec.
      </Text>
    </View>
  );
}
