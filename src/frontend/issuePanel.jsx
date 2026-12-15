import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Button, DynamicTable, EmptyState, Heading, Inline, Label, List, ListItem, Lozenge, SectionMessage,
  Select, Spinner, Stack, Text, TextArea, User,
} from '@forge/react';
import { invoke } from '@forge/bridge';
import {
  Disclaimer, Errors, IncidentLozenge, StatusLozenge, formatTime,
} from './shared.jsx';

const EMBRYO_HEAD = {
  cells: [
    { key: 'pos', content: '#' },
    { key: 'embryo', content: 'Embryo' },
    { key: 'grade', content: 'Grade' },
    { key: 'score', content: 'Score s' },
    { key: 'missing', content: 'Missing data' },
    { key: 'note', content: '' },
  ],
};

const HISTORY_HEAD = {
  cells: [
    { key: 'when', content: 'When' },
    { key: 'who', content: 'Who' },
    { key: 'what', content: 'What' },
  ],
};

function MissingCell({ missing }) {
  if (!missing.length) return <Text>complete</Text>;
  return (
    <Inline space="space.050" shouldWrap>
      {missing.map((m) => <Lozenge key={m} appearance="removed">{m}</Lozenge>)}
    </Inline>
  );
}

function embryoRows(m) {
  return m.rows.map((r) => ({
    key: r.id,
    cells: [
      { key: 'pos', content: String(r.position) },
      { key: 'embryo', content: <Text weight="bold">{r.id}</Text> },
      { key: 'grade', content: r.grade || '—' },
      { key: 'score', content: r.scoreText },
      { key: 'missing', content: <MissingCell missing={r.missing} /> },
      { key: 'note', content: r.highestScore ? <Lozenge appearance="success">Highest score</Lozenge> : '' },
    ],
  }));
}

function historyRows(history) {
  return history.map((h, i) => ({
    key: `${h.at}-${i}`,
    cells: [
      { key: 'when', content: formatTime(h.at) },
      { key: 'who', content: h.accountId ? <User accountId={h.accountId} /> : 'Second Look app' },
      { key: 'what', content: h.summary },
    ],
  }));
}

function Inputs({ m }) {
  const culture = m.culture
    ? `${m.culture.h ?? '—'}${m.culture.stale ? ' (telemetry stale)' : ''}${m.culture.alarmActive ? ' (alarm active)' : ''}`
    : 'missing';
  return (
    <Text>
      Dish {m.dishId || '—'} · Incubator {m.incubator} · Culture {formatTime(m.cultureStart)} to{' '}
      {m.cultureEnd ? formatTime(m.cultureEnd) : 'ongoing'} · Clinical score {m.hClinical ?? 'missing'} · Culture score {culture}
    </Text>
  );
}

