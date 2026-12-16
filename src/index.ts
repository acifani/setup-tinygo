import * as core from '@actions/core';
import { installBinaryen } from './binaryen/install.js';
import { installTinyGo } from './tinygo/install.js';

setup();

async function setup() {
  try {
    const tinyGoVersion = core.getInput('tinygo-version');
    core.info(`Setting up tinygo version ${tinyGoVersion}`);
    let cacheHit = await installTinyGo(tinyGoVersion);

    const shouldInstallBinaryen = core.getInput('install-binaryen');
    if (shouldInstallBinaryen === 'false') {
      core.info('Skipping binaryen installation');
    } else {
      const binaryenVersion = core.getInput('binaryen-version');
      core.info(`Setting up binaryen version ${binaryenVersion}`);
      const binaryenHit = await installBinaryen(binaryenVersion);
      cacheHit = cacheHit && binaryenHit;
    }

    core.setOutput('cache-hit', cacheHit);
  } catch (error: any) {
    core.setFailed(error.message);
  }
}
