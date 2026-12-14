// F1 from UI resolvers: each product writes a marker, reads the other's, and calls the
// other product as the current user. Returns status codes and booleans only.
import api, { route } from '@forge/api';
import { kvs } from '@forge/kvs';
import Resolver from '@forge/resolver';

const resolver = new Resolver();

resolver.define('f1-jira', async ({ context }) => {
  const issueKey = context.extension?.issue?.key ?? null;
  const other = await kvs.get('f1:confluence-ui');
  let asUserStatus = null;
  if (other?.pageId) {
    asUserStatus = (await api.asUser().requestConfluence(route`/wiki/api/v2/pages/${other.pageId}`)).status;
  }
  await kvs.set('f1:jira-ui', { installContext: context.installContext, issueKey, at: new Date().toISOString() });
  return {
    product: 'jira',
    installContext: context.installContext,
    sawConfluence: Boolean(other),
    sameInstallContext: other ? other.installContext === context.installContext : null,
    asUserConfluenceStatus: asUserStatus,
  };
});

resolver.define('f1-confluence', async ({ context }) => {
  const pageId = context.extension?.content?.id ?? null;
  const other = await kvs.get('f1:jira-ui');
  let asUserStatus = null;
  if (other?.issueKey) {
    asUserStatus = (await api.asUser().requestJira(route`/rest/api/3/issue/${other.issueKey}?fields=status`)).status;
  }
  await kvs.set('f1:confluence-ui', { installContext: context.installContext, pageId, at: new Date().toISOString() });
  return {
    product: 'confluence',
    installContext: context.installContext,
    sawJira: Boolean(other),
    sameInstallContext: other ? other.installContext === context.installContext : null,
    asUserJiraStatus: asUserStatus,
  };
});

export const handler = resolver.getDefinitions();
