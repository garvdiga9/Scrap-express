// Encrypted, verified database connections for hosts whose certificates are
// not signed by a public authority, such as Amazon RDS. Set DB_SSL_CA_FILE to
// the certificate bundle (on AWS: /etc/ssl/rds-global-bundle.pem, put there by
// deploy/aws/install.sh). Leave it unset on Render and locally: nothing changes.
// Don't also put ?sslmode=... in DATABASE_URL, because that would override this.
const fs = require('fs');

function sslFromEnv(env = process.env) {
  const file = env.DB_SSL_CA_FILE;
  if (!file) return undefined;
  return { ca: fs.readFileSync(file, 'utf8'), rejectUnauthorized: true };
}

module.exports = { sslFromEnv };
