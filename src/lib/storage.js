import { isWebURL, SEARCH_ENGINES } from "./url.js";

export const STORAGE_KEY = "element:workspace:v1";
export const DEFAULT_BOOKMARKS = [
  {
    url: "https://en.wikipedia.org/",
    title: "Wikipedia",
    color: "sand",
    letter: "W",
  },
  {
    url: "https://www.youtube.com/",
    title: "YouTube",
    color: "rose",
    letter: "Y",
  },
  { url: "https://github.com/", title: "GitHub", color: "lilac", letter: "G" },
  {
    url: "https://www.reddit.com/",
    title: "Reddit",
    color: "peach",
    letter: "R",
  },
];

export function emptyWorkspace() {
  return {
    bookmarks: DEFAULT_BOOKMARKS.map((item) => ({ ...item })),
    history: [],
    searchEngine: "duckduckgo",
  };
}

function firstPerURL() {
  const seen = new Set();
  return (item) => {
    if (seen.has(item.url)) return false;
    seen.add(item.url);
    return true;
  };
}

export function parseWorkspace(raw) {
  try {
    const data = JSON.parse(raw);
    if (!data || typeof data !== "object" || Array.isArray(data))
      return emptyWorkspace();
    return {
      bookmarks: Array.isArray(data.bookmarks)
        ? data.bookmarks
            .filter(
              (item) =>
                item && isWebURL(item.url) && typeof item.title === "string",
            )
            .filter(firstPerURL())
            .slice(0, 50)
            .map((item) => ({
              url: item.url,
              title: item.title.slice(0, 120),
              color: ["sand", "rose", "lilac", "peach", "lime"].includes(
                item.color,
              )
                ? item.color
                : "lilac",
              letter: item.title.slice(0, 1).toUpperCase() || "B",
            }))
        : emptyWorkspace().bookmarks,
      history: Array.isArray(data.history)
        ? data.history
            .filter(
              (item) =>
                item &&
                isWebURL(item.url) &&
                typeof item.title === "string" &&
                Number.isFinite(item.timestamp),
            )
            .filter(firstPerURL())
            .slice(0, 100)
            .map((item) => ({
              url: item.url,
              title: item.title.slice(0, 180),
              timestamp: item.timestamp,
            }))
        : [],
      searchEngine: Object.hasOwn(SEARCH_ENGINES, data.searchEngine)
        ? data.searchEngine
        : "duckduckgo",
    };
  } catch {
    return emptyWorkspace();
  }
}

export function readWorkspace(storage) {
  try {
    return parseWorkspace(storage.getItem(STORAGE_KEY));
  } catch {
    return emptyWorkspace();
  }
}

export function saveWorkspace(storage, data) {
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(data));
    return true;
  } catch {
    return false;
  }
}
