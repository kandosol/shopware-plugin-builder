// Installed by shopware-plugin-builder into a prepared Shopware checkout, in place of
// Shopware's own webpack.config.js (kept next to it as webpack.config.shopware.js).
//
// Two changes, both only for building extensions:
//  1. The Storefront core bundle ("shopware-6-storefront") is left out. Its output stays
//     inside this checkout and is never used for an extension build.
//  2. Webpack's filesystem cache is switched on, so a repeat build only compiles what changed.
// Set SWB_SKIP_STOREFRONT_CORE=0 or SWB_WEBPACK_CACHE=0 to turn either off.
const path = require('path');

const original = require('./webpack.config.shopware.js');

if (!Array.isArray(original)) {
    module.exports = original;
} else {
    const skipCore = process.env.SWB_SKIP_STOREFRONT_CORE !== '0';
    const useCache = process.env.SWB_WEBPACK_CACHE !== '0';
    const cacheDir = process.env.SWB_WEBPACK_CACHE_DIR
        || path.resolve(process.env.PROJECT_ROOT || __dirname, 'var/cache/webpack');

    const configs = skipCore
        ? original.filter((config) => config.name !== 'shopware-6-storefront')
        : original;

    module.exports = configs.map((config, index) => (useCache ? {
        ...config,
        cache: {
            type: 'filesystem',
            name: `swb-${config.name || index}`,
            cacheDirectory: cacheDir,
            buildDependencies: {
                config: [__filename, path.resolve(__dirname, 'webpack.config.shopware.js')],
            },
        },
    } : config));
}
