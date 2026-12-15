export const DEFAULT_THREAD_TITLE = "New conversation";

// Threads created before the rename still carry the old default.
export const isDefaultThreadTitle = (title: string): boolean =>
  title === DEFAULT_THREAD_TITLE || title === "New thread";
