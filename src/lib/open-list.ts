/** These only order or narrow a list a person already opened. */
const ASIDE = new Set(["page", "sort", "dir", "sortBy", "sortDir", "search"]);

const choices = (search: string) =>
  [...new URLSearchParams(search)]
    .filter(([k, v]) => v && !ASIDE.has(k))
    .map(([k, v]) => `${k}=${v}`)
    .sort()
    .join("&");

/** Is the list behind this counter the one on screen? A counter without a choice of its own never says so. */
export function isOpenList(href: string, pathname: string, search: string): boolean {
  const [path, query = ""] = href.split("?");
  const own = choices(query);
  return own !== "" && path === pathname && own === choices(search);
}
