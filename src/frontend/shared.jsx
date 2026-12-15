import React from 'react';
import { Lozenge, SectionMessage, Text, Stack } from '@forge/react';

export function Disclaimer() {
  return (
    <SectionMessage appearance="discovery" title="Research prototype: not for clinical use">
      <Text>
        Synthetic data only. Scores are inputs from a course simulation; the app does not analyse images.
        The embryologist makes and records every decision.
      </Text>
    </SectionMessage>
  );
}

const STATUS_APPEARANCE = {
  clear: 'success',
  ambiguous: 'moved',
  insufficient: 'removed',
  decided: 'new',
};

export function StatusLozenge({ status }) {
  return <Lozenge appearance={STATUS_APPEARANCE[status.key] || 'default'}>{status.label}</Lozenge>;
}

export function IncidentLozenge({ count }) {
  if (!count) return <Text>—</Text>;
  return <Lozenge appearance="danger" isBold>{count === 1 ? 'Incident' : `${count} incidents`}</Lozenge>;
}

export function formatTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return `${d.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
}

export function Errors({ errors }) {
  if (!errors || errors.length === 0) return null;
  return (
    <SectionMessage appearance="error" title="Not saved">
      <Stack space="space.050">
        {errors.map((e) => <Text key={e}>{e}</Text>)}
      </Stack>
    </SectionMessage>
  );
}
