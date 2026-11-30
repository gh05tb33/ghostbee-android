// WebCrypto digest first: the shared Ghost protocol helpers need crypto.subtle.digest.
import { installSubtleDigest } from './src/platform/webcrypto';

installSubtleDigest();

const { registerRootComponent } = require('expo') as typeof import('expo');
const App = require('./src/App').default as typeof import('./src/App').default;

registerRootComponent(App);
