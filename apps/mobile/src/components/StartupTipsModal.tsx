import { Modal, ScrollView, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { t as tr, type I18nKey, type Locale } from "@su-tu/shared";

const TIPS: { title: I18nKey; body: I18nKey }[] = [
  { title: "tips.rotateTitle", body: "tips.rotateBody" },
  { title: "tips.measureTitle", body: "tips.measureBody" },
  { title: "tips.locateTitle", body: "tips.locateBody" },
  { title: "tips.navigateTitle", body: "tips.navigateBody" },
  { title: "tips.collectTitle", body: "tips.collectBody" },
];

export type StartupTipsModalProps = {
  visible: boolean;
  onClose: () => void;
  showOnStartup: boolean;
  onChangeShowOnStartup: (enabled: boolean) => void;
  locale: Locale;
  saving?: boolean;
};

/** Scrollable onboarding tips dialog shown once on app startup. */
export function StartupTipsModal({
  visible,
  onClose,
  showOnStartup,
  onChangeShowOnStartup,
  locale,
  saving = false,
}: StartupTipsModalProps) {
  const t = (key: I18nKey) => tr(locale, key);
  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onClose}
      testID="startup-tips-modal"
    >
      <View style={styles.backdrop}>
        <View style={styles.card} testID="startup-tips-dialog">
          <ScrollView
            style={styles.scroll}
            contentContainerStyle={styles.content}
            keyboardShouldPersistTaps="handled"
          >
            <Text style={styles.title}>{t("tips.title")}</Text>
            {TIPS.map((tip) => (
              <View key={tip.title} style={styles.item}>
                <Text style={styles.itemTitle}>{t(tip.title)}</Text>
                <Text style={styles.itemBody}>{t(tip.body)}</Text>
              </View>
            ))}
            <TouchableOpacity
              style={styles.checkRow}
              onPress={() => onChangeShowOnStartup(!showOnStartup)}
              disabled={saving}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: !showOnStartup, disabled: saving }}
              testID="tips-dont-show"
            >
              <View style={[styles.checkbox, !showOnStartup && styles.checkboxChecked]}>
                {!showOnStartup ? <Text style={styles.checkboxMark}>✓</Text> : null}
              </View>
              <Text style={styles.checkLabel}>{t("tips.dontShow")}</Text>
            </TouchableOpacity>
          </ScrollView>
          <TouchableOpacity
            style={styles.done}
            onPress={onClose}
            accessibilityRole="button"
            testID="tips-done"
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
  title: { fontSize: 20, fontWeight: "700", color: "#0f172a", marginBottom: 12 },
  item: {
    padding: 10,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: "#e2e8f0",
    borderRadius: 10,
    backgroundColor: "#f8fafc",
  },
  itemTitle: { fontSize: 14, fontWeight: "700", color: "#0f172a", marginBottom: 3 },
  itemBody: { fontSize: 13, lineHeight: 18, color: "#334155" },
  checkRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    minHeight: 48,
    marginTop: 4,
  },
  checkbox: {
    width: 22,
    height: 22,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 2,
    borderColor: "#94a3b8",
    borderRadius: 5,
    backgroundColor: "#ffffff",
  },
  checkboxChecked: { borderColor: "#1e40af", backgroundColor: "#1e40af" },
  checkboxMark: { color: "#ffffff", fontSize: 14, fontWeight: "700", lineHeight: 16 },
  checkLabel: { flex: 1, fontSize: 14, color: "#0f172a" },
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
