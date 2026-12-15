import { AnchorChip } from '../ui/AnchorChip';
import { openIssue } from './navigation';

/** Jira issues as links; the server lists only those the user can browse. */
export function SourceLinks({ keys }: { readonly keys: readonly string[] }) {
  return (
    <>
      {keys.map((key) => (
        <AnchorChip
          key={key}
          onOpen={() => {
            openIssue(key);
          }}
          openLabel={`Open ${key} in Jira`}
        >
          {key}
        </AnchorChip>
      ))}
    </>
  );
}
