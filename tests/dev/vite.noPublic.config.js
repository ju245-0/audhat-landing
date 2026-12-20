// The normal production config without copying public/ (audio): used only by the build-scan test.
import base from '../../vite.config.js';

export default { ...base, publicDir: false };
