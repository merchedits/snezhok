import * as Clipboard from "expo-clipboard";
import { useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";

import { passwordRecoveryUseCases } from "../../application/auth/passwordRecoveryUseCases";
import { usePalette } from "../../hooks/usePalette";
import { useTranslation } from "../../i18n";
import { ApiError } from "../../lib/apiError";
import { validPassword } from "../../lib/authValidation";
import { productCopy, type ProductCopyKey } from "../../lib/productCopy";
import { userFacingError } from "../../lib/userFacingError";
import { AppIcon } from "../AppIcon";
import { ManagementRow, ManagementSection } from "./ManagementUi";

export function PasswordSecurityCards({ busy, onBusy }: { busy: boolean; onBusy: (action: () => Promise<void>) => void }) {
  const { language, t } = useTranslation();
  const palette = usePalette();
  const pc = (key: ProductCopyKey) => productCopy(language, key);
  const [changing, setChanging] = useState(false);
  const [recovering, setRecovering] = useState(false);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showChangePw, setShowChangePw] = useState(false);
  const [changeError, setChangeError] = useState<string | null>(null);
  const [changeDone, setChangeDone] = useState(false);
  const [codePassword, setCodePassword] = useState("");
  const [showCodePw, setShowCodePw] = useState(false);
  const [codeError, setCodeError] = useState<string | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [copied, setCopied] = useState(false);

  const mismatch = Boolean(confirmPassword && newPassword !== confirmPassword);
  const canChange = Boolean(currentPassword && validPassword(newPassword) && newPassword === confirmPassword && !busy);

  const submitChange = () => onBusy(async () => {
    setChangeError(null);
    setChangeDone(false);
    try {
      await passwordRecoveryUseCases.changePassword({ currentPassword, newPassword });
      setCurrentPassword(""); setNewPassword(""); setConfirmPassword("");
      setChangeDone(true);
    } catch (error) {
      if (error instanceof ApiError && (error.status === 401 || error.status === 403)) setChangeError(pc("invalidCurrentPassword"));
      else setChangeError(userFacingError(error, t));
    }
  });

  const submitCodes = () => onBusy(async () => {
    setCodeError(null);
    setCopied(false);
    try {
      const result = await passwordRecoveryUseCases.regenerateRecoveryCodes(codePassword);
      setCodes(result.codes);
      setCodePassword("");
    } catch (error) {
      if (error instanceof ApiError && (error.status === 401 || error.status === 403)) setCodeError(pc("invalidCurrentPassword"));
      else setCodeError(userFacingError(error, t));
    }
  });

  return (
    <ManagementSection title={pc("passwordAndRecovery")}>
      <ManagementRow icon="lock-closed-outline" label={pc("changePassword")} onPress={() => { setChanging((v) => !v); setChangeError(null); setChangeDone(false); }} />
      {changing ? (
        <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
          <PwInput value={currentPassword} onChangeText={setCurrentPassword} placeholder={pc("currentPassword")} reveal={showChangePw} onToggle={() => setShowChangePw((v) => !v)} />
          <PwInput value={newPassword} onChangeText={setNewPassword} placeholder={pc("newPassword")} reveal={showChangePw} invalid={Boolean(newPassword && !validPassword(newPassword))} />
          <PwInput value={confirmPassword} onChangeText={setConfirmPassword} placeholder={pc("confirmNewPassword")} reveal={showChangePw} invalid={mismatch} />
          {mismatch ? <Text style={[styles.err, { color: palette.danger }]}>{pc("passwordsMismatch")}</Text> : null}
          {changeError ? <Text style={[styles.err, { color: palette.danger }]}>{changeError}</Text> : null}
          {changeDone ? <Text style={[styles.ok, { color: palette.accent }]}>{pc("passwordUpdated")}</Text> : null}
          <View style={styles.actions}>
            <Pressable onPress={() => setChanging(false)} style={styles.textBtn}><Text style={{ color: palette.secondaryText }}>{pc("cancel")}</Text></Pressable>
            <Pressable disabled={!canChange} onPress={submitChange} style={[styles.primaryBtn, { backgroundColor: palette.accent, opacity: canChange ? 1 : 0.45 }]}>
              <Text style={[styles.primaryText, { color: palette.onAccent }]}>{pc("updatePassword")}</Text>
            </Pressable>
          </View>
        </View>
      ) : null}

      <ManagementRow icon="shield-checkmark-outline" label={pc("recoveryCodes")} onPress={() => { setRecovering((v) => !v); setCodeError(null); }} />
      {recovering ? (
        <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
          {codes ? (
            <>
              <Text style={[styles.hint, { color: palette.secondaryText }]}>{pc("saveRecoveryCodes")}</Text>
              <View style={styles.grid}>
                {codes.map((code) => (
                  <View key={code} style={[styles.codeChip, { backgroundColor: palette.background, borderColor: palette.border }]}>
                    <Text selectable style={[styles.codeText, { color: palette.text }]}>{code}</Text>
                  </View>
                ))}
              </View>
              <Pressable onPress={() => { void Clipboard.setStringAsync(codes.join("\n")); setCopied(true); }} style={[styles.primaryBtn, { backgroundColor: palette.accent }]}>
                <Text style={[styles.primaryText, { color: palette.onAccent }]}>{copied ? pc("copied") : pc("copyAllCodes")}</Text>
              </Pressable>
            </>
          ) : (
            <>
              <Text style={[styles.hint, { color: palette.secondaryText }]}>{pc("recoveryCodesHint")}</Text>
              <PwInput value={codePassword} onChangeText={setCodePassword} placeholder={pc("enterPassword")} reveal={showCodePw} onToggle={() => setShowCodePw((v) => !v)} />
              {codeError ? <Text style={[styles.err, { color: palette.danger }]}>{codeError}</Text> : null}
              <View style={styles.actions}>
                <Pressable onPress={() => setRecovering(false)} style={styles.textBtn}><Text style={{ color: palette.secondaryText }}>{pc("cancel")}</Text></Pressable>
                <Pressable disabled={!codePassword || busy} onPress={submitCodes} style={[styles.primaryBtn, { backgroundColor: palette.accent, opacity: codePassword && !busy ? 1 : 0.45 }]}>
                  <Text style={[styles.primaryText, { color: palette.onAccent }]}>{pc("generateRecoveryCodes")}</Text>
                </Pressable>
              </View>
            </>
          )}
        </View>
      ) : null}
    </ManagementSection>
  );
}

