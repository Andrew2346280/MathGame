export const SEARCH_ENGINES = {
  duckduckgo: { name: "DuckDuckGo", url: "https://duckduckgo.com/?q=" },
  google: { name: "Google", url: "https://www.google.com/search?q=" },
  bing: { name: "Bing", url: "https://www.bing.com/search?q=" },
};

export function normalizeInput(input, engine = "duckduckgo") {
  const value = String(input ?? "").trim();
  if (!value)
    throw new Error("Enter a website address or something to search for.");
  if (value.length > 4096)
    throw new Error("That address is too long. Try a shorter one.");
  const hasScheme =
    /^[a-z][a-z\d+.-]*:/i.test(value) && !/^[\w.-]+:\d+(\/|$)/.test(value);
  if (hasScheme && !/^https?:\/\//i.test(value)) {
    throw new Error(
      "Only http:// and https:// website addresses are supported.",
    );
  }
  const looksLikeURL =
    /^https?:\/\//i.test(value) ||
    (!/\s/.test(value) &&
      (value.includes(".") ||
        value.startsWith("//") ||
        /^localhost(?::\d+)?(?:\/|$)/i.test(value)));
  if (!looksLikeURL) {
    const selected = SEARCH_ENGINES[engine] ?? SEARCH_ENGINES.duckduckgo;
    return selected.url + encodeURIComponent(value);
  }
  try {
    const url = new URL(
      value.startsWith("//")
        ? `https:${value}`
        : hasScheme
          ? value
          : `https://${value}`,
    );
    if (!["http:", "https:"].includes(url.protocol) || !url.hostname)
      throw new Error();
    if (url.username || url.password) throw new Error("credentials");
    return url.href;
  } catch (error) {
    if (error.message === "credentials")
      throw new Error(
        "For your safety, remove the username or password from the URL.",
      );
    throw new Error(
      "That website address does not look valid. Check it and try again.",
    );
  }
}

export function isWebURL(value) {
  try {
    const url = new URL(value);
    return (
      ["http:", "https:"].includes(url.protocol) &&
      Boolean(url.hostname) &&
      !url.username &&
      !url.password
    );
  } catch {
    return false;
  }
}

export function hostname(value) {
  try {
    return new URL(value).hostname.replace(/^www\./, "");
  } catch {
    return value;
  }
}

export function relativeTime(timestamp) {
  const seconds = Math.max(0, (Date.now() - timestamp) / 1000);
  if (seconds < 60) return "Just now";
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
  return new Date(timestamp).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
}
