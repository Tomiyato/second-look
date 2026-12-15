import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Box, Button, DynamicTable, EmptyState, Heading, Inline, Link, SectionMessage, Spinner, Stack, Text,
} from '@forge/react';
import { invoke } from '@forge/bridge';
import {
  Disclaimer, Errors, IncidentLozenge, StatusLozenge, formatTime,
} from './shared.jsx';

const COHORT_HEAD = {
  cells: [
    { key: 'cohort', content: 'Cohort' },
    { key: 'item', content: 'Work item' },
    { key: 'incubator', content: 'Incubator' },
    { key: 'embryos', content: 'Embryos' },
    { key: 'status', content: 'Status' },
    { key: 'delta', content: 'Δ' },
    { key: 'u', content: 'u' },
    { key: 'missing', content: 'Embryos with missing data' },
    { key: 'incident', content: 'Incident flag' },
    { key: 'decision', content: 'Decision' },
  ],
};

const INCIDENT_HEAD = {
  cells: [
    { key: 'incubator', content: 'Incubator' },
    { key: 'reading', content: 'Reading' },
    { key: 'window', content: 'Window' },
    { key: 'check', content: 'Check work item' },
    { key: 'cohorts', content: 'Cohorts flagged' },
    { key: 'source', content: 'Source' },
  ],
};

function cohortRows(rows) {
  return rows.map((r) => ({
    key: r.issueId,
    cells: [
      { key: 'cohort', content: <Text weight="bold">{r.code}</Text> },
      { key: 'item', content: <Link href={`/browse/${r.issueKey}`}>{r.issueKey}</Link> },
      { key: 'incubator', content: r.incubator },
      { key: 'embryos', content: String(r.embryoCount) },
      { key: 'status', content: <StatusLozenge status={r.status} /> },
      { key: 'delta', content: r.deltaText },
      { key: 'u', content: r.uText },
      { key: 'missing', content: r.missingCount ? String(r.missingCount) : 'none' },
      { key: 'incident', content: <IncidentLozenge count={r.status.incidentCount} /> },
      {
        key: 'decision',
        content: r.decidedEmbryo ? `${r.decidedEmbryo}${r.outcome ? ` (${r.outcome})` : ''}` : '—',
      },
    ],
  }));
}

function incidentRows(incidents) {
  return incidents.map((i) => ({
    key: i.id,
    cells: [
      { key: 'incubator', content: i.incubatorId },
      { key: 'reading', content: `${i.quantity.toUpperCase()} ${i.valueText}` },
      { key: 'window', content: `${formatTime(i.start)} to ${formatTime(i.end)}` },
      { key: 'check', content: i.checkIssueKey ? <Link href={`/browse/${i.checkIssueKey}`}>{i.checkIssueKey}</Link> : '—' },
      { key: 'cohorts', content: i.matchedCodes.length ? i.matchedCodes.join(', ') : 'none' },
      { key: 'source', content: i.source === 'demo' ? 'demo data' : i.source === 'simulated' ? 'simulated in app' : 'web trigger' },
    ],
  }));
}