function PwInput({ value, onChangeText, placeholder, reveal, onToggle, invalid }: {
  value: string; onChangeText: (text: string) => void; placeholder: string; reveal: boolean; onToggle?: () => void; invalid?: boolean;
}) {
  const palette = usePalette();
  return (
    <View style={[styles.inputRow, { backgroundColor: palette.background, borderColor: invalid ? palette.danger : palette.border }]}>
      <TextInput autoCapitalize="none" secureTextEntry={!reveal} value={value} onChangeText={onChangeText} placeholder={placeholder} placeholderTextColor={palette.faintText} style={[styles.input, { color: palette.text }]} />
      {onToggle ? <Pressable onPress={onToggle} style={styles.eye}><AppIcon name={reveal ? "eye-off-outline" : "eye-outline"} size={20} color={palette.faintText} /></Pressable> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { margin: 12, borderWidth: 1, borderRadius: 14, padding: 14, gap: 10 },
  hint: { fontSize: 13, lineHeight: 18 },
  inputRow: { minHeight: 46, borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, flexDirection: "row", alignItems: "center" },
  input: { flex: 1, minHeight: 44, fontSize: 15 },
  eye: { width: 34, height: 40, alignItems: "center", justifyContent: "center" },
  err: { fontSize: 13, lineHeight: 18, fontWeight: "600" },
  ok: { fontSize: 13, lineHeight: 18, fontWeight: "600" },
  actions: { flexDirection: "row", justifyContent: "flex-end", alignItems: "center", gap: 10 },
  textBtn: { height: 40, justifyContent: "center", paddingHorizontal: 10 },
  primaryBtn: { minHeight: 40, borderRadius: 10, justifyContent: "center", alignItems: "center", paddingHorizontal: 14 },
  primaryText: { fontWeight: "700", fontSize: 14 },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  codeChip: { width: "47%", borderWidth: 1, borderRadius: 10, paddingVertical: 8, paddingHorizontal: 10, alignItems: "center" },
  codeText: { fontFamily: "monospace", fontSize: 13, fontWeight: "700" },
});
