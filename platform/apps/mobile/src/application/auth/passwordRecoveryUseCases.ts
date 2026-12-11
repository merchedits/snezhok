import { api } from "../../infrastructure/http/apiClient";

export const passwordRecoveryUseCases = {
  requestReset: (identifier: string) => api.requestPasswordReset(identifier),
  confirmReset: (input: { identifier: string; code: string; newPassword: string }) => api.confirmPasswordReset(input),
  changePassword: (input: { currentPassword: string; newPassword: string }) => api.changePassword(input),
  regenerateRecoveryCodes: (password: string) => api.regenerateRecoveryCodes(password),
};
