import { AppIcon, type AppIconName } from "../components/AppIcon";
import { type ComponentProps, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { SafeAreaView } from "react-native-safe-area-context";

import { passwordRecoveryUseCases } from "../application/auth/passwordRecoveryUseCases";
import { BrandMark } from "../components/BrandMark";
import { usePalette } from "../hooks/usePalette";
import { type TranslationKey, useTranslation } from "../i18n";
import { ApiError } from "../lib/apiError";
import { validEmail, validPassword, validUsername } from "../lib/authValidation";
import { userFacingError } from "../lib/userFacingError";
import { useAppStore } from "../store/useAppStore";

export function LoginScreen() {
  const palette = usePalette();
  const { t } = useTranslation();
  const signIn = useAppStore((state) => state.signIn);
  const signUp = useAppStore((state) => state.signUp);
  const clearError = useAppStore((state) => state.clearError);
  const error = useAppStore((state) => state.error);
  const [email, setEmail] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [resetCode, setResetCode] = useState("");
  const [mode, setMode] = useState<"login" | "register" | "reset-request" | "reset-confirm">("login");
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const registering = mode === "register";
  const resetting = mode === "reset-request" || mode === "reset-confirm";
  const usernameIsValid = validUsername(username);
  const emailIsValid = validEmail(email);
  const passwordIsValid = validPassword(password);
  const valid = mode === "reset-request"
    ? username.trim().length >= 3
    : mode === "reset-confirm"
      ? resetCode.trim().length >= 6 && passwordIsValid && password === confirmPassword
      : usernameIsValid && passwordIsValid && (!registering || (emailIsValid && password === confirmPassword));

  const edit = (setter: (value: string) => void) => (value: string) => {
    setter(value);
    setLocalError(null);
    setNotice(null);
    clearError();
  };

  const switchMode = (next: "login" | "register" | "reset-request" | "reset-confirm") => {
    setMode(next);
    setConfirmPassword("");
    setResetCode("");
    setShowPassword(false);
    setLocalError(null);
    setNotice(null);
    clearError();
  };

  const submit = async () => {
    if (!valid || busy) return;
    setBusy(true);
    setLocalError(null);
    setNotice(null);
    try {
      if (mode === "reset-request") {
        await passwordRecoveryUseCases.requestReset(username);
        setMode("reset-confirm");
      } else if (mode === "reset-confirm") {
        await passwordRecoveryUseCases.confirmReset({ identifier: username, code: resetCode, newPassword: password });
        setPassword("");
        switchMode("login");
        setNotice(t("passwordResetDone"));
      } else if (registering) {
        await signUp({ email: email.trim(), username: username.trim(), password });
      } else {
        await signIn(username, password);
      }
    } catch (failure) {
      if (mode === "reset-confirm" && failure instanceof ApiError && failure.status === 400) {
        setLocalError(t("invalidResetCode"));
      } else {
        setLocalError(authErrorMessage(failure, t));
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: palette.navigation }]}>
      <View pointerEvents="none" style={[styles.glow, { backgroundColor: palette.pop }]} />
        <KeyboardAwareScrollView bottomOffset={20} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
          <BrandMark size={92} />
          <Text style={[styles.title, { color: "#FFFFFF" }]}>Snezhok</Text>
          <Text style={[styles.caption, { color: "rgba(255,255,255,0.78)" }]}>{mode === "reset-request" ? t("resetPasswordHint") : mode === "reset-confirm" ? t("resetCodeHint") : registering ? t("registrationHint") : t("privateMessenger")}</Text>
          <View style={styles.form}>
            {notice ? <Text style={[styles.notice, { color: "#7CE5A1" }]}>{notice}</Text> : null}
            {registering ? <><AuthField icon="mail-outline" autoCapitalize="none" autoComplete="email" keyboardType="email-address" placeholder={t("email")} value={email} onChangeText={edit(setEmail)} invalid={Boolean(email && !emailIsValid)} />{email && !emailIsValid ? <Text style={[styles.fieldHint, { color: palette.danger }]}>{t("invalidEmail")}</Text> : null}</> : null}
            {mode !== "reset-confirm" ? <AuthField icon="person-outline" autoCapitalize="none" autoCorrect={false} autoComplete="username" placeholder={mode === "reset-request" ? t("usernameOrEmail") : t("username")} value={username} onChangeText={edit(setUsername)} invalid={!resetting && Boolean(username && !usernameIsValid)} /> : null}
            {!resetting && (registering || (username && !usernameIsValid)) ? <Text style={[styles.fieldHint, { color: username && !usernameIsValid ? palette.danger : palette.secondaryText }]}>{t("usernameRules")}</Text> : null}
            {mode === "reset-confirm" ? <AuthField icon="shield-checkmark-outline" autoCapitalize="characters" autoCorrect={false} placeholder={t("resetCode")} value={resetCode} onChangeText={edit(setResetCode)} /> : null}
            {mode !== "reset-request" ? (
              <View style={[styles.field, { backgroundColor: palette.surface, borderColor: password && !passwordIsValid ? palette.danger : palette.border }]}>
                <AppIcon name="lock-closed-outline" size={21} color={palette.faintText} />
                <TextInput autoCapitalize="none" autoComplete={registering || resetting ? "new-password" : "current-password"} placeholder={mode === "reset-confirm" ? t("newPassword") : t("password")} placeholderTextColor={palette.faintText} secureTextEntry={!showPassword} value={password} onChangeText={edit(setPassword)} onSubmitEditing={() => void submit()} style={[styles.input, { color: palette.text }]} />
                <Pressable accessibilityLabel={showPassword ? t("hidePassword") : t("showPassword")} onPress={() => setShowPassword((value) => !value)} style={styles.eye}><AppIcon name={showPassword ? "eye-off-outline" : "eye-outline"} size={22} color={palette.faintText} /></Pressable>
              </View>
            ) : null}
            {mode !== "reset-request" && password && !passwordIsValid ? <Text style={[styles.fieldHint, { color: palette.danger }]}>{t("passwordRules")}</Text> : null}
            {registering || mode === "reset-confirm" ? <AuthField icon="shield-checkmark-outline" autoCapitalize="none" placeholder={mode === "reset-confirm" ? t("confirmNewPassword") : t("confirmPassword")} secureTextEntry={!showPassword} value={confirmPassword} onChangeText={edit(setConfirmPassword)} onSubmitEditing={() => void submit()} invalid={Boolean(confirmPassword && confirmPassword !== password)} /> : null}
            {(registering || mode === "reset-confirm") && confirmPassword && confirmPassword !== password ? <Text style={[styles.error, { color: palette.danger }]}>{t("passwordsMismatch")}</Text> : null}
            {mode === "login" ? <Pressable disabled={busy} onPress={() => switchMode("reset-request")} style={styles.forgotLink}><Text style={[styles.forgotText, { color: "rgba(255,255,255,0.88)" }]}>{t("forgotPassword")}</Text></Pressable> : null}
            {localError || error ? <Text style={[styles.error, { color: palette.danger }]}>{localError ?? t("networkUnavailable")}</Text> : null}
            <Pressable accessibilityRole="button" onPress={() => void submit()} disabled={busy || !valid} style={({ pressed }) => [styles.submit, { backgroundColor: palette.pop, opacity: pressed || busy || !valid ? 0.58 : 1 }]}>
              {busy ? <ActivityIndicator color={palette.onPop} /> : <Text style={[styles.submitText, { color: palette.onPop }]}>{mode === "reset-request" ? t("continue") : mode === "reset-confirm" ? t("resetPassword") : registering ? t("createAccount") : t("signIn")}</Text>}
            </Pressable>
            <Pressable disabled={busy} onPress={() => switchMode(mode === "login" ? "register" : "login")} style={styles.switchMode}><Text style={[styles.switchModeText, { color: "#FFFFFF" }]}>{mode === "login" ? t("needAccount") : t("alreadyRegistered")}</Text></Pressable>
          </View>
        </KeyboardAwareScrollView>
    </SafeAreaView>
  );
}

