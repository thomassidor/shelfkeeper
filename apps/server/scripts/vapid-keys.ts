// `npm run push:keys`: a new pair of VAPID keys for web push, as lines for .env. Only to choose
// the keys yourself: the server makes a pair at its first start. Keep the private
// key secret; changing the keys means every phone has to turn notifications on again.
import { generateVAPIDKeys } from 'web-push';

const { publicKey, privateKey } = generateVAPIDKeys();
console.log(`SHELFKEEPER_VAPID_PUBLIC_KEY=${publicKey}\nSHELFKEEPER_VAPID_PRIVATE_KEY=${privateKey}`);
