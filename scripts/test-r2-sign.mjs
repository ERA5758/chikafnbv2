// Uji tanda tangan SigV4 R2 terhadap vektor contoh AWS yang diketahui.
// Jalankan: node scripts/test-r2-sign.mjs
import crypto from 'crypto';

function hmac(key, data) { return crypto.createHmac('sha256', key).update(data, 'utf8').digest(); }
function sha256Hex(data) { return crypto.createHash('sha256').update(data, 'utf8').digest('hex'); }

// Contoh resmi AWS: GET iam ListUsers, 20150830T123600Z,
// secret wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY
const canonicalRequest = [
  'GET', '/', 'Action=ListUsers&Version=2010-05-08',
  'content-type:application/x-www-form-urlencoded; charset=utf-8\nhost:iam.amazonaws.com\nx-amz-date:20150830T123600Z\n',
  'content-type;host;x-amz-date',
  sha256Hex(''),
].join('\n');
const expectedHash = 'f536975d06c0309214f805bb90ccff089219ecd68b2577efef23edd43b7e1a59';
if (sha256Hex(canonicalRequest) !== expectedHash) throw new Error('canonical request hash mismatch');
const stringToSign = ['AWS4-HMAC-SHA256', '20150830T123600Z', '20150830/us-east-1/iam/aws4_request', expectedHash].join('\n');
const kSigning = hmac(hmac(hmac(hmac('AWS4wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY', '20150830'), 'us-east-1'), 'iam'), 'aws4_request');
const signature = crypto.createHmac('sha256', kSigning).update(stringToSign, 'utf8').digest('hex');
if (signature !== '5d672d79c15b13162d9279b0855cfba6789a8edb4c82c400e06b5924a6f2b5d7') throw new Error('signature mismatch: ' + signature);
console.log('SigV4 OK');
