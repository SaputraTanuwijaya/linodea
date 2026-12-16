export { useAiAssist } from "./model/useAiAssist";
export { shouldAttemptAiFallback } from "./model/policy";
export { AI_PROVIDERS } from "./model/providers";
export { aiAssistSettingsSection } from "./settingsSection";
export { aiErrorText } from "./model/errors";
export type {
  AiAssistConfig,
  AiAssistController,
  AiAssistState,
  AiProviderId,
  AiCommandError,
  AiModel,
  AiNormalizationResult,
  AiStatus,
} from "./model/types";
