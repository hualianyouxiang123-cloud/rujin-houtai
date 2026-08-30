"use client";

export class ApiError extends Error {
  constructor(message: string, public status: number, public payload: unknown) {
    super(message);
  }
}

export async function portalFetch<T>(
  portal: string,
  endpoint: string,
  options?: RequestInit,
): Promise<T> {
  const requestOptions = options ?? {};
  const method = (requestOptions.method ?? "GET") as "GET" | "POST" | "PATCH" | "DELETE";

  if (!navigator.onLine && method !== "GET") {
    throw new Error("当前无网络，操作未保存，请联网后重试");
  }

  try {
    const response = await fetch(endpoint, {
      ...requestOptions,
      cache: "no-store",
      headers: { "Content-Type": "application/json", "x-portal": portal, ...requestOptions.headers },
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new ApiError(data.error ?? "请求失败", response.status, data);
    return data as T;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    if (method !== "GET") throw new Error("当前网络不可用，操作未保存，请联网后重试");
    throw error;
  }
}