function App() {
  const [data, setData] = useState(null);
  const [errors, setErrors] = useState(null);
  const [loading, setLoading] = useState(false);
  const [demoResult, setDemoResult] = useState(null);
  const [alarmResult, setAlarmResult] = useState(null);
  const [alarming, setAlarming] = useState(false);

  const refresh = async () => {
    const r = await invoke('getProjectOverview');
    if (r?.ok) {
      setData(r);
      setErrors(null);
    } else {
      setErrors(r?.errors || ['Could not load the cohorts.']);
    }
  };

  useEffect(() => { refresh(); }, []);

  const loadDemo = async () => {
    setLoading(true);
    setDemoResult(null);
    try {
      const r = await invoke('loadDemoData');
      if (r?.ok) {
        setDemoResult(r);
        await refresh();
      } else {
        setErrors(r?.errors || ['Loading demo data failed.']);
      }
    } finally {
      setLoading(false);
    }
  };

  const simulate = async (incubatorId) => {
    setAlarming(true);
    setAlarmResult(null);
    try {
      const r = await invoke('simulateAlarm', { incubatorId });
      if (r?.ok) {
        setAlarmResult({ incubatorId, ...r });
        await refresh();
      } else {
        setErrors(r?.errors || ['The simulated alarm failed.']);
      }
    } finally {
      setAlarming(false);
    }
  };

  return (
    <Stack space="space.200">
      <Disclaimer />
      <Inline spread="space-between" alignBlock="center">
        <Heading size="medium">Embryo board</Heading>
        <Button
          appearance={data && data.rows.length ? 'default' : 'primary'}
          onClick={loadDemo}
          isDisabled={loading}
          iconBefore="download"
        >
          {loading ? 'Loading demo data…' : 'Load demo data'}
        </Button>
      </Inline>
      <Text>
        One work item is one patient cohort, identified by a pseudonymous code. A cohort is ambiguous when the gap
        between its two highest scores (Δ) is smaller than the uncertainty u; then the app recommends no embryo.
      </Text>
      <Errors errors={errors} />
      {demoResult && (
        <SectionMessage appearance="success" title="Demo data ready">
          <Text>
            Created: {demoResult.created.length ? demoResult.created.join(', ') : 'none'}. Already present:{' '}
            {demoResult.existing.length ? demoResult.existing.join(', ') : 'none'}. Demo incubator incident{' '}
            {demoResult.incident.duplicate ? 'was already recorded' : 'recorded'}
            {demoResult.incident.checkIssueKey ? ` (${demoResult.incident.checkIssueKey})` : ''}
            {demoResult.incident.flagged.length ? `; newly flagged: ${demoResult.incident.flagged.join(', ')}` : ''}.
          </Text>
        </SectionMessage>
      )}
      {!data && !errors && <Spinner label="Loading cohorts" />}
      {data && data.rows.length === 0 && (
        <EmptyState
          header="No cohorts in this project yet"
          description="Load the synthetic demo data to create six cohorts: a clear winner, two ambiguous cohorts, two with missing data and one affected by an incubator incident."
        />
      )}
      {data && data.rows.length > 0 && (
        <DynamicTable caption="Cohorts" head={COHORT_HEAD} rows={cohortRows(data.rows)} />
      )}
      {data && data.hiddenCount > 0 && (
        <Text>{data.hiddenCount} cohort(s) are not shown because their work items were deleted or you cannot see them.</Text>
      )}
      {data && (
        <Box>
          <Stack space="space.100">
            <Heading size="small">Incubator incidents</Heading>
            <Text>
              Incident flags are information only: they never change a score, the ranking or the ambiguity verdict.
              Alarm thresholds are teaching values from the course simulation, not clinical limits.
            </Text>
            {data.incidents.length > 0
              ? <DynamicTable head={INCIDENT_HEAD} rows={incidentRows(data.incidents)} />
              : <Text>No incidents recorded for this project.</Text>}
            <Inline space="space.100" alignBlock="center">
              <Text weight="bold">Simulate a temperature alarm (38.2 °C, 3 min) in incubator:</Text>
              {['I1', 'I2', 'I3'].map((id) => (
                <Button key={id} onClick={() => simulate(id)} isDisabled={alarming}>{id}</Button>
              ))}
            </Inline>
            {alarmResult && (
              <SectionMessage appearance="success" title={`Alarm in ${alarmResult.incubatorId} recorded`}>
                <Text>
                  Check work item {alarmResult.checkIssueKey || 'created'}; cohorts flagged:{' '}
                  {alarmResult.flagged.length ? alarmResult.flagged.join(', ') : 'none (load the demo data first)'}.
                  The flag is information only and changes no score.
                </Text>
              </SectionMessage>
            )}
            <Text>
              New alarms from the web trigger create their check work items in project{' '}
              {data.incidentProjectKey || '(not set yet: loading demo data sets it to this project)'}.
            </Text>
          </Stack>
        </Box>
      )}
    </Stack>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
