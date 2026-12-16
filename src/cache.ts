import * as cache from '@actions/cache';
import * as core from '@actions/core';
import * as tool from '@actions/tool-cache';
import path from 'node:path';

interface CachedTool {
  name: string;
  /** Version used for the tool cache directory. Must be valid semver. */
  version: string;
  platform: string;
  arch: string;
}

export interface ToolLookup {
  /** Directory of the installed tool, or an empty string if it has to be downloaded. */
  path: string;
  /** Whether the tool was restored from the GitHub Actions cache. */
  restored: boolean;
  /** Saves the tool to the GitHub Actions cache. Never throws. */
  save: () => Promise<void>;
}

export async function findTool(t: CachedTool): Promise<ToolLookup> {
  const miss: ToolLookup = { path: '', restored: false, save: async () => {} };

  const local = tool.find(t.name, t.version, t.arch);
  if (local) {
    return { ...miss, path: local };
  }

  const root = process.env.RUNNER_TOOL_CACHE;
  if (core.getInput('cache') === 'false') {
    return miss;
  }
  if (!root || !cache.isFeatureAvailable()) {
    core.info(
      `GitHub Actions cache is not available, not caching ${t.name} ${t.version}`,
    );
    return miss;
  }

  // Same layout as @actions/tool-cache. The `.complete` marker is required,
  // without it `tool.find` ignores the restored directory.
  const dir = path.join(root, t.name, t.version, t.arch);
  const paths = [dir, `${dir}.complete`];
  const key = `setup-tinygo-${t.name}-${t.version}-${t.platform}-${t.arch}-v1`;

  try {
    // @actions/cache mutates the array it is given.
    const restoredKey = await cache.restoreCache([...paths], key);
    const restoredPath = tool.find(t.name, t.version, t.arch);
    if (restoredKey === key && restoredPath) {
      core.info(`Restored ${t.name} ${t.version} from cache key ${key}`);
      return { ...miss, path: restoredPath, restored: true };
    }
  } catch (error) {
    core.warning(`Failed to restore ${t.name} from cache: ${error}`);
  }

  return {
    ...miss,
    save: async () => {
      try {
        // Another matrix job may have saved the same key in the meantime.
        const existing = await cache.restoreCache([...paths], key, [], {
          lookupOnly: true,
        });
        if (existing === key) {
          core.info(`Cache key ${key} already exists, not saving`);
          return;
        }
        const id = await cache.saveCache([...paths], key);
        if (id === -1) {
          core.info(`Cache was not saved for key ${key}`);
        } else {
          core.info(`Saved ${t.name} ${t.version} to cache key ${key}`);
        }
      } catch (error) {
        core.warning(`Failed to save ${t.name} to cache: ${error}`);
      }
    },
  };
}
