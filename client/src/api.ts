export type Status = { ok: boolean; aiAvailable: boolean };

// Любой сбой запроса превращается в Error с текстом, который можно показать пользователю.
async function request<T>(url: string): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url);
  } catch {
    throw new Error("Нет связи с сервером. Проверьте, что он запущен.");
  }
  if (!response.ok) {
    throw new Error(await readErrorMessage(response));
  }
  return response.json();
}

async function readErrorMessage(response: Response): Promise<string> {
  try {
    const body = await response.json();
    if (typeof body.error === "string") return body.error;
  } catch {
    // Тело не JSON: так отвечает прокси Vite, когда сервер остановлен.
  }
  return "Сервер не отвечает. Проверьте, что он запущен.";
}

export function getStatus() {
  return request<Status>("/api/status");
}
