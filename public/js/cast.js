// Pure, DOM-free cast & crew helpers for search, person filmography filtering,
// role counts, sorting, and display formatting.

export const SEARCH_TYPES = Object.freeze(["movie", "tv", "person"]);

export const PERSON_SORT_OPTIONS = Object.freeze([
  { value: "popularity", label: "Popularity" },
  { value: "newest", label: "Newest" },
  { value: "oldest", label: "Oldest" },
  { value: "rating", label: "Rating" },
]);

export function parseSearchType(raw) {
  if (raw === "tv" || raw === "person" || raw === "movie") return raw;
  return "movie";
}

export function searchPlaceholderFor(type) {
  const normalized = parseSearchType(type);
  if (normalized === "person") return "Search cast & crew";
  if (normalized === "tv") return "Search TV shows";
  return "Search movies";
}

export function defaultPersonRoleFilter(person) {
  const cast = Array.isArray(person?.credits) ? person.credits : [];
  const crew = Array.isArray(person?.crewCredits) ? person.crewCredits : [];
  if (cast.length === 0 && crew.length > 0) return "crew";
  const dept =
    typeof person?.knownForDepartment === "string"
      ? person.knownForDepartment.trim().toLowerCase()
      : "";
  if (dept && dept !== "acting" && crew.length > 0) return "crew";
  return "cast";
}

export function selectRoleCredits(person, roleKey = "cast") {
  const cast = Array.isArray(person?.credits) ? person.credits : [];
  const crew = Array.isArray(person?.crewCredits) ? person.crewCredits : [];

  if (roleKey === "crew") {
    return crew.map((item) => ({ ...item, roleKind: "crew" }));
  }
  if (roleKey === "cast") {
    return cast.map((item) => ({ ...item, roleKind: "cast" }));
  }

  // Merge by `${mediaType}:${id}` so titles where a person both acts and works
  // behind the camera appear once with combined role metadata.
  const merged = new Map();
  for (const item of cast) {
    if (!item || typeof item !== "object") continue;
    const key = `${item.mediaType}:${item.id}`;
    merged.set(key, {
      ...item,
      roleKind: "cast",
      jobs: [],
      departments: [],
    });
  }
  for (const item of crew) {
    if (!item || typeof item !== "object") continue;
    const key = `${item.mediaType}:${item.id}`;
    const existing = merged.get(key);
    const jobs = Array.isArray(item.jobs) ? [...item.jobs] : [];
    const departments = Array.isArray(item.departments) ? [...item.departments] : [];
    if (existing) {
      const mergedJobs = [...existing.jobs];
      for (const job of jobs) {
        if (job && !mergedJobs.includes(job)) mergedJobs.push(job);
      }
      mergedJobs.sort((a, b) => a.localeCompare(b));
      const mergedDepts = [...existing.departments];
      for (const dept of departments) {
        if (dept && !mergedDepts.includes(dept)) mergedDepts.push(dept);
      }
      mergedDepts.sort((a, b) => a.localeCompare(b));
      existing.jobs = mergedJobs;
      existing.departments = mergedDepts;
      if (
        item.episodeCount !== null &&
        item.episodeCount !== undefined &&
        (existing.episodeCount === null ||
          existing.episodeCount === undefined ||
          item.episodeCount > existing.episodeCount)
      ) {
        existing.episodeCount = item.episodeCount;
      }
    } else {
      merged.set(key, {
        ...item,
        roleKind: "crew",
        character: "",
        jobs,
        departments,
      });
    }
  }
  return [...merged.values()];
}

export function countPersonCredits(credits) {
  const list = Array.isArray(credits) ? credits : [];
  let movie = 0;
  let tv = 0;
  for (const item of list) {
    if (item?.mediaType === "tv") tv += 1;
    else if (item?.mediaType === "movie") movie += 1;
  }
  return { all: movie + tv, movie, tv };
}

function numericYear(entry) {
  const y = Number(entry?.year);
  return Number.isInteger(y) && y > 0 ? y : null;
}

function numericValue(value) {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

function compareByPopularityThenTitle(a, b) {
  const popDiff = numericValue(b?.popularity) - numericValue(a?.popularity);
  if (popDiff !== 0) return popDiff;
  const titleA = typeof a?.title === "string" ? a.title : "";
  const titleB = typeof b?.title === "string" ? b.title : "";
  return titleA.localeCompare(titleB);
}

export function filterAndSortPersonCredits(
  credits,
  { mediaFilter = "all", sortBy = "popularity" } = {},
) {
  const list = Array.isArray(credits) ? credits : [];
  const filtered =
    mediaFilter === "movie" || mediaFilter === "tv"
      ? list.filter((item) => item?.mediaType === mediaFilter)
      : [...list];

  filtered.sort((a, b) => {
    if (sortBy === "newest" || sortBy === "oldest") {
      const ya = numericYear(a);
      const yb = numericYear(b);
      if (ya !== null && yb !== null && ya !== yb) {
        return sortBy === "newest" ? yb - ya : ya - yb;
      }
      if (ya !== null && yb === null) return -1;
      if (ya === null && yb !== null) return 1;
      return compareByPopularityThenTitle(a, b);
    }
    if (sortBy === "rating") {
      const ra = numericValue(a?.rating);
      const rb = numericValue(b?.rating);
      if (rb !== ra) return rb - ra;
      return compareByPopularityThenTitle(a, b);
    }
    const popDiff = numericValue(b?.popularity) - numericValue(a?.popularity);
    if (popDiff !== 0) return popDiff;
    const ya = numericYear(a);
    const yb = numericYear(b);
    if (ya !== null && yb !== null && yb !== ya) return yb - ya;
    if (ya !== null && yb === null) return -1;
    if (ya === null && yb !== null) return 1;
    return compareByPopularityThenTitle(a, b);
  });

  return filtered;
}

export function formatPersonKnownFor(knownFor, maxTitles = 3) {
  if (!Array.isArray(knownFor) || knownFor.length === 0) return "";
  const cap = Number.isInteger(maxTitles) && maxTitles > 0 ? maxTitles : 3;
  const titles = [];
  for (const item of knownFor) {
    if (!item || typeof item !== "object") continue;
    const title = typeof item.title === "string" ? item.title.trim() : "";
    if (!title || titles.includes(title)) continue;
    titles.push(title);
    if (titles.length >= cap) break;
  }
  return titles.join(", ");
}

export function formatCreditRole(credit) {
  if (!credit || typeof credit !== "object") return "";
  const parts = [];
  const character =
    typeof credit.character === "string" ? credit.character.trim() : "";
  if (character) parts.push(character);

  const jobs = Array.isArray(credit.jobs)
    ? credit.jobs
        .map((j) => (typeof j === "string" ? j.trim() : ""))
        .filter(Boolean)
    : [];
  if (jobs.length > 0) parts.push(jobs.join(", "));

  const ep = Number(credit.episodeCount);
  if (credit.mediaType === "tv" && Number.isInteger(ep) && ep > 0) {
    parts.push(`${ep} ${ep === 1 ? "ep" : "eps"}`);
  }
  return parts.join(" · ");
}
