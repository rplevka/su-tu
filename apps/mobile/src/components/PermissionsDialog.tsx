import { Modal, ScrollView, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { t as tr, type I18nKey, type Locale } from "@su-tu/shared";
import {
  permissionAction,
  permissionRowState,
  type PermissionId,
  type PermissionStatuses,
} from "../lib/permissions";

const ROWS: { id: PermissionId; title: I18nKey; reason: I18nKey }[] = [
  {
    id: "location",
    title: "permissions.location",
    reason: "permissions.locationReason",
  },
  {
    id: "notifications",
    title: "permissions.notifications",
    reason: "permissions.notificationsReason",
  },
  {
    id: "camera",
    title: "permissions.camera",
    reason: "permissions.cameraReason",
  },
];

export type PermissionsDialogProps = {
  visible: boolean;
  statuses: PermissionStatuses;
  focused?: PermissionId | null;
  locale: Locale;
  onRequest: (id: PermissionId) => void;
  onOpenSettings: () => void;
  onClose: () => void;
};

/** First-launch and contextual permissions dialog with per-row actions. */
export function PermissionsDialog({
  visible,
  statuses,
  focused = null,
  locale,
  onRequest,
  onOpenSettings,
  onClose,
}: PermissionsDialogProps) {
  const t = (key: I18nKey) => tr(locale, key);
  const titleKey: I18nKey =
    focused === "camera" ? "permissions.cameraTitle" : "permissions.title";
  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onClose}
      testID="permissions-modal"
    >
      <View style={styles.backdrop}>
        <View style={styles.card} testID="permissions-dialog">
          <ScrollView
            style={styles.scroll}
            contentContainerStyle={styles.content}
            keyboardShouldPersistTaps="handled"
          >
            <Text style={styles.title}>{t(titleKey)}</Text>
            {focused == null ? (
              <Text style={styles.intro}>{t("permissions.intro")}</Text>
            ) : null}
            {ROWS.map((row) => {
              const info = statuses[row.id];
              const action = permissionAction(info);
              const state = permissionRowState(info);
              const isFocused = focused === row.id;
              return (
                <View
                  key={row.id}
                  style={[styles.row, isFocused && styles.focusedRow]}
                  testID={`permission-row-${row.id}`}
                >
                  <View style={styles.rowText}>
                    <Text style={styles.rowTitle}>{t(row.title)}</Text>
                    <Text style={styles.rowReason}>{t(row.reason)}</Text>
                    {state === "blocked" ? (
                      <Text style={styles.blockedText}>{t("permissions.blocked")}</Text>
                    ) : null}
                  </View>
                  <TouchableOpacity
                    style={[
                      styles.actionButton,
                      action === "none" && styles.actionButtonGranted,
                    ]}
                    onPress={() =>
                      action === "grant"
                        ? onRequest(row.id)
                        : action === "settings"
                          ? onOpenSettings()
                          : undefined
                    }
                    disabled={action === "none"}
                    accessibilityRole="button"
                    accessibilityState={{ disabled: action === "none" }}
                    testID={`permission-action-${row.id}`}
                  >
                    <Text
                      style={[
                        styles.actionText,
                        action === "none" && styles.actionTextGranted,
                      ]}
                    >
                      {action === "none"
                        ? t("permissions.granted")
                        : action === "grant"
                          ? t("permissions.grant")
                          : t("permissions.openSettings")}
                    </Text>
                  </TouchableOpacity>
                </View>
              );
            })}
          </ScrollView>
          <TouchableOpacity
            style={styles.closeButton}
            onPress={onClose}
            accessibilityRole="button"
            testID="permissions-not-now"
          >
            <Text style={styles.closeButtonText}>{t("permissions.notNow")}</Text>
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
    maxHeight: "88%",
    padding: 16,
    borderRadius: 16,
    backgroundColor: "#ffffff",
  },
  scroll: { flexGrow: 0 },
  content: { paddingBottom: 8 },
  title: { fontSize: 20, fontWeight: "700", color: "#0f172a", marginBottom: 8 },
  intro: { fontSize: 13, lineHeight: 18, color: "#475569", marginBottom: 12 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    padding: 10,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: "#e2e8f0",
    borderRadius: 10,
    backgroundColor: "#f8fafc",
  },
  focusedRow: {
    borderColor: "#1e40af",
    backgroundColor: "#eff6ff",
  },
  rowText: { flex: 1 },
  rowTitle: { fontSize: 14, fontWeight: "700", color: "#0f172a" },
  rowReason: { fontSize: 12, lineHeight: 17, color: "#475569", marginTop: 2 },
  blockedText: { fontSize: 12, color: "#b91c1c", marginTop: 4, fontWeight: "600" },
  actionButton: {
    minHeight: 44,
    minWidth: 44,
    paddingHorizontal: 10,
    paddingVertical: 8,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 8,
    backgroundColor: "#1e40af",
  },
  actionButtonGranted: { backgroundColor: "#dcfce7" },
  actionText: { color: "#ffffff", fontSize: 12, fontWeight: "700", textAlign: "center" },
  actionTextGranted: { color: "#166534" },
  closeButton: {
    alignItems: "center",
    justifyContent: "center",
    minHeight: 44,
    marginTop: 4,
    borderRadius: 10,
    backgroundColor: "#f1f5f9",
  },
  closeButtonText: { color: "#334155", fontSize: 14, fontWeight: "700" },
});
