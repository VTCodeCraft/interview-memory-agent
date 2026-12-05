"use client";

import { useId } from "react";
import { Select } from "@/components/ui/input";
import { ALL_ORGANIZATIONS, organizationLabel, organizationOptions, parseOrganizationFilter, type OrganizationFilterValue, type OrganizationProfile } from "@/lib/interview/results-cohort";

export function OrganizationFilter({ organizations, value, onChange }: {
  organizations: readonly (OrganizationProfile | null | undefined)[];
  value: OrganizationFilterValue;
  onChange: (value: OrganizationFilterValue) => void;
}) {
  const id = useId();
  const options = organizationOptions(organizations);
  if (options.length === 0 && value === ALL_ORGANIZATIONS) return null;
  return (
    <div className="min-w-0">
      <label htmlFor={id} className="sr-only">Organization</label>
      <Select id={id} value={value} onChange={(event) => onChange(parseOrganizationFilter(event.target.value))} className="h-9 text-small sm:w-56">
        <option value={ALL_ORGANIZATIONS}>All organizations</option>
        {options.map(({ key, label, count }) => <option key={key} value={key}>{label} ({count})</option>)}
        {value !== ALL_ORGANIZATIONS && !options.some(({ key }) => key === value) && <option value={value}>{value === "unrecorded" ? "Organization not recorded" : organizationLabel(value)} (0)</option>}
      </Select>
    </div>
  );
}
