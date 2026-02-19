#!/usr/bin/env node

const fs = require('fs');
const path = require('path');
const https = require('https');
const { spawn } = require('child_process');
const tar = require('tar');
const unzipper = require('unzipper');

const REPO = 'grafana/mcp-grafana';
const BIN_NAME = 'mcp-grafana';

// Map Node.js platform to Go platform
const platformMap = {
  win32: 'Windows',
  darwin: 'Darwin',
  linux: 'Linux'
};

// Map Node.js architecture to Go architecture
const archMap = {
  x64: 'x86_64',
  arm64: 'arm64',
  ia32: 'i386'
};

function getReleaseUrl(version, platform, arch) {
  const goPlatform = platformMap[platform];
  const goArch = archMap[arch];

  if (!goPlatform || !goArch) {
    throw new Error(`Unsupported platform/architecture: ${platform}/${arch}`);
  }

  const ext = platform === 'win32' ? 'zip' : 'tar.gz';
  const filename = `mcp-grafana_${goPlatform}_${goArch}.${ext}`;
  
  // If version is latest, we use the latest endpoint, otherwise the specific tag
  if (version === 'latest') {
    return `https://github.com/${REPO}/releases/latest/download/${filename}`;
  }
  return `https://github.com/${REPO}/releases/download/${version}/${filename}`;
}

async function getLatestVersion() {
  return new Promise((resolve, reject) => {
    const options = {
      headers: {
        'User-Agent': 'mcp-grafana-npx',
      }
    };
    https.get(`https://api.github.com/repos/${REPO}/releases/latest`, options, (res) => {
      if (res.statusCode !== 200) {
        reject(new Error(`Failed to fetch latest release: ${res.statusCode}`));
        return;
      }
      
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try {
          const release = JSON.parse(data);
          resolve(release.tag_name);
        } catch (e) {
          reject(e);
        }
      });
    }).on('error', reject);
  });
}

function downloadFile(url, dest) {
  return new Promise((resolve, reject) => {
    https.get(url, (res) => {
      if (res.statusCode === 301 || res.statusCode === 302) {
        return downloadFile(res.headers.location, dest).then(resolve).catch(reject);
      }
      
      if (res.statusCode !== 200) {
        reject(new Error(`Failed to download: ${res.statusCode} from ${url}`));
        return;
      }

      const file = fs.createWriteStream(dest);
      res.pipe(file);
      file.on('finish', () => {
        file.close();
        resolve();
      });
    }).on('error', (err) => {
      fs.unlink(dest, () => reject(err));
    });
  });
}

async function extractFile(filePath, destDir) {
  if (filePath.endsWith('.zip')) {
    return new Promise((resolve, reject) => {
      fs.createReadStream(filePath)
        .pipe(unzipper.Extract({ path: destDir }))
        .on('close', resolve)
        .on('error', reject);
    });
  } else if (filePath.endsWith('.tar.gz')) {
    await tar.x({
      file: filePath,
      cwd: destDir
    });
  } else {
    throw new Error(`Unsupported archive format: ${filePath}`);
  }
}

async function main() {
  try {
    const platform = process.platform;
    const arch = process.arch;
    const binDir = path.join(__dirname, 'bin');
    
    // Create bin directory if it doesn't exist
    if (!fs.existsSync(binDir)) {
      fs.mkdirSync(binDir, { recursive: true });
    }

    const exeExt = platform === 'win32' ? '.exe' : '';
    let binPath = path.join(binDir, `${BIN_NAME}${exeExt}`);

    // If binary doesn't exist, download it
    if (!fs.existsSync(binPath)) {
      console.error(`Downloading mcp-grafana for ${platform}-${arch}...`);
      
      // Get latest version
      const version = await getLatestVersion();
      console.error(`Latest version: ${version}`);
      
      const url = getReleaseUrl(version, platform, arch);
      const archiveExt = platform === 'win32' ? '.zip' : '.tar.gz';
      const archivePath = path.join(binDir, `download${archiveExt}`);
      
      console.error(`Downloading from ${url}...`);
      await downloadFile(url, archivePath);
      
      console.error('Extracting...');
      await extractFile(archivePath, binDir);
      
      // Clean up archive
      fs.unlinkSync(archivePath);
      
      // Ensure binary is executable (on Unix)
      if (platform !== 'win32') {
        fs.chmodSync(binPath, '755');
      }
      
      console.error('Download complete.');
    }

    // Pass all arguments to the binary
    const args = process.argv.slice(2);
    
    const child = spawn(binPath, args, {
      stdio: 'inherit'
    });

    child.on('error', (err) => {
      console.error(`Failed to start mcp-grafana: ${err.message}`);
      process.exit(1);
    });

    child.on('exit', (code, signal) => {
      if (signal) {
        process.kill(process.pid, signal);
      } else {
        process.exit(code !== null ? code : 1);
      }
    });

  } catch (error) {
    console.error(`Error: ${error.message}`);
    process.exit(1);
  }
}

main();
