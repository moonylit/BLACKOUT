// Feasibility check F2 for live docs: logs page event metadata, never page text. The web
// trigger, queue, Jira and write operations were removed once their checks were complete.

export function onPage(event) {
  const content = event.content ?? {};
  console.log(
    'page event',
    JSON.stringify({
      eventType: event.eventType,
      pageId: content.id,
      version: content.version?.number,
      subType: content.subType ?? null,
      status: content.status,
      updateTrigger: event.updateTrigger ?? null,
      selfGenerated: event.selfGenerated ?? null,
      latencyMs: event.eventCreatedDate ? Date.now() - Date.parse(event.eventCreatedDate) : null,
    }),
  );
}
