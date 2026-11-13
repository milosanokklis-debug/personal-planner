const REASONS: Record<string, string> = {
  "past-times": "That time has already passed.",
  "invalid-times": "Those times are not valid.",
  "invalid-title": "Enter a title of up to 120 characters.",
  "not-deletable": "This block cannot be deleted.",
  "not-found": "That block no longer exists.",
};

export const JSON_HEADERS = { "Content-Type": "application/json" };

/** A user-facing message for a failed API response. */
export async function failure(res: Response, fallback: string): Promise<string> {
  const data = await res.json().catch(() => ({}));
  const code = data?.error;
  if (typeof code === "string") return REASONS[code] ?? (res.status === 400 ? code : fallback);
  return fallback;
}
