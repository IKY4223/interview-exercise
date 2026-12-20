const STORAGE_KEY = "quiz_factory_session_id";

export function getBrowserSessionId(): string {
  try {
    const existing = window.localStorage.getItem(STORAGE_KEY);
    if (existing && /^[a-zA-Z0-9_-]{8,128}$/.test(existing)) {
      return existing;
    }
  } catch {
    // Если localStorage недоступен, используем временный id на текущую вкладку.
  }

  const generated =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? `s-${crypto.randomUUID()}`
      : `s-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

  try {
    window.localStorage.setItem(STORAGE_KEY, generated);
  } catch {
    // Игнорируем ошибку записи (например, приватный режим).
  }
  return generated;
}