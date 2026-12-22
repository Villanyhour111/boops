const REPO = "szokeptr/boops";

export const RELEASES_URL = `https://github.com/${REPO}/releases`;
const LIST_API_URL = `https://api.github.com/repos/${REPO}/releases?per_page=30`;

export type ReleaseChannel = "stable" | "nightly";

interface Release {
  tag_name: string;
  html_url: string;
  published_at: string;
  prerelease: boolean;
  assets: { name: string; browser_download_url: string }[];
}

/** The newest build per channel. A channel with no release yet is missing. */
export async function fetchReleases(): Promise<Partial<Record<ReleaseChannel, Release>>> {
  const res = await fetch(LIST_API_URL);
  if (!res.ok) throw new Error(`GitHub releases: ${res.status}`);
  const list = (await res.json()) as Release[];
  return {
    stable: list.find((release) => !release.prerelease),
    nightly: list.find((release) => release.tag_name.includes("-nightly.")),
  };
}
