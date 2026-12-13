import React, { useEffect, useState } from 'react';
import ForgeReconciler, { CodeBlock, Text } from '@forge/react';
import { invoke, view } from '@forge/bridge';

function Check() {
  const [result, setResult] = useState(null);
  useEffect(() => {
    view
      .getContext()
      .then((ctx) => invoke(ctx.extension?.type === 'jira:issuePanel' ? 'f1-jira' : 'f1-confluence'))
      .then(setResult)
      .catch((e) => setResult({ error: String(e?.message ?? e) }));
  }, []);
  return result ? <CodeBlock language="json" text={JSON.stringify(result, null, 2)} /> : <Text>Checking…</Text>;
}

ForgeReconciler.render(
  <React.StrictMode>
    <Check />
  </React.StrictMode>,
);
