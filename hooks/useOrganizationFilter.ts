"use client";

import { useSearchParams } from "next/navigation";
import { ALL_ORGANIZATIONS, parseOrganizationFilter, type OrganizationFilterValue } from "../lib/interview/results-cohort";

export function useOrganizationFilter(): [OrganizationFilterValue, (value: OrganizationFilterValue) => void] {
  const search = useSearchParams();
  const organization = parseOrganizationFilter(search.get("org"));
  function setOrganization(value: OrganizationFilterValue) {
    const url = new URL(window.location.href);
    if (value === ALL_ORGANIZATIONS) url.searchParams.delete("org");
    else url.searchParams.set("org", value);
    window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
  }
  return [organization, setOrganization];
}
