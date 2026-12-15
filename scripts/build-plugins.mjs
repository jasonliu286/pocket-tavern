import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pluginDir = path.join(root, 'plugins-src', 'baibai-book');
const viteBin = path.join(pluginDir, 'node_modules', '.bin', process.platform === 'win32' ? 'vite.cmd' : 'vite');

if (!fs.existsSync(viteBin)) {
  console.log('[build-plugins] Installing plugin dependencies...');
  execSync('npm install --no-audit --no-fund', { cwd: pluginDir, stdio: 'inherit' });
}

execSync('npm run build', { cwd: pluginDir, stdio: 'inherit' });
