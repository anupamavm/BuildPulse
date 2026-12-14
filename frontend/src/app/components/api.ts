export const API = (process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000").replace(
	/\/$/,
	"",
);

export const SESSION_EXPIRED_EVENT = "bp-session-expired";

/**
 * fetch() for the BuildPulse API: sends the session cookie and reports an
 * expired session so the app can return to the sign-in page.
 */
export async function apiFetch(input: string, init: RequestInit = {}): Promise<Response> {
	const url = input.startsWith("http") ? input : `${API}${input}`;
	const response = await fetch(url, { ...init, credentials: "include" });

	if (response.status === 401 && typeof window !== "undefined" && !url.includes("/auth/")) {
		window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT));
	}

	return response;
}

/** Parse a JSON response and turn API errors into readable messages. */
export async function readJson<T = any>(response: Response): Promise<T> {
	const text = await response.text();
	let data: any = {};

	try {
		data = text ? JSON.parse(text) : {};
	} catch {
		data = { detail: text || "The server returned an invalid response." };
	}

	if (!response.ok) {
		const detail =
			typeof data.detail === "string"
				? data.detail
				: Array.isArray(data.detail)
					? data.detail
							.map((item: any) => {
								const field = Array.isArray(item.loc) ? item.loc[item.loc.length - 1] : "";
								return field && field !== "body" ? `${field}: ${item.msg}` : item.msg;
							})
							.join(", ")
					: "Something went wrong. Please try again.";
		throw new Error(detail);
	}

	return data as T;
}

export async function apiJson<T = any>(path: string, init: RequestInit = {}): Promise<T> {
	const headers = new Headers(init.headers);
	if (init.body && typeof init.body === "string" && !headers.has("Content-Type")) {
		headers.set("Content-Type", "application/json");
	}
	return readJson<T>(await apiFetch(path, { ...init, headers }));
}
