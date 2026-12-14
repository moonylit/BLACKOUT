import Resolver from '@forge/resolver';
import type { AppInfo } from '../domain/appInfo';
import { EVALUATOR_VERSION } from '../engine/version';

const resolver = new Resolver();

resolver.define('getAppInfo', (): AppInfo => ({ evaluatorVersion: EVALUATOR_VERSION }));

export const handler = resolver.getDefinitions();