type FieldProps = ComponentProps<typeof TextInput> & { icon: AppIconName; invalid?: boolean };

function AuthField({ icon, invalid, style: _style, ...props }: FieldProps) {
  const palette = usePalette();
  return <View style={[styles.field, { backgroundColor: palette.surface, borderColor: invalid ? palette.danger : palette.border }]}><AppIcon name={icon} size={21} color={palette.faintText} /><TextInput {...props} placeholderTextColor={palette.faintText} style={[styles.input, { color: palette.text }]} /></View>;
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  glow: { position: "absolute", width: 360, height: 360, borderRadius: 180, top: -260, right: -100, opacity: 0.9 },
  content: { flexGrow: 1, justifyContent: "center", paddingHorizontal: 26, paddingVertical: 34 },
  title: { textAlign: "center", fontSize: 31, fontWeight: "800", marginTop: 17, letterSpacing: -0.5 },
  caption: { textAlign: "center", fontSize: 14, lineHeight: 20, marginTop: 5 },
  form: { gap: 11, marginTop: 30 },
  field: { minHeight: 54, borderWidth: 1, borderRadius: 12, paddingHorizontal: 15, flexDirection: "row", alignItems: "center", gap: 11 },
  input: { flex: 1, minHeight: 52, paddingVertical: 0, fontSize: 16 },
  eye: { width: 38, height: 44, alignItems: "center", justifyContent: "center" },
  forgotLink: { alignSelf: "flex-end", paddingVertical: 4 },
  forgotText: { fontSize: 13, fontWeight: "600" },
  notice: { textAlign: "center", fontSize: 13, fontWeight: "600", lineHeight: 18 },
  error: { textAlign: "center", fontSize: 13, lineHeight: 18 },
  fieldHint: { fontSize: 11, lineHeight: 15, marginHorizontal: 6, marginTop: -6 },
  submit: { height: 54, borderRadius: 15, alignItems: "center", justifyContent: "center", marginTop: 3 },
  submitText: { fontSize: 16, fontWeight: "800" },
  switchMode: { minHeight: 44, alignItems: "center", justifyContent: "center" },
  switchModeText: { fontSize: 14, fontWeight: "700" },
});

function authErrorMessage(error: unknown, t: (key: TranslationKey) => string): string {
  if (error instanceof ApiError && error.code === "VALIDATION_ERROR") {
    if (error.details?.email) return t("invalidEmail");
    if (error.details?.username) return t("usernameRules");
    if (error.details?.password) return t("passwordRules");
  }
  return userFacingError(error, t, "requestFailed");
}
