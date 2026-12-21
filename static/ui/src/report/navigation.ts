import { NavigationTarget, router } from '@forge/bridge';

// Where the report's links lead. The global page is reached by its module key, so the product
// builds its address; nothing here assembles an app URL.

/** The global page's module key in the manifest. */
const OVERVIEW_MODULE = 'blackout-overview';

/** Opens a runbook's full report on the global page; rejects when the product refuses. */
export const openReport = (pageId: string): Promise<void> =>
  router.navigate({
    target: NavigationTarget.Module,
    moduleKey: OVERVIEW_MODULE,
    path: `/runbook/${pageId}`,
  });

export const openRunbook = (pageId: string): void => {
  void router.navigate(`/wiki/pages/viewpage.action?pageId=${pageId}`);
};

export const openIssue = (key: string): void => {
  void router.open(`/browse/${key}`);
};

/** Confluence's own comparison of two versions of a page, in a new tab. */
export const compareVersions = (pageId: string, from: number, to: number): void => {
  void router.open(
    `/wiki/pages/diffpagesbyversion.action?pageId=${pageId}&selectedPageVersions=${String(from)}&selectedPageVersions=${String(to)}`,
  );
};

/** Opens the page in the Confluence editor. */
export const editPage = (pageId: string): void => {
  void router.navigate(`/wiki/pages/editpage.action?pageId=${pageId}`);
};
