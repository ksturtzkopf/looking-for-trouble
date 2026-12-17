export interface UtmParams {
  source: string | null;
  medium: string | null;
  campaign: string | null;
  content: string | null;
  term: string | null;
}

function value(searchParams: URLSearchParams, key: string): string | null {
  const candidate = searchParams.get(key)?.trim() ?? "";
  return candidate === "" ? null : candidate;
}

export function readUtmParams(search: string): UtmParams {
  const searchParams = new URLSearchParams(search);
  return {
    source: value(searchParams, "utm_source"),
    medium: value(searchParams, "utm_medium"),
    campaign: value(searchParams, "utm_campaign"),
    content: value(searchParams, "utm_content"),
    term: value(searchParams, "utm_term"),
  };
}
