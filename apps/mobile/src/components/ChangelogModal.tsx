import { Modal, ScrollView, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { t as tr, type I18nKey, type Locale } from "@su-tu/shared";

const CHANGELOG_KEYS: I18nKey[] = [
  "changelog.tips",
  "changelog.rotation",
  "changelog.measure",
  "changelog.locate",
  "changelog.achievements",
  "changelog.offline",
];

export type ChangelogModalProps = {
  visible: boolean;
  onClose: () => void;
  locale: Locale;
};

/** Localized release notes shown from the settings modal. */
export function ChangelogModal({ visible, onClose, locale }: ChangelogModalProps) {
  const t = (key: I18nKey, params?: Record<string, string | number>) =>
    tr(locale, key, params);
  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onClose}
      testID="changelog-modal"
    >
      <View style={styles.backdrop}>
        <View style={styles.card} testID="changelog-dialog">
          <ScrollView style={styles.scroll} contentContainerStyle={styles.content}>
            <Text style={styles.title}>{t("changelog.title")}</Text>
            <View style={styles.meta}>
              <Text style={styles.version}>
                {t("changelog.version", { version: "0.1.0" })}
              </Text>
              <Text style={styles.date}>{t("changelog.releaseDate")}</Text>
            </View>
            {CHANGELOG_KEYS.map((key) => (
              <Text key={key} style={styles.item}>
                • {t(key)}
              </Text>
            ))}
          </ScrollView>
          <TouchableOpacity
            style={styles.done}
            onPress={onClose}
            accessibilityRole="button"
            testID="changelog-close"
          >
            <Text style={styles.doneText}>{t("tips.close")}</Text>
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    justifyContent: "center",
    padding: 16,
    backgroundColor: "rgba(15,23,42,0.45)",
  },
  card: {
    maxHeight: "85%",
    padding: 16,
    borderRadius: 16,
    backgroundColor: "#ffffff",
  },
  scroll: { flexGrow: 0 },
  content: { paddingBottom: 8 },
  title: { fontSize: 20, fontWeight: "700", color: "#0f172a", marginBottom: 10 },
  meta: {
    flexDirection: "row",
    alignItems: "baseline",
    justifyContent: "space-between",
    gap: 12,
    marginBottom: 10,
  },
  version: { fontSize: 14, fontWeight: "700", color: "#0f172a" },
  date: { fontSize: 12, color: "#64748b" },
  item: { fontSize: 13, lineHeight: 19, color: "#334155", marginBottom: 7 },
  done: {
    alignItems: "center",
    justifyContent: "center",
    minHeight: 48,
    marginTop: 10,
    borderRadius: 10,
    backgroundColor: "#1e40af",
  },
  doneText: { color: "#ffffff", fontSize: 15, fontWeight: "700" },
});
