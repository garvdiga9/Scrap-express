// Makes the same backup as Admin → Team → Backups, from the command line, for
// scheduled copies (on AWS the daily timer in deploy/aws/ sends it to S3):
//
//   node scripts/backup.js site-backup.tar.gz [--with-files]
//
// --with-files adds the uploaded photos, videos and papers (UPLOAD_DIR).
// Put it back with scripts/restore.js.
require('dotenv').config();
const fs = require('fs');
const pool = require('../db/pool');
const backup = require('../lib/backup');

const file = process.argv[2];
if (!file || file.startsWith('--')) {
  console.error('Usage: node scripts/backup.js <out.tar.gz> [--with-files]');
  process.exit(1);
}
const withFiles = process.argv.includes('--with-files');

(async () => {
  const out = fs.createWriteStream(file);
  const written = new Promise((resolve, reject) => {
    out.on('close', resolve);
    out.on('error', reject);
  });
  const manifest = await backup.write(out, { withFiles });
  await written;
  const rows = Object.values(manifest.tables).reduce((a, b) => a + b, 0);
  console.log(`Backup written to ${file}: ${rows} rows${withFiles ? `, ${manifest.files} files` : ''}.`);
  await pool.end();
})().catch(async (err) => {
  console.error(`Backup failed: ${err.message}`);
  fs.rmSync(file, { force: true });
  await pool.end().catch(() => {});
  process.exit(1);
});
