"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import { RotateCw } from "lucide-react";

import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { OrganizationFilter } from "@/components/interview/OrganizationFilter";
import { useOrganizationFilter } from "@/hooks/useOrganizationFilter";
import { matchesOrganization } from "@/lib/interview/results-cohort";
import { ROUTES } from "@/lib/utils/constants";
import { ROW_LABELS, loadReports, type ReportsData } from "@/app/(app)/reports/_components/reports-data";
import { groupByType, groupHybridCohorts, groupReportsQuery, toAnalyticsRows } from "./_components/analytics-data";
import {
  AboutAnalytics,
  ActivityPanel,
  AnalyticsHeader,
  AnalyticsSkeleton,
  NoAnalytics,
  TypeSection,
} from "./_components/AnalyticsSections";

type LoadState = { status: "loading" } | { status: "error" } | { status: "ready"; data: ReportsData };

/**
 * /analytics: score history from finished reports, one section per interview
 * type, plus weekly activity. Reads the same endpoints as /reports:
 *   GET /api/interview/history         finished reports (required)
 *   GET /api/interview/pending-report  a report still being prepared (optional)
 * Runs in the browser so weeks follow the viewer's time zone and the weekly
 * goal (browser storage) is available.
 */
export default function AnalyticsPage() {
  return <Suspense fallback={<AnalyticsSkeleton />}><AnalyticsContent /></Suspense>;
}

function AnalyticsContent() {
  const [state, setState] = useState<LoadState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [organization, setOrganization] = useOrganizationFilter();

  useEffect(() => {
    let cancelled = false;
    loadReports().then(
      (data) => {
        if (!cancelled) setState({ status: "ready", data });
      },
      (error) => {
        console.error("[Analytics] load failed", error);
        if (!cancelled) setState({ status: "error" });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  const allRows = useMemo(() => (state.status === "ready" ? toAnalyticsRows(state.data.reports, ROW_LABELS) : null), [state]);
  const rows = useMemo(() => allRows?.filter((row) => matchesOrganization(row.organizationProfile, organization)) ?? null, [allRows, organization]);
  const groups = useMemo(() => (rows ? groupByType(rows) : []), [rows]);
  const hybridGroups = useMemo(() => (rows ? groupHybridCohorts(rows) : []), [rows]);
  const unmatchedHybrid = rows?.filter((row) => row.assessmentVersion !== undefined && !row.cohort).length ?? 0;
  const pendingOrganization = state.status === "ready" ? state.data.pending?.organizationProfile : undefined;
  const pending =
    state.status === "ready" && state.data.pending && matchesOrganization(pendingOrganization, organization) && !state.data.reports.some((report) => report.interviewId === state.data.pending?.interviewId)
      ? 1
      : 0;

  return (
    <div className="ds-page flex-1">
      <main className="ds-container pt-8 pb-16 sm:pt-10 lg:pt-12 lg:pb-24">
        <div className="flex flex-col gap-8">
          <AnalyticsHeader rows={rows} pendingCount={pending} />
          {allRows && <OrganizationFilter organizations={[...allRows.map((row) => row.organizationProfile), ...(state.status === "ready" && state.data.pending ? [pendingOrganization] : [])]} value={organization} onChange={setOrganization} />}
          <div className="grid gap-6 lg:grid-cols-12 lg:gap-8">
            <div className="flex min-w-0 flex-col gap-6 lg:col-span-8">
              {state.status === "loading" && <AnalyticsSkeleton />}
              {state.status === "error" && (
                <Alert
                  tone="danger"
                  title="Your analytics didn't load"
                  action={
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => {
                        setState({ status: "loading" });
                        setAttempt((count) => count + 1);
                      }}
                    >
                      <RotateCw aria-hidden strokeWidth={1.75} />
                      Try again
                    </Button>
                  }
                >
                  Analytics comes from your reports. Check your connection and try again.
                </Alert>
              )}
              {rows && rows.length === 0 && (!pending && ((allRows?.length ?? 0) > 0 || (state.status === "ready" && state.data.pending)) ?
                <p className="text-small text-fg-muted">No interviews match this organization.</p> : <NoAnalytics pending={pending > 0} />)}
              {unmatchedHybrid > 0 && <p className="text-small text-fg-muted">{unmatchedHybrid} hybrid {unmatchedHybrid === 1 ? "interview lacks" : "interviews lack"} a comparable assessment scope or overall score. See individual reports for coverage.</p>}
              {[...groups, ...hybridGroups].map((group) => (
                <TypeSection key={group.type.key} group={group} reportsHref={`${ROUTES.reports}${groupReportsQuery(group, organization)}`} />
              ))}
            </div>
            <aside aria-label="Activity and notes" className="flex min-w-0 flex-col gap-6 lg:col-span-4">
              {rows && <ActivityPanel rows={rows} />}
              <AboutAnalytics />
            </aside>
          </div>
        </div>
      </main>
    </div>
  );
}