function DecisionForm({ m, onSaved }) {
  const [embryo, setEmbryo] = useState(null);
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState(null);

  const save = async () => {
    setSaving(true);
    setErrors(null);
    try {
      const r = await invoke('recordDecision', { embryoId: embryo?.value, reason });
      if (r?.ok) {
        setReason('');
        setEmbryo(null);
        onSaved(r.model);
      } else {
        setErrors(r?.errors || ['Could not save the decision.']);
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <Stack space="space.100">
      <Label labelFor="sl-embryo">Embryo chosen by the embryologist</Label>
      <Select
        inputId="sl-embryo"
        options={m.embryoOptions}
        value={embryo}
        onChange={(opt) => setEmbryo(opt)}
        placeholder="Choose an embryo (listed by id)"
      />
      <Label labelFor="sl-reason">Reason (required)</Label>
      <TextArea
        id="sl-reason"
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        placeholder="Why this embryo? This text goes into a comment on the work item."
        maxLength={1000}
        minimumRows={3}
      />
      <Errors errors={errors} />
      <Inline>
        <Button
          appearance="primary"
          onClick={save}
          isDisabled={saving || !embryo || reason.trim().length < 10}
        >
          {saving ? 'Saving…' : m.decision ? 'Change decision' : 'Record decision'}
        </Button>
      </Inline>
    </Stack>
  );
}

function OutcomeForm({ m, onSaved }) {
  const [outcome, setOutcome] = useState(null);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState(null);

  const save = async () => {
    setSaving(true);
    setErrors(null);
    try {
      const r = await invoke('recordOutcome', { outcome: outcome?.value, note });
      if (r?.ok) {
        setNote('');
        setOutcome(null);
        onSaved(r.model);
      } else {
        setErrors(r?.errors || ['Could not save the outcome.']);
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <Stack space="space.100">
      <Label labelFor="sl-outcome">Outcome (synthetic)</Label>
      <Select
        inputId="sl-outcome"
        options={m.outcomeOptions}
        value={outcome}
        onChange={(opt) => setOutcome(opt)}
        placeholder="Choose an outcome"
      />
      <Label labelFor="sl-note">Note (optional)</Label>
      <TextArea id="sl-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} minimumRows={2} />
      <Errors errors={errors} />
      <Inline>
        <Button onClick={save} isDisabled={saving || !outcome}>{saving ? 'Saving…' : 'Record outcome'}</Button>
      </Inline>
    </Stack>
  );
}

function Panel({ m, setModel }) {
  return (
    <Stack space="space.200">
      <Inline space="space.100" alignBlock="center" shouldWrap>
        <Heading size="small">Cohort {m.code}</Heading>
        <StatusLozenge status={m.status} />
        <IncidentLozenge count={m.status.incidentCount} />
        {m.scenario && <Lozenge appearance="default">{`demo: ${m.scenario}`}</Lozenge>}
      </Inline>
      <Inputs m={m} />

      <SectionMessage appearance={m.banner.appearance} title={m.banner.title}>
        <Text>{m.banner.text}</Text>
      </SectionMessage>

      <Stack space="space.050">
        <Inline space="space.300">
          <Text weight="bold">Δ = {m.deltaText}</Text>
          <Text weight="bold">u = {m.uText}</Text>
        </Inline>
        <List type="unordered">
          {m.uReasons.map((r) => <ListItem key={r}>{r}</ListItem>)}
        </List>
      </Stack>

      {m.incidents.length > 0 && (
        <SectionMessage appearance="warning" title="Incubator incident during culture: information only">
          <Stack space="space.050">
            {m.incidents.map((i) => (
              <Text key={i.id}>
                {i.incubatorId} {i.quantity.toUpperCase()} {i.value} {i.unit}, {formatTime(i.start)} to {formatTime(i.end)}
                {i.checkIssueKey ? `. Check work item ${i.checkIssueKey}.` : '.'}
              </Text>
            ))}
            <Text>This flag does not change any score, the ranking or the ambiguity verdict.</Text>
          </Stack>
        </SectionMessage>
      )}

      <DynamicTable caption="Embryos ordered by score" head={EMBRYO_HEAD} rows={embryoRows(m)} />
      <Text>
        Score s = Σ μ·α·h / Σ μ·α with α = 0.7 image, 0.2 clinical, 0.1 culture; a missing data type has μ = 0 and is
        left out of that embryo&apos;s score.
      </Text>

      <Heading size="xsmall">Embryologist&apos;s decision</Heading>
      {m.decision ? (
        <Stack space="space.050">
          <Text weight="bold">Chosen: {m.decision.embryoId}</Text>
          <Inline space="space.100" alignBlock="center">
            <Text>{formatTime(m.decision.at)} by</Text>
            <User accountId={m.decision.accountId} />
          </Inline>
          <Text>Reason: {m.decision.reason}</Text>
          <Text>
            App status at that time: {m.decision.appVerdict.verdict} (Δ {String(m.decision.appVerdict.delta ?? '—')}, u{' '}
            {String(m.decision.appVerdict.u)}).
          </Text>
          {m.outcome && <Text>Outcome: {m.outcome.label}{m.outcome.note ? ` (${m.outcome.note})` : ''}, {formatTime(m.outcome.at)}.</Text>}
        </Stack>
      ) : (
        <Text>No decision recorded yet.</Text>
      )}
      <DecisionForm m={m} onSaved={setModel} />
      {m.decision && <OutcomeForm m={m} onSaved={setModel} />}

      <Heading size="xsmall">History</Heading>
      <DynamicTable head={HISTORY_HEAD} rows={historyRows(m.history)} rowsPerPage={10} />
    </Stack>
  );
}

function App() {
  const [model, setModel] = useState(null);
  const [errors, setErrors] = useState(null);

  useEffect(() => {
    invoke('getCohort').then((r) => {
      if (r?.ok) setModel(r);
      else setErrors(r?.errors || ['Could not load the cohort.']);
    });
  }, []);

  return (
    <Stack space="space.200">
      <Disclaimer />
      <Errors errors={errors} />
      {!model && !errors && <Spinner label="Loading cohort" />}
      {model && !model.found && (
        <EmptyState
          header="No embryo data on this work item"
          description="Second Look works on cohort work items. Open the Second Look project page and use Load demo data to create synthetic cohorts."
        />
      )}
      {model && model.found && <Panel m={model} setModel={setModel} />}
    </Stack>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
