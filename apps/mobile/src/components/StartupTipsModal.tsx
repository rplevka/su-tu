import { useEffect, useState } from "react";
import { Modal, ScrollView, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import {
  moveTipIndex,
  t as tr,
  tipCounter,
  type I18nKey,
  type Locale,
} from "@su-tu/shared";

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
  const [current, setCurrent] = useState(0);
  useEffect(() => {
    if (visible) setCurrent(0);
  }, [visible]);
  const tip = TIPS[current] ?? TIPS[0];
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
            <View key={tip.title} style={styles.item}>
              <Text style={styles.itemTitle}>{t(tip.title)}</Text>
              <Text style={styles.itemBody}>{t(tip.body)}</Text>
            </View>
            <View style={styles.navRow}>
              <TouchableOpacity
                style={[styles.navButton, current === 0 && styles.navButtonDisabled]}
                onPress={() => setCurrent((index) => moveTipIndex(index, -1, TIPS.length))}
                disabled={current === 0}
                accessibilityRole="button"
                accessibilityLabel={t("tips.prev")}
                testID="tips-prev"
              >
                <Text style={styles.navButtonText}>←</Text>
              </TouchableOpacity>
              <Text style={styles.counter} testID="tips-counter">
                {tipCounter(current, TIPS.length)}
              </Text>
              <TouchableOpacity
                style={[
                  styles.navButton,
                  current === TIPS.length - 1 && styles.navButtonDisabled,
                ]}
                onPress={() => setCurrent((index) => moveTipIndex(index, 1, TIPS.length))}
                disabled={current === TIPS.length - 1}
                accessibilityRole="button"
                accessibilityLabel={t("tips.next")}
                testID="tips-next"
              >
                <Text style={styles.navButtonText}>→</Text>
              </TouchableOpacity>
            </View>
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
  navRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 16,
    marginTop: 4,
    marginBottom: 4,
  },
  navButton: {
    width: 44,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: "#cbd5e1",
    borderRadius: 22,
    backgroundColor: "#ffffff",
  },
  navButtonDisabled: { opacity: 0.35 },
  navButtonText: { fontSize: 20, lineHeight: 22, color: "#0f172a" },
  counter: { minWidth: 44, textAlign: "center", fontSize: 13, fontWeight: "700", color: "#64748b" },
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
