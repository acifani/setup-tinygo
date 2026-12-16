import * as core from '@actions/core';
import * as io from '@actions/io';
import * as tool from '@actions/tool-cache';
import path from 'node:path';
import { findTool } from '../cache.js';
import { printCommand } from '../utils.js';
import { getArch, getPlatform } from './sys.js';

const toolName = 'binaryen';
const platform = getPlatform();
const arch = getArch(platform);

/** Installs Binaryen and returns whether it was restored from the Actions cache. */
export async function installBinaryen(version: string): Promise<boolean> {
  // Binaryen versions are plain integers, tool-cache only finds semver.
  const cacheVersion = `${version}.0.0`;
  core.debug(`Checking cache for binaryen v${version} ${arch}`);
  const cached = await findTool({
    name: toolName,
    version: cacheVersion,
    platform,
    arch,
  });
  const installPath = cached.path || (await extract(version, cacheVersion));
  await addToPath(installPath, version);
  await cached.save();
  return cached.restored;
}

async function extract(version: string, cacheVersion: string): Promise<string> {
  core.info(`Downloading binaryen v${version} for ${platform} ${arch}`);
  try {
    const downloadPath = await download(version);
    const extractedPath = await extractArchive(downloadPath);
    const cachedPath = await tool.cacheDir(
      extractedPath,
      toolName,
      cacheVersion,
      arch,
    );

    return cachedPath;
  } catch (error: any) {
    throw new Error(`Failed to download version ${version}: ${error}`);
  }
}

async function download(version: string): Promise<string> {
  const downloadURL = `https://github.com/WebAssembly/binaryen/releases/download/version_${version}/binaryen-version_${version}-${arch}-${platform}.tar.gz`;
  core.debug(`Downloading from ${downloadURL}`);
  const downloadPath = await tool.downloadTool(downloadURL);
  core.debug(`Downloaded binaryen release to ${downloadPath}`);
  return downloadPath;
}

async function extractArchive(downloadPath: string): Promise<string> {
  return tool.extractTar(downloadPath);
}

async function addToPath(installDir: string, version: string) {
  const binaryen = `binaryen-version_${version}`;
  core.info(`Adding ${installDir}/${binaryen}/bin to PATH`);
  core.addPath(path.join(installDir, binaryen, 'bin'));
  const found = await io.findInPath('wasm-opt');
  core.debug(`Found in path: ${found}`);
  const wasmopt = await io.which('wasm-opt');
  printCommand(`${wasmopt} --version`);
}
