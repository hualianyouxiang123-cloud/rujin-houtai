export type RecordPlanDefaults = {
  sessionKey: string;
  variantKey: string;
};

export const emptyRecordPlanDefaults: RecordPlanDefaults = {
  sessionKey: "",
  variantKey: "",
};

export function parseRecordPlanDefaults(value: string | null | undefined): RecordPlanDefaults {
  if (!value) return emptyRecordPlanDefaults;
  try {
    const parsed = JSON.parse(value) as { sessionKey?: unknown; variantKey?: unknown };
    return {
      sessionKey: typeof parsed.sessionKey === "string" ? parsed.sessionKey : "",
      variantKey: typeof parsed.variantKey === "string" ? parsed.variantKey : "",
    };
  } catch {
    return emptyRecordPlanDefaults;
  }
}

export function resolveRecordSessionKey(
  options: Array<{ sessionKey: string }>,
  currentSessionKey: string,
  defaultSessionKey: string,
) {
  if (currentSessionKey && options.some((option) => option.sessionKey === currentSessionKey)) return currentSessionKey;
  if (defaultSessionKey && options.some((option) => option.sessionKey === defaultSessionKey)) return defaultSessionKey;
  return options.length === 1 ? options[0].sessionKey : "";
}

export function resolveRecordVariantKey(
  plans: Array<{ variantKey?: string | null }>,
  currentVariantKey: string,
  defaultVariantKey: string,
  disabled = false,
) {
  if (disabled) return "";
  const variantKeys = plans.map((plan) => plan.variantKey || "A");
  if (currentVariantKey && variantKeys.includes(currentVariantKey)) return currentVariantKey;
  if (defaultVariantKey && variantKeys.includes(defaultVariantKey)) return defaultVariantKey;
  return variantKeys.length === 1 ? variantKeys[0] : "";
}
