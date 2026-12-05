/** Retry an idempotent interview mutation once if the response fails in transit. */
export async function postVoiceMutation(
  url: string,
  body: object,
  options: { signal?: AbortSignal; keepalive?: boolean; canRetry?: () => boolean } = {},
): Promise<Response> {
  const { signal, keepalive, canRetry = () => true } = options;
  const request: RequestInit = {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
    keepalive,
  };
  let response: Response;
  try {
    response = await fetch(url, request);
  } catch (error) {
    if (signal?.aborted || !canRetry()) throw error;
    return fetch(url, request);
  }

  if (response.status >= 500 && !signal?.aborted && canRetry()) {
    void response.body?.cancel().catch(() => {});
    return fetch(url, request);
  }
  return response;
}
