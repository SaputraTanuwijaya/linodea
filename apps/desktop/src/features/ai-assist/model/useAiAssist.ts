import { useCallback, useEffect, useMemo, useState } from "react";

import {
  asAiCommandError,
  deleteAiApiKey,
  listAiModels,
  normalizeReminderWithAi,
  readAiStatus,
  saveAndTestAiApiKey,
} from "../api/commands";
import {
  chooseAiModel,
  readAiAssistConfig,
  writeAiAssistConfig,
} from "./config";
import { isAvailableAiProvider } from "./providers";
import type {
  AiAssistConfig,
  AiAssistController,
  AiAssistState,
  AiNormalizationRequest,
} from "./types";

export function useAiAssist(): AiAssistController {
  const [state, setState] = useState<AiAssistState>(() => ({
    config: readAiAssistConfig(),
    status: { available: false, configured: false },
    models: [],
    isConfiguring: false,
    error: null,
  }));

  // Read at startup and again whenever the AI panel opens, so a single failed
  // read cannot make a saved key look lost for the rest of the session.
  const refreshStatus = useCallback(async () => {
    try {
      const status = await readAiStatus();
      setState((current) => ({
        ...current,
        status,
        error: null,
        config: status.configured
          ? current.config
          : persistConfig({ ...current.config, enabled: false }),
      }));
    } catch (error) {
      setState((current) => ({ ...current, error: asAiCommandError(error) }));
    }
  }, []);

  useEffect(() => {
    void refreshStatus();
  }, [refreshStatus]);

  const updateConfig = useCallback((patch: Partial<AiAssistConfig>) => {
    setState((current) => {
      const provider = isAvailableAiProvider(patch.provider)
        ? patch.provider
        : current.config.provider;
      const config = persistConfig({ ...current.config, ...patch, provider });
      return { ...current, config, error: null };
    });
  }, []);

  const saveApiKey = useCallback(async (apiKey: string) => {
    setState((current) => ({ ...current, isConfiguring: true, error: null }));
    try {
      const result = await saveAndTestAiApiKey(apiKey);
      setState((current) => {
        const config = persistConfig({
          ...current.config,
          enabled: true,
          model: chooseAiModel(result.models, current.config.model),
        });
        return {
          ...current,
          config,
          status: result.status,
          models: result.models,
          isConfiguring: false,
          error: null,
        };
      });
      return true;
    } catch (error) {
      setState((current) => ({
        ...current,
        isConfiguring: false,
        error: asAiCommandError(error),
      }));
      return false;
    }
  }, []);

  const removeApiKey = useCallback(async () => {
    setState((current) => ({ ...current, isConfiguring: true, error: null }));
    try {
      const status = await deleteAiApiKey();
      setState((current) => ({
        ...current,
        status,
        models: [],
        config: persistConfig({ ...current.config, enabled: false, model: null }),
        isConfiguring: false,
      }));
    } catch (error) {
      setState((current) => ({
        ...current,
        isConfiguring: false,
        error: asAiCommandError(error),
      }));
    }
  }, []);

  const refreshModels = useCallback(async () => {
    setState((current) => ({ ...current, isConfiguring: true, error: null }));
    try {
      const models = await listAiModels();
      setState((current) => ({
        ...current,
        models,
        config: persistConfig({
          ...current.config,
          model: chooseAiModel(models, current.config.model),
        }),
        isConfiguring: false,
      }));
    } catch (error) {
      setState((current) => ({
        ...current,
        isConfiguring: false,
        error: asAiCommandError(error),
      }));
    }
  }, []);

  const normalize = useCallback(
    async (request: Omit<AiNormalizationRequest, "model">) => {
      if (state.config.provider !== "gemini") {
        throw { code: "unavailable", message: "This AI provider is not available yet." };
      }
      const model = state.config.model;
      if (!model) {
        throw { code: "unsupported_model", message: "Select a Gemini model." };
      }
      try {
        return await normalizeReminderWithAi({ ...request, model });
      } catch (error) {
        const normalizedError = asAiCommandError(error);
        setState((current) => ({ ...current, error: normalizedError }));
        throw normalizedError;
      }
    },
    [state.config.model, state.config.provider],
  );

  const clearError = useCallback(() => {
    setState((current) => ({ ...current, error: null }));
  }, []);

  return useMemo(
    () => ({
      state,
      updateConfig,
      saveApiKey,
      removeApiKey,
      refreshModels,
      refreshStatus,
      normalize,
      clearError,
    }),
    [
      state,
      updateConfig,
      saveApiKey,
      removeApiKey,
      refreshModels,
      refreshStatus,
      normalize,
      clearError,
    ],
  );
}

function persistConfig(config: AiAssistConfig): AiAssistConfig {
  writeAiAssistConfig(config);
  return config;
}
