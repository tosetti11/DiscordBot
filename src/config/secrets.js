// Reads secrets that live OUTSIDE the project folder (never in git, never in .env).
//   1. the environment variable itself, e.g. SHARPAPI_KEY
//   2. a file whose path is in <NAME>_FILE
//   3. ~/.gk-secrets/<fileName>
// The value is never logged.
const fs = require('fs');
const os = require('os');
const path = require('path');

function readSecret(envName, fileName) {
  if (process.env[envName]) return process.env[envName].trim();
  const file = process.env[`${envName}_FILE`] || path.join(os.homedir(), '.gk-secrets', fileName);
  try {
    return fs.readFileSync(file, 'utf8').trim();
  } catch {
    return null;
  }
}

module.exports = { readSecret };
